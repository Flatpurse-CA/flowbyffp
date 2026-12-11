import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { OnboardingFlow, type TrialInfo } from "./OnboardingFlow";
import { createAdminClient } from "@/lib/supabase/admin";
import { needsCard } from "@/lib/billing/cardGate";
import { getPlan, FOUNDERS_PRICES, type PlanKey } from "@/lib/plans";
import { FOUNDERS_PLANS, remainingTrialDays } from "@/lib/billing/trialCheckout";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string }>;
}) {
  const { preview } = await searchParams;

  if (preview) {
    return (
      <OnboardingFlow
        preview
        displayName="Andre"
        shopName="Kings & Co. Barbers"
        businessType="Barbershop"
        siteUrl={SITE_URL}
        trial={{ price: 66, founder: true, days: 14 }}
      />
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("first_name").eq("id", data.user.id).maybeSingle();
  let displayName = profile?.first_name as string | undefined;
  if (!displayName) {
    const raw = (data.user.email ?? "").split("@")[0];
    displayName = raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  const admin = createAdminClient();
  const [{ data: shop }, { data: founders }] = await Promise.all([
    admin.from("shops")
      .select("name, business_type, created_at, subscription_status, trial_override, trial_started_at, plan, is_founder, founder_status")
      .eq("owner_id", data.user.id).maybeSingle(),
    admin.from("founders_program").select("spots_remaining").eq("id", true).maybeSingle(),
  ]);
  if (!shop) redirect("/signup/shop");

  let trial: TrialInfo = null;
  if (needsCard(shop)) {
    const planKey = (["starter", "pro", "pro_plus"].includes(shop.plan as string) ? shop.plan : "pro") as PlanKey;
    const list = getPlan(planKey).monthlyPrice ?? 0;
    const founder = FOUNDERS_PLANS.includes(planKey as "pro") &&
      (Boolean(shop.is_founder || shop.founder_status) || (founders?.spots_remaining ?? 0) > 0);
    trial = {
      price: founder ? FOUNDERS_PRICES[planKey as "pro"].monthly : list,
      founder,
      days: remainingTrialDays(shop.trial_started_at as string | null),
    };
  }

  return (
    <OnboardingFlow
      displayName={displayName}
      shopName={(shop.name as string | null) ?? ""}
      businessType={(shop.business_type as string | null) ?? null}
      siteUrl={SITE_URL}
      trial={trial}
    />
  );
}
