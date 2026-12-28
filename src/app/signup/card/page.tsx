import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getShopContext } from "@/lib/dashboard/shop";
import { createAdminClient } from "@/lib/supabase/admin";
import { OnboardingShell } from "@/components/OnboardingShell";
import { SubmitButton } from "@/components/SubmitButton";
import { getPlan, type PlanKey } from "@/lib/plans";
import { FOUNDERS_PRICES } from "@/lib/plans";
import { FOUNDERS_PLANS, canStartPlan, freeDaysLeft } from "@/lib/billing/trialCheckout";
import { inComebackWindow } from "@/lib/billing/lifecycle";
import { getFoundersSpotsLeft } from "@/lib/founders";
import { needsCard } from "@/lib/billing/cardGate";
import { startCardCheckout } from "./actions";

export const metadata = { title: { absolute: "Start your plan, FlatPurse Flow" } };

const DAY_MS = 24 * 60 * 60 * 1000;
const choices = { border: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 10 } as const;
const legend = { color: "var(--auth-text)", fontWeight: 700, fontSize: 14, padding: 0, marginBottom: 8 } as const;
const choice = { display: "flex", alignItems: "center", gap: 12, minHeight: 52, padding: "0 16px", border: "1px solid var(--auth-input-border, rgb(63,63,70))", borderRadius: 12, cursor: "pointer" } as const;

function formatChargeDate(days: number): string {
  return new Date(Date.now() + days * DAY_MS).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric" });
}

