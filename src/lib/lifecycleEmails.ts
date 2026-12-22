import { createAdminClient } from "@/lib/supabase/admin";
import { sendLifecycleEmail, type EmailTemplateKey } from "@/lib/resend";
import { signToken } from "@/lib/signedLink";
import { needsCard } from "@/lib/billing/cardGate";
import { PLATFORMS } from "@/lib/migrate/platforms";
import { alertAdmins, alertCancelled, alertPayment, alertTrialStarted, planLabel } from "@/lib/adminAlerts";

/**
 * Owner lifecycle emails, from George. Each signup sits in one stage and gets
 * that stage's next step; moving on (verifying, finishing setup, adding a card)
 * ends that stage's reminders. Every step is logged in lifecycle_emails and
 * sent at most once, so the job is safe to run hourly. A step only fires
 * inside its own time window, so a late run never sends "day 1" on day 9.
 *
 *   verify  (email not confirmed)          +1h, day 1, day 3
 *   setup   (shop made, setup unfinished)  +1h, day 1, day 2, day 3
 *   card    (setup done, no card)          +2h, day 1, day 3
 *   trial   (card added)                   day 1 link live, day 2 import, day 3 first booking
 *
 * Confirmed owners with no shop at all are covered by the setup reminders in
 * lib/admin/setupReminders.ts, so they are left out here to avoid doubles.
 * Plus a morning summary for the Flow team at 8am Mountain.
 */
const H = 3600_000;
const D = 24 * H;
const WINDOW = 14 * D;
const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");
type Admin = ReturnType<typeof createAdminClient>;
type Result = "sent" | "skip" | "failed";

