"use server";

import { alertSetupFinished } from "@/lib/adminAlerts";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopContext } from "@/lib/dashboard/shop";
import { enqueueJob } from "@/lib/scheduler";
import { logShopAction } from "@/lib/audit";
import { DEFAULTS_COLUMNS, SMART_DEFAULTS, defaultsState, patchFor, type DefaultKey, type DefaultsRow } from "@/lib/smartDefaults";

const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export type OnboardingAnswers = {
  noShows: "none" | "1-2" | "3-5" | "6+";
  businessType: string;
  shopName: string;
  firstName: string;
  services: { name: string; mins: number }[];
  teamSize: "1" | "2-3" | "4-6" | "7+";
  priceBand: "under30" | "30-60" | "60-100" | "100+";
  avgPrice: number;
  /** 0 = Sunday, matching business_hours.weekday */
  days: number[];
  opens: string; // "09:00"
  closes: string; // "19:00"
  leak: "noshows" | "lastminute" | "rebook" | "missed";
  tone: "friendly" | "pro" | "chill";
  goal: "fill" | "time" | "regs";
  /** Monthly sales target in C$, 0 = not set */
  goalAmount: number;
  /** Platform id they are switching from, "fresh" = new to booking software */
  switchFrom: string;
  planName: string;
};

function isMissingColumn(error: { message?: string; code?: string } | null) {
  return Boolean(error && (error.code === "42703" || error.code === "PGRST204" || error.message?.includes("column")));
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** First free handle built from the shop name: kings-co, kings-co-2, ... */
async function pickHandle(admin: ReturnType<typeof createAdminClient>, shopId: string, name: string) {
  let base = slugify(name);
  if (base.length < 3 || !HANDLE_PATTERN.test(base)) base = `shop-${shopId.slice(0, 6)}`;
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const { data } = await admin.from("shops").select("id").eq("handle", candidate).maybeSingle();
    if (!data || data.id === shopId) return candidate;
  }
  return `${base}-${shopId.slice(0, 6)}`;
}

const TIME = /^\d{2}:\d{2}$/;

/** The values behind the switches, from the Smart Defaults spec. */
const NEW_SHOP = {
  deposit_mode: "percent", deposit_value: 20, deposit_rule: "smart", deposit_over_minutes: 60,
  tip_presets: [15, 18, 20], review_delay_hours: 2,
};

