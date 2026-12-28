"use server";

import QRCode from "qrcode";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireShop } from "@/lib/dashboard/shop";
import { getRequestOrigin } from "@/lib/requestOrigin";
import { ensureCheckoutToken, loadCheckout, syncClientPayment } from "@/lib/checkout/settle";
import { bookNext, suggestNext, type NextSuggestion } from "@/lib/checkout/nextVisit";
import { sendShopSms } from "@/lib/sms/allowance";

export type CheckoutInfo = {
  beforeTax: number;
  taxLines: { label: string; rate: number; amount: number }[];
  paid: number;
  due: number;
  tipsOn: boolean;
  tipPresets: number[];
  qr: boolean;
  link: boolean;
  bookNext: boolean;
  readers: { id: string; stripeId: string; label: string }[];
};

export async function getCheckoutInfo(id: string): Promise<{ info?: CheckoutInfo; error?: string }> {
  const { shopId } = await requireShop();
  const admin = createAdminClient();
  const c = await loadCheckout(admin, { id, shopId });
  if (!c) return { error: "Booking not found" };
  const { data: readers } = await admin.from("card_readers").select("id, stripe_reader_id, label").eq("shop_id", shopId).order("created_at");
  const online = Boolean(c.shop.stripe_connected && c.shop.stripe_account_id);
  return {
    info: {
      beforeTax: c.tax.subtotal, taxLines: c.tax.lines.map((l) => ({ label: l.label, rate: l.rate, amount: l.amount })),
      paid: c.paid, due: c.due, tipsOn: c.tipsOn, tipPresets: c.tipPresets,
      qr: online && c.shop.checkout_qr_enabled, link: online && c.shop.checkout_link_enabled, bookNext: c.shop.book_next_enabled,
      readers: online ? (readers ?? []).map((r) => ({ id: r.id as string, stripeId: r.stripe_reader_id as string, label: r.label as string })) : [],
    },
  };
}

/** Opens the client's own pay page, shown as a QR code or sent by text. They pick the tip there. */
export async function startClientCheckout(id: string, channel: "qr" | "link"): Promise<{ url?: string; qr?: string; error?: string }> {
  const { shopId } = await requireShop();
  const admin = createAdminClient();
  const c = await loadCheckout(admin, { id, shopId });
  if (!c) return { error: "Booking not found" };
  if (c.appt.status === "completed") return { error: "This visit is already paid and closed" };
  if (!c.shop.stripe_connected || !c.shop.stripe_account_id) return { error: "Connect Stripe in Settings > Payments to take card payments" };
  if (channel === "qr" ? !c.shop.checkout_qr_enabled : !c.shop.checkout_link_enabled) return { error: "This way to pay is turned off in Settings > Payments" };
  if (channel === "link" && !c.appt.client_phone) return { error: "Add a phone number for this client before texting a link" };

  const token = await ensureCheckoutToken(admin, c);
  await admin.from("appointments").update({ checkout_channel: channel, checkout_started_at: new Date().toISOString() }).eq("id", id).eq("shop_id", shopId);
  const url = `${await getRequestOrigin()}/pay/${token}`;
  if (channel === "link") {
    const { error } = await sendShopSms(shopId, c.appt.client_phone!, `Hi ${c.appt.client_name.split(" ")[0]}, here's your bill for ${c.appt.service_name} at ${c.shop.name}. Pay here: ${url}`, { marketing: false, kind: "checkout_link" });
    if (error) return { error: `The text didn't send: ${error}`, url };
    return { url };
  }
  return { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 480, errorCorrectionLevel: "M" }) };
}

/** Polled by the checkout screen while the client pays. */
export async function getCheckoutStatus(id: string): Promise<{ paid: boolean; total?: number; tip?: number; method?: string | null }> {
  const { shopId } = await requireShop();
  const admin = createAdminClient();
  const c = await loadCheckout(admin, { id, shopId });
  if (!c) return { paid: false };
  if (c.appt.status !== "completed" && !(await syncClientPayment(admin, c))) return { paid: false };
  const { data: a } = await admin.from("appointments").select("status, paid_amount, tip_amount, payment_method").eq("id", id).maybeSingle();
  if (a?.status !== "completed") return { paid: false };
  revalidatePath("/dashboard/appointments");
  return { paid: true, total: Number(a.paid_amount ?? 0), tip: Number(a.tip_amount ?? 0), method: a.payment_method as string | null };
}

export async function getNextVisitSuggestion(id: string, date?: string): Promise<NextSuggestion | null> {
  const { shopId } = await requireShop();
  return suggestNext(createAdminClient(), { id, shopId, date });
}

export async function bookNextVisit(id: string, startsAt: string): Promise<{ error?: string }> {
  const { shopId } = await requireShop();
  const r = await bookNext(createAdminClient(), { id, shopId, startsAt });
  if (!r.error) revalidatePath("/dashboard/appointments");
  return r;
}