async function once(admin: Admin, userId: string, code: string, ref: string, go: () => Promise<{ error: unknown }>): Promise<Result> {
  const { error: dup } = await admin.from("lifecycle_emails").insert({ user_id: userId, code, ref });
  if (dup) return "skip"; // already sent (unique) or table missing
  const { error } = await go().catch((e) => ({ error: e }));
  if (error) {
    await admin.from("lifecycle_emails").delete().eq("user_id", userId).eq("code", code).eq("ref", ref);
    return "failed";
  }
  return "sent";
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Edmonton" });
const alertOnce = (fn: () => Promise<void>) => async () => { await fn(); return { error: null }; };

async function ownerOf(admin: Admin, shopId: string) {
  const { data: shop } = await admin.from("shops").select("id, owner_id, name, handle").eq("id", shopId).maybeSingle();
  if (!shop) return null;
  const [{ data: u }, { data: profile }] = await Promise.all([
    admin.auth.admin.getUserById(shop.owner_id as string),
    admin.from("profiles").select("first_name").eq("id", shop.owner_id).maybeSingle(),
  ]);
  if (!u?.user?.email) return null;
  return { shop, email: u.user.email, firstName: (profile?.first_name as string | undefined) || "there" };
}

/** E1: called right after an owner verifies their email. */
export async function sendOwnerWelcome(to: string, userId: string, firstName: string, businessName: string) {
  const admin = createAdminClient();
  return once(admin, userId, "E1", "", () =>
    sendLifecycleEmail(to, "owner_welcome", { firstName, businessName }, `${site()}/onboarding`));
}

/** Stripe confirmed the card: confirmation to the owner, alert to the team. */
export async function onTrialStarted(shopId: string, plan: string, interval: string, chargeAtMs: number | null) {
  const admin = createAdminClient();
  const o = await ownerOf(admin, shopId);
  if (!o) return;
  const ownerId = o.shop.owner_id as string;
  const chargeDate = chargeAtMs ? fmtDate(chargeAtMs) : null;
  await once(admin, ownerId, "trial_started", shopId, () => sendLifecycleEmail(o.email, "trial_started", {
    firstName: o.firstName,
    businessName: (o.shop.name as string) || "your shop",
    chargeDate: chargeDate ?? "today",
    planName: planLabel(plan) || "your plan",
    bookingUrl: o.shop.handle ? `${site()}/book/${o.shop.handle}` : `${site()}/dashboard`,
  }, `${site()}/dashboard`));
  await once(admin, ownerId, "A_trial_started", shopId, alertOnce(() => alertTrialStarted(shopId, { plan, interval, chargeDate })));
}

/** First paid invoice: team alert, once per shop. */
export async function onFirstPayment(shopId: string, amountCents: number) {
  const admin = createAdminClient();
  const { data: shop } = await admin.from("shops").select("owner_id").eq("id", shopId).maybeSingle();
  if (!shop) return;
  await once(admin, shop.owner_id as string, "A_first_payment", shopId, alertOnce(() => alertPayment(shopId, "first_payment", amountCents)));
}

/** Subscription ended: a note from George asking what went wrong, plus a team alert. Once per subscription. */
export async function onCancelled(shopId: string, subscriptionId: string) {
  const admin = createAdminClient();
  const o = await ownerOf(admin, shopId);
  if (!o) return;
  const ownerId = o.shop.owner_id as string;
  await once(admin, ownerId, "cancelled", subscriptionId, () =>
    sendLifecycleEmail(o.email, "subscription_cancelled", { firstName: o.firstName, businessName: (o.shop.name as string) || "your shop" }));
  await once(admin, ownerId, "A_cancelled", subscriptionId, alertOnce(() => alertCancelled(shopId)));
}

type Shop = {
  id: string; owner_id: string; name: string | null; handle: string | null; business_type: string | null; created_at: string;
  onboarding: { completedAt?: string; switchFrom?: string } | null; subscription_status: string | null;
  trial_override: boolean | null; plan: string | null; trial_started_at: string | null; phone: string | null;
};
type Stage = "verify" | "setup" | "card" | "trial" | "other";
type Person = { id: string; email: string; firstName: string; lastName: string; createdAt: number; confirmedAt: number | null; shop: Shop | null; stage: Stage };

function stageOf(confirmedAt: number | null, shop: Shop | null): Stage {
  if (!confirmedAt) return "verify";
  if (!shop || !shop.onboarding?.completedAt) return "setup";
  if (needsCard(shop)) return "card";
  if (["trialing", "active"].includes(shop.subscription_status ?? "") || shop.trial_override) return "trial";
  return "other";
}

/** Owners who signed up in the last 14 days, with their shop and stage. Customers and staff are left out. */
async function recentOwners(admin: Admin, now: number): Promise<Person[]> {
  type U = { id: string; email?: string; created_at: string; email_confirmed_at?: string | null; user_metadata?: Record<string, unknown> };
  const users: U[] = [];
  for (let page = 1; page <= 20; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const batch = (data?.users ?? []) as U[];
    users.push(...batch.filter((u) => now - new Date(u.created_at).getTime() <= WINDOW));
    if (batch.length < 200) break;
  }
  if (!users.length) return [];
  const ids = users.map((u) => u.id);
  const [{ data: shops }, { data: staff }, { data: customers }, { data: profiles }] = await Promise.all([
    admin.from("shops").select("id, owner_id, name, handle, business_type, created_at, onboarding, subscription_status, trial_override, plan, trial_started_at, phone").in("owner_id", ids),
    admin.from("staff").select("user_id").in("user_id", ids),
    admin.from("customers").select("user_id").in("user_id", ids),
    admin.from("profiles").select("id, first_name, last_name").in("id", ids),
  ]);
  const shopBy = new Map((shops ?? []).map((s) => [s.owner_id as string, s as unknown as Shop]));
  const notOwner = new Set([...(staff ?? []), ...(customers ?? [])].map((r) => r.user_id as string));
  const profBy = new Map((profiles ?? []).map((p) => [p.id as string, p]));
  return users
    .filter((u) => u.email && (shopBy.has(u.id) || (!notOwner.has(u.id) && (u.user_metadata?.first_name || profBy.has(u.id)))))
    .map((u) => {
      const shop = shopBy.get(u.id) ?? null;
      const p = profBy.get(u.id);
      const confirmedAt = u.email_confirmed_at ? new Date(u.email_confirmed_at).getTime() : null;
      return {
        id: u.id, email: u.email!, shop, confirmedAt, createdAt: new Date(u.created_at).getTime(),
        firstName: (p?.first_name as string) || (u.user_metadata?.first_name as string) || "there",
        lastName: (p?.last_name as string) || (u.user_metadata?.last_name as string) || "",
        stage: stageOf(confirmedAt, shop),
      };
    });
}

export async function runLifecycleEmails(now = Date.now()) {
  const admin = createAdminClient();
  const tally = { sent: 0, failed: 0 };
  const count = (r: Result) => { if (r === "sent") tally.sent++; if (r === "failed") tally.failed++; };
  const people = await recentOwners(admin, now);

  for (const p of people) {
    const shop = p.shop;
    const businessName = shop?.name || "your shop";
    const send = (key: EmailTemplateKey, url: string, vars: Record<string, string> = {}) => () =>
      sendLifecycleEmail(p.email, key, { firstName: p.firstName, businessName, ...vars }, url);
    const step = async (code: string, ref: string, from: number, min: number, max: number, go: () => Promise<{ error: unknown }>) => {
      const age = now - from;
      if (age >= min && age < max) count(await once(admin, p.id, code, ref, go));
    };

    if (p.stage === "verify") {
      // The resume link puts them back where they stopped (shop details, or the code step).
      const url = `${site()}/signup/resume?t=${encodeURIComponent(signToken(p.id))}`;
      await step("E0b", "1", p.createdAt, H, D, send("verify_nudge", url));
      await step("E0b", "2", p.createdAt, D, 3 * D, send("verify_nudge_2", url));
      await step("E0b", "3", p.createdAt, 3 * D, 7 * D, send("verify_nudge_3", url));
      continue;
    }

    if (p.stage === "setup" && shop && p.confirmedAt) {
      const url = `${site()}/onboarding`;
      const vertical = String(shop.business_type ?? "salon").replace(/_/g, " ").toLowerCase();
      await step("E2", "", p.confirmedAt, H, D, send("setup_resume", url));
      await step("E3s", "", p.confirmedAt, D, 2 * D, send("booking_page_steps", url, { vertical }));
      await step("E2", "2", p.confirmedAt, 2 * D, 3 * D, send("setup_resume_2", url));
      await step("E2", "3", p.confirmedAt, 3 * D, 7 * D, send("setup_resume_3", url));
      continue;
    }

    if (p.stage === "card" && shop?.onboarding?.completedAt) {
      const from = new Date(shop.onboarding.completedAt).getTime();
      const url = `${site()}/signup/card`;
      await step("C", "1", from, 2 * H, D, send("card_nudge_1", url));
      await step("C", "2", from, D, 3 * D, send("card_nudge_2", url));
      await step("C", "3", from, 3 * D, 7 * D, send("card_nudge_3", url));
      continue;
    }

    if (p.stage === "trial" && shop) {
      const from = new Date(shop.trial_started_at ?? shop.onboarding?.completedAt ?? shop.created_at).getTime();
      const age = now - from;
      const bookingUrl = shop.handle ? `${site()}/book/${shop.handle}` : "";
      if (bookingUrl) await step("E3", "", from, D, 2 * D, send("booking_link_live", bookingUrl, { bookingUrl }));

      // Day 2: said they were switching but no clients came over yet.
      const sw = shop.onboarding?.switchFrom;
      if (sw && sw !== "fresh" && age >= 2 * D && age < 5 * D) {
        const { count: clients } = await admin.from("customers").select("id", { count: "exact", head: true }).eq("shop_id", shop.id);
        if (!clients) {
          const known = PLATFORMS.find((x) => x.id === sw && x.id !== "other");
          const url = `${site()}/dashboard/migrate${known ? `?from=${encodeURIComponent(known.id)}` : ""}`;
          count(await once(admin, p.id, "T2", "", send("import_nudge", url, { platform: known?.name ?? "your old app" })));
        }
      }

      // Day 3: no real booking yet.
      if (bookingUrl && age >= 3 * D && age < 7 * D) {
        const { count: bookings } = await admin.from("appointments").select("id", { count: "exact", head: true })
          .eq("shop_id", shop.id).is("import_id", null);
        if (!bookings) count(await once(admin, p.id, "T3", "", send("first_booking_nudge", bookingUrl, { bookingUrl })));
      }
    }
  }

  // Staff invite not accepted after 2 days: tell the owner (once per staff member).
  const { data: pending } = await admin.from("staff")
    .select("id, full_name, shop_id, invited_at, shops(name, owner_id)")
    .eq("invite_status", "pending")
    .lte("invited_at", new Date(now - 2 * D).toISOString())
    .gte("invited_at", new Date(now - 9 * D).toISOString());
  for (const st of pending ?? []) {
    const shop = (Array.isArray(st.shops) ? st.shops[0] : st.shops) as { name: string; owner_id: string } | null;
    if (!shop) continue;
    const { data: u } = await admin.auth.admin.getUserById(shop.owner_id);
    if (!u?.user?.email) continue;
    count(await once(admin, shop.owner_id, "staff_invite_reminder", st.id as string, () =>
      sendLifecycleEmail(u.user!.email!, "staff_invite_reminder", { staffName: (st.full_name as string) || "Your team member", shopName: shop.name }, `${site()}/dashboard/team`)));
  }

  await sendMorningSummary(admin, people, now);
  return tally;
}

const STAGE_LABEL: Record<Stage, string> = {
  verify: "has not confirmed their email",
  setup: "confirmed, setup not finished",
  card: "setup done, no card yet",
  trial: "trial started",
  other: "other",
};

/** 8am Mountain: who signed up, who is stuck where (with contact details), whose trial ends soon. Once a day. */
async function sendMorningSummary(admin: Admin, people: Person[], now: number) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/Edmonton" }).format(new Date(now)));
  if (hour !== 8) return;
  const { count: already } = await admin.from("message_log").select("id", { count: "exact", head: true })
    .eq("kind", "admin_morning_summary").gte("created_at", new Date(now - 3 * H).toISOString());
  if (already) return;

  const line = (p: Person) => {
    const name = `${p.firstName === "there" ? "" : p.firstName} ${p.lastName}`.trim() || p.email;
    const days = Math.floor((now - p.createdAt) / D);
    return [name, p.shop?.name, p.email, p.shop?.phone, days === 0 ? "signed up today" : `signed up ${days}d ago`].filter(Boolean).join(" · ");
  };
  const newOnes = people.filter((p) => now - p.createdAt < D);
  const stuck = (s: Stage) => people.filter((p) => p.stage === s && now - p.createdAt >= 2 * H).map(line);

  const { data: ending } = await admin.from("shops").select("name, trial_started_at")
    .eq("subscription_status", "trialing")
    .gte("trial_started_at", new Date(now - 14 * D).toISOString())
    .lte("trial_started_at", new Date(now - 11 * D).toISOString());

  const sections = [
    { title: `New in the last 24 hours (${newOnes.length})`, lines: newOnes.map((p) => `${line(p)} · ${STAGE_LABEL[p.stage]}`) },
    { title: "Stuck: has not confirmed their email", lines: stuck("verify") },
    { title: "Stuck: setup not finished", lines: stuck("setup") },
    { title: "Stuck: no card, trial not started", lines: stuck("card") },
    { title: "Trials ending in the next 3 days", lines: (ending ?? []).map((s) => String(s.name)) },
  ];
  if (!sections.some((s) => s.lines.length)) return;

  const stuckCount = sections.slice(1, 4).reduce((n, s) => n + s.lines.length, 0);
  await alertAdmins({
    kind: "admin_morning_summary",
    subject: `Flow this morning: ${newOnes.length} new signup${newOnes.length === 1 ? "" : "s"}, ${stuckCount} stuck`,
    heading: "Your Flow morning summary",
    rows: [
      ["Signups, last 14 days", String(people.length)],
      ["Trials started, last 14 days", String(people.filter((p) => p.stage === "trial").length)],
    ],
    sections,
    ctaLabel: "Open admin",
    ctaUrl: `${site()}/admin/users`,
  });
}
