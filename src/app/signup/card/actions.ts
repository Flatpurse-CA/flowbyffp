"use server";

import { redirect } from "next/navigation";
import { getShopContext } from "@/lib/dashboard/shop";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRequestOrigin } from "@/lib/requestOrigin";
import { createPlanCheckout } from "@/lib/billing/trialCheckout";
import { stripe } from "@/lib/stripe";
import type { BillablePlanKey, BillingInterval } from "@/lib/plans";

const BILLABLE: BillablePlanKey[] = ["starter", "pro", "pro_plus"];

/** From the "your trial has ended" screen: pay what's owed, or pick a plan again. */
export async function reactivate() {
  const ctx = await getShopContext();
  if (!ctx) redirect("/login");
  if (ctx.role !== "owner") redirect("/dashboard");
  const { data: shop } = await createAdminClient().from("shops").select("stripe_customer_id, subscription_status").eq("id", ctx.shopId).maybeSingle();
  let url = "/signup/card";
  if (shop?.stripe_customer_id && ["past_due", "unpaid", "paused"].includes(shop.subscription_status as string)) {
    const customer = shop.stripe_customer_id as string;
    // Stripe turns the plan back on once the open bill is paid.
    const open = await stripe().invoices.list({ customer, status: "open", limit: 1 }).catch(() => null);
    url = open?.data[0]?.hosted_invoice_url
      ?? (await stripe().billingPortal.sessions.create({ customer, return_url: `${await getRequestOrigin()}/dashboard` }).catch(() => null))?.url
      ?? "/dashboard";
  }
  redirect(url);
}

export async function startCardCheckout(formData: FormData) {
  const ctx = await getShopContext();
  if (!ctx) redirect("/login");
  if (ctx.role !== "owner") redirect("/dashboard");

  const admin = createAdminClient();
  const { data: shop } = await admin.from("shops").select("plan, subscription_status").eq("id", ctx.shopId).maybeSingle();
  const raw = (formData.get("plan") as string | null) ?? (shop?.plan as string | null) ?? "pro";
  const planKey = (BILLABLE.includes(raw as BillablePlanKey) ? raw : "pro") as BillablePlanKey;
  const interval: BillingInterval = formData.get("interval") === "annual" ? "annual" : "monthly";

  // Owners switching from another app land on the importer once the trial starts.
  const { data: ob } = await admin.from("shops").select("onboarding").eq("id", ctx.shopId).maybeSingle();
  const answers = ob?.onboarding as { switchFrom?: string; hasReader?: boolean } | null;
  const from = answers?.switchFrom;
  const successPath = shop?.subscription_status === "canceled" ? "/dashboard?welcome=back" : answers?.hasReader ? "/onboarding/reader?trial=started" : from && from !== "fresh" && from !== "later" ? `/dashboard/migrate?from=${encodeURIComponent(from)}&trial=started` : "/dashboard?trial=started";

  const res = await createPlanCheckout({
    admin,
    shopId: ctx.shopId,
    planKey,
    interval,
    claimFounders: true,
    origin: await getRequestOrigin(),
    successPath,
    cancelPath: "/signup/card?cancelled=1",
  });
  if (res.error || !res.url) redirect(`/signup/card?error=${encodeURIComponent(res.error ?? "Couldn't open checkout")}`);
  redirect(res.url);
}
