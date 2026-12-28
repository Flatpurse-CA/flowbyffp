import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser, getShopContext } from "@/lib/dashboard/shop";
import { ShopTzProvider } from "@/lib/dashboard/ShopTz";
import { createAdminClient } from "@/lib/supabase/admin";
import { getUnreadCount } from "./messages/actions";
import { DashboardShell } from "./DashboardShell";
import { needsCard } from "@/lib/billing/cardGate";
import { getTrialNotice } from "@/lib/billing/trialNotice";
import { TrialEndNotice } from "./TrialEndNotice";
import { MessagesReview } from "./MessagesReview";
import { messagesToReview } from "@/lib/dashboard/defaults";
import { PlanStatusBanner } from "./PlanStatusBanner";
import { TodayCache } from "./TodayCache";
import { reactivate } from "@/app/signup/card/actions";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthUser();
  if (!user) redirect("/login");

  const ctx = await getShopContext();

  // An owner who never finished onboarding (most commonly: verified their
  // email but got bounced by the /signup/verify race fixed in 84a1b7d, or
  // just closed the tab mid-wizard) has a shop row but no handle. Sending
  // them here instead of an empty, unconfigured dashboard means logging back
  // in actually finishes the job instead of leaving them stuck a second way.
  if (ctx && ctx.role === "owner" && !ctx.handle) redirect("/onboarding");

  // Card up front: a new shop's trial only starts once Stripe has a card (FL-020/021).
  if (ctx && ctx.role === "owner") {
    const { data: billing } = await createAdminClient()
      .from("shops")
      .select("created_at, subscription_status, trial_override, plan")
      .eq("id", ctx.shopId)
      .maybeSingle();
    if (billing && needsCard(billing)) redirect("/signup/card");
  }

  // Owner can require 2-step for the whole team (George Nov 21).
  if (ctx && ctx.role === "staff") {
    const [{ data: s }, path] = await Promise.all([
      createAdminClient().from("shops").select("require_team_2fa").eq("id", ctx.shopId).maybeSingle(),
      headers().then((h) => h.get("x-pathname") ?? ""),
    ]);
    if (s?.require_team_2fa && !path.startsWith("/dashboard/settings/security")) {
      const { data: aal } = await (await createClient()).auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.currentLevel !== "aal2") redirect("/dashboard/settings/security?required=1");
    }
  }

  // Same idea one step earlier: an owner who signed up (has an owner profile)
  // but never created a shop goes straight to shop setup. This is where the
  // admin "finish setting up your shop" reminder email lands them.
  if (!ctx) {
    const admin = createAdminClient();
    const { data: profile } = await admin.from("profiles").select("id").eq("id", user.id).maybeSingle();
    if (profile) redirect("/signup/shop");
  }

  if (!ctx) {
    return (
      <div style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", background: "var(--dring)", padding: "0 24px" }}>
        <div style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ color: "var(--dtext)", fontSize: 19, fontWeight: 800, margin: "0 0 10px", letterSpacing: "-0.02em" }}>
            Your account isn&apos;t linked to a shop yet
          </h1>
          <p style={{ color: "var(--dw45)", fontSize: 13.5, lineHeight: 1.6, margin: "0 0 24px" }}>
            If you were invited as a team member, ask your shop owner to send a fresh invite. Otherwise, set up your shop to get started.
          </p>
          <Link href="/signup/shop" style={{
            display: "inline-flex", alignItems: "center", justifyContent: "center",
            padding: "12px 24px", background: "#712AE2", color: "#fff",
            fontSize: 14, fontWeight: 700, borderRadius: 10, textDecoration: "none",
          }}>
            Set up your shop
          </Link>
        </div>
      </div>
    );
  }

  if (ctx.accessStatus === "inactive") {
    const { data: ended } = await createAdminClient().from("shops").select("subscription_status").eq("id", ctx.shopId).maybeSingle();
    const owes = ["unpaid", "paused"].includes((ended?.subscription_status as string | null) ?? "");
    const blockedTitle = owes ? "Your account is paused" : ended?.subscription_status === "canceled" ? "Your plan has ended" : "Your trial has ended";
    return (
      <div style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", background: "var(--dring)", padding: "0 24px" }}>
        <div style={{ maxWidth: 420, textAlign: "center" }}>
          <h1 style={{ color: "var(--dtext)", fontSize: 19, fontWeight: 800, margin: "0 0 10px", letterSpacing: "-0.02em" }}>
            {blockedTitle}
          </h1>
          <p style={{ color: "var(--dw45)", fontSize: 13.5, lineHeight: 1.6, margin: "0 0 24px" }}>
            Your data is safe and nothing has been deleted. {ctx.role === "owner" ? (owes ? "Pay your last bill to switch everything back on." : "Choose a plan to pick up right where you left off.") : "Ask your shop owner to switch Flow back on."}
          </p>
          {ctx.role === "owner" && (
            <form action={reactivate}>
              <button type="submit" style={{
                display: "inline-flex", alignItems: "center", justifyContent: "center",
                padding: "12px 24px", background: "#712AE2", color: "#fff", border: "none", cursor: "pointer",
                fontSize: 14, fontWeight: 700, borderRadius: 10,
              }}>
                {owes ? "Pay now" : "Choose a plan"}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const unreadCount = await getUnreadCount();
  const trialNotice = ctx.role === "owner" ? await getTrialNotice(createAdminClient(), ctx.shopId) : null;
  const review = ctx.role === "owner" ? await messagesToReview(createAdminClient(), ctx.shopId) : null;
  const { data: planState } = ctx.role === "owner"
    ? await createAdminClient().from("shops").select("cancel_at, paused_until, deletion_scheduled_at").eq("id", ctx.shopId).maybeSingle()
    : { data: null };

  return (
    <DashboardShell user={user} role={ctx.role} staffName={ctx.staffName} unreadCount={unreadCount} accessStatus={ctx.accessStatus} initialDark={(await cookies()).get("portal-theme")?.value !== "light"}>
      {planState && (planState.cancel_at || planState.paused_until) && <PlanStatusBanner cancelAt={planState.cancel_at} pausedUntil={planState.paused_until} deletionAt={planState.deletion_scheduled_at} />}
      {trialNotice && !review && <TrialEndNotice notice={trialNotice} />}
      {review && <MessagesReview items={review} />}
      <ShopTzProvider tz={ctx.timezone}>
        <TodayCache />
        {children}
      </ShopTzProvider>
    </DashboardShell>
  );
}
