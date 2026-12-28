"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopContext } from "@/lib/dashboard/shop";
import { stripe } from "@/lib/stripe";
import { ensureLocation, syncReaderTips } from "@/lib/terminal/readers";

export type PairedReader = { id: string; stripeId: string; label: string; tested: boolean };

const TEST_CENTS = 100;

async function owner() {
  const ctx = await getShopContext();
  return ctx?.role === "owner" ? { shopId: ctx.shopId, admin: createAdminClient() } : null;
}

async function readerOf(id: string) {
  const o = await owner();
  if (!o) return null;
  const [{ data: r }, { data: s }] = await Promise.all([
    o.admin.from("card_readers").select("id, stripe_reader_id, label").eq("id", id).eq("shop_id", o.shopId).maybeSingle(),
    o.admin.from("shops").select("stripe_account_id, country").eq("id", o.shopId).maybeSingle(),
  ]);
  if (!r || !s?.stripe_account_id) return null;
  return { ...o, reader: r, account: { stripeAccount: s.stripe_account_id as string }, currency: String(s.country ?? "").trim().toLowerCase() === "united states" ? "usd" as const : "cad" as const };
}

export async function listReaders(): Promise<PairedReader[]> {
  const o = await owner();
  if (!o) return [];
  const { data } = await o.admin.from("card_readers").select("id, stripe_reader_id, label, tested_at").eq("shop_id", o.shopId).order("created_at");
  return (data ?? []).map((r) => ({ id: r.id as string, stripeId: r.stripe_reader_id as string, label: r.label as string, tested: Boolean(r.tested_at) }));
}

/** Registers the reader showing this three-word code on the salon's own Stripe account. */
export async function pairReader(code: string, name: string): Promise<{ reader?: PairedReader; error?: string }> {
  const o = await owner();
  if (!o) return { error: "Only the shop owner can pair a reader" };
  const registration = code.trim().toLowerCase().replace(/\s+/g, "-");
  if (!registration) return { error: "Type the code shown on the reader" };
  const label = name.trim().slice(0, 60) || "Front desk";
  const loc = await ensureLocation(o.admin, o.shopId).catch((e) => ({ error: e instanceof Error ? e.message : "Couldn't set up your location with Stripe", locationId: undefined, account: undefined }));
  if (loc.error || !loc.locationId || !loc.account) return { error: loc.error ?? "Couldn't set up your location with Stripe" };
  try {
    const r = await stripe().terminal.readers.create({ registration_code: registration, label, location: loc.locationId }, { stripeAccount: loc.account });
    const { data, error } = await o.admin.from("card_readers").insert({ shop_id: o.shopId, stripe_reader_id: r.id, label, device_type: r.device_type }).select("id").single();
    if (error) {
      await stripe().terminal.readers.del(r.id, {}, { stripeAccount: loc.account }).catch(() => {});
      return { error: "Couldn't save the reader. Try again." };
    }
    await syncReaderTips(o.admin, o.shopId);
    revalidatePath("/dashboard/settings");
    return { reader: { id: data.id as string, stripeId: r.id, label, tested: false } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    return { error: /registration|code/i.test(msg) ? "That code didn't work. Codes change often, so check the one on the reader right now." : msg || "Couldn't pair the reader. Try again." };
  }
}

export async function unpairReader(id: string): Promise<{ error?: string }> {
  const r = await readerOf(id);
  if (!r) return { error: "Reader not found" };
  try {
    await stripe().terminal.readers.del(r.reader.stripe_reader_id as string, {}, r.account);
  } catch (e) {
    // Already removed in Stripe: carry on and remove it here too.
    if ((e as { code?: string }).code !== "resource_missing") return { error: e instanceof Error ? e.message : "Couldn't remove the reader" };
  }
  await r.admin.from("card_readers").delete().eq("id", id).eq("shop_id", r.shopId);
  revalidatePath("/dashboard/settings");
  return {};
}

/** A $1 card payment to prove the reader works. It is refunded as soon as it goes through. */
export async function startReaderTest(id: string): Promise<{ clientSecret?: string; error?: string }> {
  const r = await readerOf(id);
  if (!r) return { error: "Reader not found" };
  try {
    // Card only: an Interac refund needs the card back on the reader, a credit card refund doesn't.
    const pi = await stripe().paymentIntents.create({ amount: TEST_CENTS, currency: r.currency, payment_method_types: ["card_present"], capture_method: "automatic", description: "Card reader test (refunded)", metadata: { kind: "reader_test", reader_id: id } }, r.account);
    return { clientSecret: pi.client_secret ?? undefined };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't start the test" };
  }
}

export async function finishReaderTest(id: string, paymentIntentId: string): Promise<{ error?: string }> {
  const r = await readerOf(id);
  if (!r) return { error: "Reader not found" };
  try {
    const pi = await stripe().paymentIntents.retrieve(paymentIntentId, {}, r.account);
    if (pi.metadata.kind !== "reader_test" || pi.metadata.reader_id !== id || pi.status !== "succeeded") return { error: "The test payment didn't go through. Try again." };
    await r.admin.from("card_readers").update({ tested_at: new Date().toISOString() }).eq("id", id);
    await stripe().refunds.create({ payment_intent: pi.id }, { ...r.account, idempotencyKey: `reader-test-${pi.id}` });
    revalidatePath("/dashboard/settings");
    return {};
  } catch (e) {
    return { error: `The reader works, but the $1 refund didn't go through: ${e instanceof Error ? e.message : "unknown error"}. Refund it in Stripe.` };
  }
}
