"use server";

import type Stripe from "stripe";
import { revalidatePath } from "next/cache";
import { logShopAction } from "@/lib/audit";
import { getShopContext, getAuthUser } from "@/lib/dashboard/shop";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { canRefund } from "@/lib/auth/permissions";
import { REFUND_COLUMNS, refundTax, splitRefund, syncRefunded, visitCharges, type RefundAppt } from "@/lib/checkout/refunds";

export type RefundResult = {
  error?: string;
  /** Interac goes back only when the client taps the same card on the reader. */
  reader?: { id: string; label: string; cents: number };
  /** Paid in cash, so the shop hands this back. */
  cash?: number;
};

async function load(appointmentId: string) {
  const ctx = await getShopContext();
  if (!ctx || !(await canRefund(ctx))) return { error: "Only the owner, or a team member they allow, can issue refunds" as const };
  const admin = createAdminClient();
  const [{ data: a }, { data: shop }, user] = await Promise.all([
    admin.from("appointments").select(REFUND_COLUMNS).eq("id", appointmentId).eq("shop_id", ctx.shopId).maybeSingle(),
    admin.from("shops").select("stripe_account_id").eq("id", ctx.shopId).maybeSingle(),
    getAuthUser(),
  ]);
  if (!a) return { error: "Payment not found" as const };
  return { admin, shopId: ctx.shopId, a: a as unknown as RefundAppt, account: (shop?.stripe_account_id as string | null) ?? null, userId: user?.id ?? null };
}

/** FL-038: the owner (or staff they allow) refunds a payment with a required reason. Tax is reversed in proportion. */
export async function refundPayment(input: { appointmentId: string; amount: number; reason: string }): Promise<RefundResult> {
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) return { error: "A reason is required" };
  const l = await load(input.appointmentId);
  if ("error" in l) return { error: l.error };
  const { admin, shopId, a, account, userId } = l;
  const cents = Math.round(input.amount * 100);

  let charges: Awaited<ReturnType<typeof visitCharges>> = [];
  let refunded: number;
  try {
    if (account && (a.stripe_payment_intent || a.deposit_payment_intent)) charges = await visitCharges(a, account);
    refunded = await syncRefunded(admin, a, charges.length ? account : null);
  } catch {
    return { error: "Couldn't reach Stripe. Try again in a minute." };
  }
  const leftCents = Math.round(Number(a.paid_amount ?? 0) * 100) - Math.round(refunded * 100);
  if (!(cents > 0) || cents > leftCents) return { error: leftCents > 0 ? `You can refund up to $${(leftCents / 100).toFixed(2)}` : "This payment is already fully refunded" };

  const parts = splitRefund(cents, charges);
  if (parts.cashCents > 0 && a.payment_method !== "cash") return { error: "Part of this payment can't be matched in Stripe. Refund it in the card payments list instead." };

  let reader: { id: string; stripeId: string; label: string } | null = null;
  if (parts.interac.length) {
    const { data: r } = await admin.from("card_readers").select("id, stripe_reader_id, label").eq("shop_id", shopId).order("created_at").limit(1).maybeSingle();
    if (!r) return { error: "Interac refunds need your card reader and the client's card. Pair the reader in Settings, Payments." };
    reader = { id: r.id as string, stripeId: r.stripe_reader_id as string, label: r.label as string };
  }

  const record = (amount: number, refundId: string | null) =>
    admin.from("refunds").upsert({ shop_id: shopId, appointment_id: a.id, amount, tax_amount: refundTax(a, amount), reason, refunded_by: userId, stripe_refund_id: refundId }, { onConflict: "stripe_refund_id" });

  try {
    for (const p of parts.card) {
      const r = await stripe().refunds.create({ payment_intent: p.intent, amount: p.cents, metadata: { reason, tax_reversed: refundTax(a, p.cents / 100).toFixed(2) } }, { stripeAccount: account! });
      await record(p.cents / 100, r.id);
    }
    if (parts.cashCents > 0) await record(parts.cashCents / 100, null);
    if (reader) {
      const p = parts.interac[0];
      await stripe().terminal.readers.refundPayment(reader.stripeId, { payment_intent: p.intent, amount: p.cents, metadata: { reason } }, { stripeAccount: account! });
    }
  } catch (e) {
    return { error: (e as { message?: string }).message ?? "Refund failed" };
  } finally {
    await syncRefunded(admin, a, charges.length ? account : null).catch(() => {});
    revalidatePath("/dashboard/payments");
  }
  const done = cents - parts.interac.reduce((s, p) => s + p.cents, 0);
  if (done > 0) await logShopAction("refund", { amount: (done / 100).toFixed(2), reason });
  return {
    ...(parts.cashCents > 0 ? { cash: parts.cashCents / 100 } : {}),
    ...(reader ? { reader: { id: reader.id, label: reader.label, cents: parts.interac[0].cents } } : {}),
  };
}

