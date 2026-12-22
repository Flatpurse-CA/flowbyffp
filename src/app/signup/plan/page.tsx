import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getOnboardingContext } from "@/lib/onboarding";
import { OnboardingShell } from "@/components/OnboardingShell";
import { createAdminClient } from "@/lib/supabase/admin";
import { PlanForm } from "./PlanForm";

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; preview?: string }>;
}) {
  const { error, preview } = await searchParams;
  const ctx = await getOnboardingContext();
  if (!ctx && !preview) redirect("/signup");

  const admin = createAdminClient();
  const [{ data: founders }, { data: authUser }] = await Promise.all([
    admin.from("founders_program").select("spots_remaining").eq("id", true).maybeSingle(),
    ctx ? admin.auth.admin.getUserById(ctx.userId) : Promise.resolve({ data: { user: null } }),
  ]);
  const picked = (await cookies()).get("fp_plan")?.value;
  const initialPlan = picked && ["starter", "pro", "pro_plus"].includes(picked) ? picked : undefined;
  const unlimited = Boolean(authUser.user?.app_metadata?.unlimited);

  return (
    <OnboardingShell>
      <PlanForm error={error} foundersSpotsRemaining={founders?.spots_remaining ?? 0} unlimited={unlimited} initialPlan={initialPlan} />
    </OnboardingShell>
  );
}
