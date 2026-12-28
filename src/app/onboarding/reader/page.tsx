import { redirect } from "next/navigation";
import { getShopContext } from "@/lib/dashboard/shop";
import { createAdminClient } from "@/lib/supabase/admin";
import { OnboardingShell } from "@/components/OnboardingShell";
import { listReaders } from "@/app/dashboard/settings/readerActions";
import { ReaderStep } from "./ReaderStep";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Set up your card reader, FlatPurse Flow" } };

/** Pair the salon's reader and run a test payment, right after setup. */
export default async function OnboardingReaderPage() {
  const ctx = await getShopContext();
  if (!ctx) redirect("/login");
  if (ctx.role !== "owner") redirect("/dashboard");
  const [{ data: shop }, readers] = await Promise.all([
    createAdminClient().from("shops").select("stripe_connected, stripe_account_id, onboarding").eq("id", ctx.shopId).maybeSingle(),
    listReaders(),
  ]);
  const from = (shop?.onboarding as { switchFrom?: string } | null)?.switchFrom;
  const next = from && from !== "fresh" && from !== "later" ? `/dashboard/migrate?from=${encodeURIComponent(from)}` : "/dashboard";
  return (
    <OnboardingShell>
      <ReaderStep connected={Boolean(shop?.stripe_connected)} started={Boolean(shop?.stripe_account_id)} readers={readers} next={next} />
    </OnboardingShell>
  );
}
