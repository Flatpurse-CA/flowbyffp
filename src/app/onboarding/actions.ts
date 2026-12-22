"use server";

import { alertSetupFinished } from "@/lib/adminAlerts";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopContext } from "@/lib/dashboard/shop";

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

  // AutoPilot: the plan turns on recovery, slot filler and rebooking; missed calls adds the AI Front Desk.
  const flows: Record<string, boolean> = {
    noshow_recovery_enabled: true,
    filler_enabled: true,
    winback_enabled: true,
  };
  if (a.leak === "missed") flows.frontdesk_enabled = true;
  const { error: flowError } = await supabase.from("shops").update(flows).eq("id", shopId);
  if (flowError) return { error: flowError.message };

  // Answers + voice (migration 0078). Missing columns must not block onboarding.
  const { error: extraError } = await supabase
    .from("shops")
    .update({
      message_tone: a.tone,
      onboarding: {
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

export async function saveAlertsChoice(on: boolean): Promise<void> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return;
  const supabase = await createClient();
  const { data, error } = await supabase.from("shops").select("onboarding").eq("id", ctx.shopId).maybeSingle();
  if (error || !data) return;
  const current = (data.onboarding as Record<string, unknown> | null) ?? {};
  await supabase.from("shops").update({ onboarding: { ...current, alerts: on } }).eq("id", ctx.shopId);
}