export async function completeOnboarding(a: OnboardingAnswers): Promise<{ error?: string; handle?: string }> {
  const ctx = await getShopContext();
  if (!ctx) return { error: "Your session ended. Log in again." };
  if (ctx.role !== "owner") return { error: "Only the shop owner can set this up." };

  const shopName = a.shopName.trim().slice(0, 80);
  const firstName = a.firstName.trim().slice(0, 60);
  if (!shopName) return { error: "Add your shop name." };
  if (!TIME.test(a.opens) || !TIME.test(a.closes) || a.opens >= a.closes) return { error: "Check your opening hours." };

  const supabase = await createClient();
  const admin = createAdminClient();
  const shopId = ctx.shopId;

  // Shop basics + booking link. Keep an existing handle so links already shared keep working.
  const handle = ctx.handle ?? (await pickHandle(admin, shopId, shopName));
  const { error: shopError } = await supabase
    .from("shops")
    .update({ name: shopName, business_type: a.businessType, handle })
    .eq("id", shopId);
  if (shopError) return { error: shopError.message };

  if (firstName) {
    const { data: auth } = await supabase.auth.getUser();
    if (auth.user) await admin.from("profiles").update({ first_name: firstName }).eq("id", auth.user.id);
  }

  // Services: only seed the menu when the shop has none, so a second run never duplicates it.
  const { count } = await supabase.from("services").select("id", { count: "exact", head: true }).eq("shop_id", shopId);
  if (!count && a.services.length > 0) {
    const price = Math.max(0, Math.round(a.avgPrice));
    const rows = a.services.slice(0, 20).map((s) => ({
      shop_id: shopId,
      name: s.name.slice(0, 80),
      price,
      duration_minutes: Math.min(480, Math.max(5, Math.round(s.mins))),
      category: null,
    }));
    const { error } = await supabase.from("services").insert(rows);
    if (error) return { error: error.message };
  }

  // Hours: one window for the open days, closed otherwise.
  const hours = Array.from({ length: 7 }, (_, weekday) => ({
    shop_id: shopId,
    weekday,
    open: a.days.includes(weekday),
    start_time: a.opens,
    end_time: a.closes,
  }));
  const { error: hoursError } = await supabase.from("business_hours").upsert(hours, { onConflict: "shop_id,weekday" });
  if (hoursError) return { error: hoursError.message };

  // Smart defaults: everything on for a new shop. Running setup again never overwrites the owner's own settings.
  const { data: current } = await admin.from("shops").select(`${DEFAULTS_COLUMNS}, defaults_applied_at`).eq("id", shopId).maybeSingle();
  if (!current) return { error: "Couldn't load your shop. Try again." };
  if (!ctx.handle && !(current as unknown as { defaults_applied_at: string | null }).defaults_applied_at) {
    const row = current as unknown as DefaultsRow;
    const patch = { ...patchFor(Object.fromEntries(SMART_DEFAULTS.map((d) => [d.key, true])), row), ...NEW_SHOP };
    const now = new Date();
    const { error } = await admin.from("shops").update({
      ...patch,
      defaults_applied: defaultsState({ ...row, ...patch } as DefaultsRow),
      defaults_applied_at: now.toISOString(),
    }).eq("id", shopId);
    if (error) return { error: "Couldn't switch on your setup. Try again." };
    // Records which defaults are still on 30 days from now (Admin > Defaults).
    await enqueueJob("defaults.snapshot", new Date(now.getTime() + 30 * 86_400_000), { shopId }, { shopId, dedupeKey: `defaults.snapshot:${shopId}` });
  }
  // Missed calls and messages were the biggest leak, so the AI Front Desk goes on too.
  if (a.leak === "missed") {
    const { error } = await supabase.from("shops").update({ frontdesk_enabled: true }).eq("id", shopId);
    if (error) return { error: error.message };
  }

  const { data: existing } = await admin.from("shops").select("onboarding").eq("id", shopId).maybeSingle();

  // Answers + voice (migration 0078). Missing columns must not block onboarding.
  const { error: extraError } = await supabase
    .from("shops")
    .update({
      message_tone: a.tone,
      onboarding: {
        ...((existing?.onboarding as Record<string, unknown> | null) ?? {}),
        noShows: a.noShows,
        teamSize: a.teamSize,
        priceBand: a.priceBand,
        leak: a.leak,
        goal: a.goal,
        goalAmount: Math.max(0, Math.round(Number(a.goalAmount) || 0)),
        switchFrom: String(a.switchFrom || "fresh").slice(0, 20),
        planName: a.planName.trim().slice(0, 80),
        completedAt: new Date().toISOString(),
      },
    })
    .eq("id", shopId);
  if (extraError && !isMissingColumn(extraError)) return { error: extraError.message };

  await alertSetupFinished(shopId, { teamSize: a.teamSize, switchFrom: a.switchFrom, goalAmount: Number(a.goalAmount) || 0 });

  revalidatePath("/dashboard", "layout");
  return { handle };
}

/** "Here's what Flow will do for you": keeps or switches off each default, and whether they have a card reader. */
export async function saveDefaults(choices: Partial<Record<DefaultKey, boolean>>): Promise<{ error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Your session ended. Log in again." };
  const admin = createAdminClient();
  const { data: row } = await admin.from("shops").select(DEFAULTS_COLUMNS).eq("id", ctx.shopId).maybeSingle();
  if (!row) return { error: "Couldn't load your shop. Try again." };
  const now = defaultsState(row as unknown as DefaultsRow);
  const changed = SMART_DEFAULTS.filter((d) => typeof choices[d.key] === "boolean" && choices[d.key] !== now[d.key]);
  if (!changed.length) return {};
  const { error } = await admin.from("shops").update(patchFor(Object.fromEntries(changed.map((d) => [d.key, choices[d.key]])), row as unknown as DefaultsRow)).eq("id", ctx.shopId);
  if (error) return { error: "Couldn't save that. Try again." };
  for (const d of changed) await logShopAction(choices[d.key] ? "feature_on" : "feature_off", { feature: d.title });
  return {};
}

export async function saveReaderChoice(hasReader: boolean): Promise<void> {
  await mergeOnboarding({ hasReader });
}

export async function saveAlertsChoice(on: boolean): Promise<void> {
  await mergeOnboarding({ alerts: on });
}

async function mergeOnboarding(patch: Record<string, unknown>): Promise<void> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return;
  const supabase = await createClient();
  const { data, error } = await supabase.from("shops").select("onboarding").eq("id", ctx.shopId).maybeSingle();
  if (error || !data) return;
  const current = (data.onboarding as Record<string, unknown> | null) ?? {};
  await supabase.from("shops").update({ onboarding: { ...current, ...patch } }).eq("id", ctx.shopId);
}