/** Polled while the client taps their Interac card. */
export async function checkReaderRefund(input: { appointmentId: string; readerId: string; reason: string }): Promise<{ status: "waiting" | "done" | "failed"; error?: string }> {
  const l = await load(input.appointmentId);
  if ("error" in l) return { status: "failed", error: l.error };
  const { admin, shopId, a, account, userId } = l;
  const { data: r } = await admin.from("card_readers").select("stripe_reader_id").eq("id", input.readerId).eq("shop_id", shopId).maybeSingle();
  if (!r || !account) return { status: "failed", error: "Reader not found" };
  const reader = (await stripe().terminal.readers.retrieve(r.stripe_reader_id as string, {}, { stripeAccount: account })) as Stripe.Terminal.Reader;
  const action = reader.action;
  if (action?.type !== "refund_payment") return { status: "failed", error: "The refund was cancelled on the reader" };
  if (action.status === "in_progress") return { status: "waiting" };
  if (action.status === "failed") return { status: "failed", error: action.failure_message ?? "The card was declined. Use the same card the client paid with." };
  const refund = action.refund_payment?.refund;
  const refundId = typeof refund === "string" ? refund : refund?.id ?? null;
  const intent = action.refund_payment?.payment_intent;
  // The reader's last action must be for this visit.
  const intentId = typeof intent === "string" ? intent : intent?.id;
  if (!refundId || (intentId !== a.stripe_payment_intent && intentId !== a.deposit_payment_intent)) return { status: "failed", error: "Couldn't match the refund. Check the card payments list." };
  const amount = (action.refund_payment?.amount ?? 0) / 100;
  const { data: seen } = await admin.from("refunds").select("id, refunded_by").eq("stripe_refund_id", refundId).maybeSingle();
  if (!seen?.refunded_by) {
    await admin.from("refunds").upsert({ shop_id: shopId, appointment_id: a.id, amount, tax_amount: refundTax(a, amount), reason: input.reason.trim().slice(0, 300) || "Interac refund", refunded_by: userId, stripe_refund_id: refundId }, { onConflict: "stripe_refund_id" });
    await logShopAction("refund", { amount: amount.toFixed(2), reason: input.reason });
  }
  await syncRefunded(admin, a, account);
  revalidatePath("/dashboard/payments");
  return { status: "done" };
}

export async function cancelReaderRefund(readerId: string): Promise<void> {
  const ctx = await getShopContext();
  if (!ctx || !(await canRefund(ctx))) return;
  const admin = createAdminClient();
  const [{ data: r }, { data: s }] = await Promise.all([
    admin.from("card_readers").select("stripe_reader_id").eq("id", readerId).eq("shop_id", ctx.shopId).maybeSingle(),
    admin.from("shops").select("stripe_account_id").eq("id", ctx.shopId).maybeSingle(),
  ]);
  if (r && s?.stripe_account_id) await stripe().terminal.readers.cancelAction(r.stripe_reader_id as string, {}, { stripeAccount: s.stripe_account_id as string }).catch(() => {});
}

/** Opens Stripe's own payments list inside Flow: refunds, disputes and evidence. Owner only. */
export async function paymentsSession(): Promise<{ clientSecret?: string; error?: string }> {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return { error: "Only the shop owner can open this" };
  const { data: s } = await createAdminClient().from("shops").select("stripe_account_id").eq("id", ctx.shopId).maybeSingle();
  if (!s?.stripe_account_id) return { error: "Connect Stripe in Settings, Payments first" };
  try {
    const session = await stripe().accountSessions.create({
      account: s.stripe_account_id as string,
      components: { payments: { enabled: true, features: { refund_management: true, dispute_management: true, capture_payments: true } } },
    });
    return { clientSecret: session.client_secret };
  } catch (e) {
    console.error("payments session failed", e);
    return { error: "Couldn't load your card payments. Try again in a minute." };
  }
}
