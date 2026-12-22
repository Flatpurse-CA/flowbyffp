import { createAdminClient } from "@/lib/supabase/admin";
import { ROOT_ADMIN_EMAIL } from "@/lib/admin-guard";
import { sendAdminAlert } from "@/lib/resend";

/**
 * Emails to the Flow team when something happens on the platform: a signup,
 * a finished setup, a trial, a payment, a cancellation, a demo request.
 * Recipients: ADMIN_NOTIFY_EMAILS (comma separated) if set, otherwise every
 * admin in admin_users plus the root admin. Never throws: an alert must not
 * break the signup or webhook that triggered it.
 */
const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

export async function adminRecipients(): Promise<string[]> {
  const fromEnv = (process.env.ADMIN_NOTIFY_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (fromEnv.length) return [...new Set(fromEnv)];
  const { data } = await createAdminClient().from("admin_users").select("email");
  return [...new Set([ROOT_ADMIN_EMAIL, ...(data ?? []).map((a) => String(a.email))].map((e) => e.toLowerCase()))];
}

type Alert = Parameters<typeof sendAdminAlert>[1];

export async function alertAdmins(alert: Alert): Promise<void> {
  try {
    const to = await adminRecipients();
    if (to.length) await sendAdminAlert(to, alert);
  } catch (e) {
    console.error("admin alert failed", alert.kind, e);
  }
}

const PLAN_LABEL: Record<string, string> = { starter: "Starter", pro: "Pro", pro_plus: "Pro+", enterprise: "Enterprise" };
export const planLabel = (p: string | null | undefined) => (p ? PLAN_LABEL[p] ?? p : "");
const money = (cents: number) => `C$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Owner contact details for a shop, for alert rows. */
async function shopFacts(shopId: string) {
  const admin = createAdminClient();
  const { data: shop } = await admin.from("shops")
    .select("id, name, handle, owner_id, plan, city, province, phone, business_type, billing_interval, is_founder")
    .eq("id", shopId).maybeSingle();
  if (!shop) return null;
  const [{ data: u }, { data: profile }] = await Promise.all([
    admin.auth.admin.getUserById(shop.owner_id as string),
    admin.from("profiles").select("first_name, last_name").eq("id", shop.owner_id).maybeSingle(),
  ]);
  const owner = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ");
  const where = [shop.city, shop.province].filter(Boolean).join(", ");
  return {
    shop,
    rows: [
      ["Shop", String(shop.name ?? "")],
      ["Owner", owner],
      ["Email", u?.user?.email ?? ""],
      ["Phone", String(shop.phone ?? "")],
      ["Location", where],
      ["Type", String(shop.business_type ?? "").replace(/_/g, " ")],
    ] as [string, string][],
    adminUrl: `${site()}/admin/users`,
  };
}

export async function alertNewSignup(input: { firstName: string; lastName: string; email: string; marketingOptIn: boolean }) {
  const name = `${input.firstName} ${input.lastName}`.trim();
  await alertAdmins({
    kind: "admin_new_signup",
    subject: `New signup: ${name}`,
    heading: `${name} just created a Flow account`,
    rows: [["Name", name], ["Email", input.email], ["Marketing emails", input.marketingOptIn ? "Yes" : "No"], ["Next step", "Shop details, then plan, then email code"]],
    ctaLabel: "Open admin", ctaUrl: `${site()}/admin/users`,
  });
}

export async function alertSetupFinished(shopId: string, extra: { teamSize?: string; switchFrom?: string; goalAmount?: number }) {
  const f = await shopFacts(shopId);
  if (!f) return;
  const from = extra.switchFrom && !["fresh", "later"].includes(extra.switchFrom) ? extra.switchFrom : extra.switchFrom === "later" ? "Switching, importing later" : "New to booking software";
  await alertAdmins({
    kind: "admin_setup_finished",
    subject: `${f.shop.name} finished setup`,
    heading: `${f.shop.name} finished onboarding`,
    rows: [...f.rows, ["Team size", extra.teamSize ?? ""], ["Coming from", from], ["Monthly goal", extra.goalAmount ? `C$${extra.goalAmount.toLocaleString("en-CA")}` : ""], ["Booking page", f.shop.handle ? `${site()}/book/${f.shop.handle}` : ""]],
    ctaLabel: "Open admin", ctaUrl: f.adminUrl,
  });
}

export async function alertTrialStarted(shopId: string, input: { plan: string; interval: string; chargeDate: string | null }) {
  const f = await shopFacts(shopId);
  if (!f) return;
  await alertAdmins({
    kind: "admin_trial_started",
    subject: `Trial started: ${f.shop.name} (${planLabel(input.plan)})`,
    heading: `${f.shop.name} added a card and started a trial`,
    rows: [...f.rows, ["Plan", `${planLabel(input.plan)}, billed ${input.interval === "annual" ? "yearly" : "monthly"}`], ["Founders", f.shop.is_founder ? "Yes" : ""], ["First charge", input.chargeDate ?? "Now (trial already used on this card)"]],
    ctaLabel: "Open admin", ctaUrl: f.adminUrl,
  });
}

export async function alertPayment(shopId: string, kind: "first_payment" | "payment_failed", amountCents: number) {
  const f = await shopFacts(shopId);
  if (!f) return;
  const paid = kind === "first_payment";
  await alertAdmins({
    kind: `admin_${kind}`,
    subject: paid ? `First payment: ${f.shop.name}, ${money(amountCents)}` : `Payment failed: ${f.shop.name}, ${money(amountCents)}`,
    heading: paid ? `${f.shop.name} is now a paying customer` : `${f.shop.name}'s payment didn't go through`,
    rows: [...f.rows, ["Plan", planLabel(f.shop.plan as string)], ["Amount", money(amountCents)], ...(paid ? [] : [["What happens", "They got the day-0 payment email. Stripe retries automatically."] as [string, string]])],
    ctaLabel: "Open admin", ctaUrl: f.adminUrl,
  });
}

export async function alertCancelled(shopId: string) {
  const f = await shopFacts(shopId);
  if (!f) return;
  await alertAdmins({
    kind: "admin_cancelled",
    subject: `Cancelled: ${f.shop.name}`,
    heading: `${f.shop.name} cancelled their plan`,
    rows: [...f.rows, ["Plan", planLabel(f.shop.plan as string)]],
    ctaLabel: "Open admin", ctaUrl: f.adminUrl,
  });
}

export async function alertDemoRequest(fields: Record<string, unknown>) {
  const rows = Object.entries(fields)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => [k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), Array.isArray(v) ? v.join(", ") : String(v)] as [string, string]);
  const who = String(fields.name ?? fields.full_name ?? fields.email ?? "Someone");
  await alertAdmins({
    kind: "admin_demo_request",
    subject: `Demo request: ${who}`,
    heading: `${who} asked to see Flow`,
    rows,
    ctaLabel: "Open admin", ctaUrl: `${site()}/admin`,
  });
}
