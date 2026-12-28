import type { SupabaseClient } from "@supabase/supabase-js";
import { localParts, zonedTime } from "@/lib/scheduler";
import { stripe } from "@/lib/stripe";
import { loadBusiness, monthMinutes } from "./business";
import { VOICE_TZ } from "./core";
import { overage } from "./rules";

/**
 * On the first days of a month, bills last month's extra minutes to shops that
 * turned extra minutes on. One bill per shop and month: the saved row and the
 * Stripe key both stop a second one.
 */
export async function billVoiceOverage(admin: SupabaseClient, now = new Date()): Promise<number> {
  const p = localParts(now, VOICE_TZ);
  if (p.d > 5) return 0;
  const last = new Date(zonedTime(VOICE_TZ, p.y, p.m, 1, 0).getTime() - 3_600_000);
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: VOICE_TZ, year: "numeric", month: "2-digit" }).format(last);
  const label = new Intl.DateTimeFormat("en-CA", { timeZone: VOICE_TZ, year: "numeric", month: "long" }).format(last);

  const { data: shops } = await admin.from("shops").select("id, stripe_customer_id").eq("voice_overage_ok", true).eq("subscription_status", "active").not("stripe_customer_id", "is", null).limit(1000);
  let billed = 0;
  for (const s of shops ?? []) {
    const b = await loadBusiness(admin, s.id);
    if (!b) continue;
    const m = await monthMinutes(admin, b, last);
    const o = overage(m.used, m.included);
    if (!o.minutes) continue;
    const { error } = await admin.from("voice_overage_bills").insert({ shop_id: b.id, month, minutes: o.minutes, amount_cents: o.cents });
    if (error) continue; // already billed
    const key = `voice-overage-${b.id}-${month}`;
    const customer = s.stripe_customer_id as string;
    try {
      const inv = await stripe().invoices.create({ customer, currency: "cad", auto_advance: true, collection_method: "charge_automatically", pending_invoice_items_behavior: "exclude", description: `Flow Voice extra minutes, ${label}` }, { idempotencyKey: key });
      await stripe().invoiceItems.create({ customer, invoice: inv.id, currency: "cad", amount: o.cents, description: `${o.minutes} extra Flow Voice minutes in ${label}` }, { idempotencyKey: `${key}-item` });
      billed++;
    } catch (e) {
      console.error("[voice] overage bill failed, will try again", e);
      await admin.from("voice_overage_bills").delete().eq("shop_id", b.id).eq("month", month);
    }
  }
  return billed;
}