export default async function CardPage({ searchParams }: { searchParams: Promise<{ error?: string; cancelled?: string }> }) {
  const { error, cancelled } = await searchParams;
  const ctx = await getShopContext();
  if (!ctx) redirect("/login");
  if (ctx.role !== "owner") redirect("/dashboard");

  const admin = createAdminClient();
  const [{ data: shop }, spotsLeft] = await Promise.all([
    admin.from("shops").select("id, phone, plan_ended_at, plan, created_at, subscription_status, trial_override, trial_started_at, founder_discount_claimed_at, is_founder, founder_status").eq("id", ctx.shopId).maybeSingle(),
    getFoundersSpotsLeft(admin),
  ]);
  if (!shop || (!needsCard(shop) && !canStartPlan(shop))) redirect("/dashboard");

  const planKey = (["starter", "pro", "pro_plus"].includes(shop.plan as string) ? shop.plan : "pro") as PlanKey;
  const plan = getPlan(planKey);
  const annual = (await cookies()).get("fp_billing")?.value === "annual";
  const list = (annual ? plan.annualPrice : plan.monthlyPrice) ?? 0;
  const spots = spotsLeft ?? 0;
  const founder = FOUNDERS_PLANS.includes(planKey as "pro") && (Boolean(shop.is_founder || shop.founder_status) || (!shop.founder_discount_claimed_at && spots > 0));
  const firstPrice = founder ? FOUNDERS_PRICES[planKey as "pro"][annual ? "annual" : "monthly"] : list;
  const days = await freeDaysLeft(admin, shop as Parameters<typeof freeDaysLeft>[1]);
  // No free days left: the trial ended or the plan was cancelled, so they pick a plan and pay today.
  const returning = days === 0;
  const comeback = !founder && inComebackWindow(shop.plan_ended_at as string | null);
  const chargeDate = formatChargeDate(days);

  const muted = { color: "var(--auth-text-sub)", fontSize: 14, lineHeight: 1.6, margin: 0 } as const;

  return (
    <OnboardingShell>
      <div style={{ width: "100%", maxWidth: 460, margin: "0 auto", padding: "8px 24px 48px", display: "flex", flexDirection: "column", gap: 20 }}>
        <div>
          <h1 style={{ color: "var(--auth-text)", fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em", margin: "0 0 8px" }}>
            {returning ? "Choose your plan" : "Add your card to start your free trial"}
          </h1>
          <p style={muted}>
            {returning
              ? <>Your clients, bookings and settings are all still here. Your plan starts and your card is charged today.</>
              : <>Nothing is charged today. Your first charge is on <strong style={{ color: "var(--auth-text)" }}>{chargeDate}</strong>. Cancel any time before then and you pay nothing.</>}
          </p>
        </div>

        {!returning && (
          <div style={{ border: "1px solid var(--auth-input-border, rgb(63,63,70))", borderRadius: 14, padding: 18, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
              <span style={{ color: "var(--auth-text)", fontWeight: 700, fontSize: 16 }}>{plan.label}</span>
              <span style={{ color: "var(--auth-text)", fontWeight: 800, fontSize: 20, whiteSpace: "nowrap" }}>
                {founder && <s style={{ color: "var(--auth-text-sub)", fontWeight: 500, fontSize: 14, marginRight: 6 }}>C${list.toLocaleString("en-CA")}</s>}
                C${firstPrice.toLocaleString("en-CA")}<span style={{ fontSize: 13, fontWeight: 500, color: "var(--auth-text-sub)" }}>{annual ? "/yr" : "/mo"}</span>
              </span>
            </div>
            {founder && <p style={{ ...muted, fontSize: 13 }}>Founders price, locked in while you stay subscribed. {spots} of 40 spots left.</p>}
            <p style={{ ...muted, fontSize: 13 }}>Full Pro+ access during your trial. {annual ? "Billed once a year, up front. " : ""}Prices in CAD, per location, plus applicable tax.</p>
          </div>
        )}

        {(error || cancelled) && (
          <p role="alert" style={{ ...muted, color: "#f87171" }}>{error ?? (returning ? "Checkout was closed, so nothing was charged." : "Checkout was closed before your card was saved. Your trial starts once it is.")}</p>
        )}

        <form action={startCardCheckout}>
          {returning ? (
            <>
              <fieldset style={choices}>
                <legend style={legend}>Plan</legend>
                {(["starter", "pro", "pro_plus"] as const).map((key) => {
                  const p = getPlan(key);
                  const price = founder ? FOUNDERS_PRICES[key] : { monthly: p.monthlyPrice ?? 0, annual: p.annualPrice ?? 0 };
                  return (
                    <label key={key} style={choice}>
                      <input type="radio" name="plan" value={key} defaultChecked={key === (shop.subscription_status === "canceled" ? "pro" : planKey)} style={{ accentColor: "rgb(109,40,217)", width: 18, height: 18, flexShrink: 0 }} />
                      <span style={{ flex: 1, color: "var(--auth-text)", fontWeight: 700, fontSize: 15 }}>{p.label}</span>
                      <span style={{ color: "var(--auth-text-sub)", fontSize: 13.5, textAlign: "right" }}>C${price.monthly.toLocaleString("en-CA")}/mo or C${price.annual.toLocaleString("en-CA")}/yr</span>
                    </label>
                  );
                })}
              </fieldset>
              <fieldset style={{ ...choices, flexDirection: "row", margin: "16px 0" }}>
                <legend style={legend}>Billed</legend>
                {([["monthly", "Monthly"], ["annual", "Yearly"]] as const).map(([value, label]) => (
                  <label key={value} style={{ ...choice, flex: 1 }}>
                    <input type="radio" name="interval" value={value} defaultChecked={(value === "annual") === annual} style={{ accentColor: "rgb(109,40,217)", width: 18, height: 18, flexShrink: 0 }} />
                    <span style={{ color: "var(--auth-text)", fontWeight: 700, fontSize: 15 }}>{label}</span>
                  </label>
                ))}
              </fieldset>
              <p style={{ ...muted, fontSize: 13, marginBottom: 16 }}>
                {founder ? "Founders prices, locked in while you stay subscribed. " : comeback ? "Welcome back: 50% off your first 2 months. " : ""}Prices in CAD, per location, plus applicable tax.
              </p>
            </>
          ) : (
            <>
              <input type="hidden" name="plan" value={planKey} />
              <input type="hidden" name="interval" value={annual ? "annual" : "monthly"} />
            </>
          )}
          <SubmitButton
            pendingText="Opening secure checkout..."
            style={{ width: "100%", height: 50, borderRadius: 12, border: "none", background: "rgb(109,40,217)", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}
          >
            {returning ? "Continue to payment" : "Add card and start trial"}
          </SubmitButton>
        </form>
        <p style={{ ...muted, fontSize: 12.5, textAlign: "center" }}>Card details are handled by Stripe. Flow never sees your full card number.</p>
      </div>
    </OnboardingShell>
  );
}
