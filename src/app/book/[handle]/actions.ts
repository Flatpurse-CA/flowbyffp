"use server";

import { claimOffer } from "@/lib/autopilot/offers";
import { isPausedNow } from "@/lib/billing/pause";
import { normalizePhoneForStorage } from "@/lib/phone";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCustomerContext } from "@/lib/dashboard/customer";
import { shopWallTimeToUTC } from "@/lib/dashboard/shopTime";
import { shopTimezone } from "@/lib/scheduler";
import { sendBookingConfirmationEmail, sendNewBookingAlertEmail } from "@/lib/resend";
import { getRequestOrigin } from "@/lib/requestOrigin";
import { stripe } from "@/lib/stripe";
import { depositFor, newManageToken, type FeeMode, type DepositRule } from "@/lib/booking/policy";
import { settleIntent } from "@/lib/checkout/settle";
import { pgrstQuote } from "@/lib/postgrest";
import { inServiceArea, validPostal } from "@/lib/booking/mobile";
import { ensureStripeCustomerId } from "@/lib/stripeCustomer";
import { attributeAutopilotRevenue } from "@/lib/dashboard/autopilotAttribution";
import { computeAccessStatus } from "@/lib/dashboard/accessStatus";
import { checkRateLimit } from "@/lib/rateLimit";
import { fillBusinessHoursDefaults } from "@/lib/dashboard/businessHours";
import { computeTax, shopTaxSettings, type TaxBreakdown } from "@/lib/tax";
import { randomUUID } from "node:crypto";
import { claimBookingDiscount, getOrCreateReferralCode } from "@/lib/clientReferrals";

const SLOT_INTERVAL_MINUTES = 30;

export async function getAvailableSlots(input: {
  shopId: string; serviceId: string; staffId: string | "any"; date: string; // date: "YYYY-MM-DD"
}): Promise<string[]> {
  const admin = createAdminClient();
  const tz = await shopTimezone(input.shopId);

  const { data: service } = await admin
    .from("services")
    .select("duration_minutes")
    .eq("id", input.serviceId)
    .eq("shop_id", input.shopId)
    .eq("active", true)
    .maybeSingle();
  if (!service) return [];
  const durationMinutes = service.duration_minutes as number;

  const weekday = new Date(`${input.date}T00:00:00Z`).getUTCDay();
  const { data: hoursRows } = await admin
    .from("business_hours")
    .select("weekday, open, start_time, end_time")
    .eq("shop_id", input.shopId);
  // No rows at all means the shop has never visited Settings > Hours — fall back
  // to the same Mon-Sat 9-6 default the settings screen itself shows, rather
  // than treating an unconfigured shop as closed every day (see page.tsx).
  const hoursRow = fillBusinessHoursDefaults(hoursRows ?? []).find(r => r.weekday === weekday);
  if (!hoursRow || !hoursRow.open) return [];

  let dayStart = shopWallTimeToUTC(input.date, String(hoursRow.start_time).slice(0, 5), tz);
  let dayEnd = shopWallTimeToUTC(input.date, String(hoursRow.end_time).slice(0, 5), tz);

  let staffIds: string[] = [];
  if (input.staffId === "any") {
    const { data: staffRows } = await admin.from("staff").select("id").eq("shop_id", input.shopId).eq("active", true);
    staffIds = (staffRows ?? []).map(s => s.id as string);
    // "Any staff" intentionally stays on the shop-wide window — narrowing to
    // each staff member's own hours here would mean a different available
    // window per candidate, which this single-window slot loop doesn't model.
  } else {
    staffIds = [input.staffId];

    // A specific staff member's own hours (if they've been configured) narrow
    // the shop-wide window. No row for this weekday = fall back to shop hours
    // unchanged, so staff added before this feature existed keep working.
    const { data: staffHoursRow } = await admin
      .from("staff_hours")
      .select("open, start_time, end_time")
      .eq("staff_id", input.staffId)
      .eq("weekday", weekday)
      .maybeSingle();

    if (staffHoursRow) {
      if (!staffHoursRow.open) return [];
      const staffStart = shopWallTimeToUTC(input.date, String(staffHoursRow.start_time).slice(0, 5), tz);
      const staffEnd = shopWallTimeToUTC(input.date, String(staffHoursRow.end_time).slice(0, 5), tz);
      dayStart = new Date(Math.max(dayStart.getTime(), staffStart.getTime()));
      dayEnd = new Date(Math.min(dayEnd.getTime(), staffEnd.getTime()));
      if (dayStart >= dayEnd) return [];
    }
  }
  const unstaffed = staffIds.length === 0;

  const { data: apptsRaw } = await admin
    .from("appointments")
    .select("staff_id, starts_at, duration_minutes")
    .eq("shop_id", input.shopId)
    .neq("status", "cancelled")
    .gte("starts_at", dayStart.toISOString())
    .lte("starts_at", new Date(dayEnd.getTime() + 4 * 60 * 60 * 1000).toISOString());
  const appts: { staff_id: string | null; starts_at: string; duration_minutes: number }[] = [...(apptsRaw ?? [])];

  // Flow Voice holds (5 minutes each) keep a slot a caller was just offered.
  // A missing table (migration not applied) just means no holds.
  const { data: holds } = await admin.from("voice_holds")
    .select("staff_id, starts_at, duration_minutes")
    .eq("shop_id", input.shopId).is("consumed_at", null).gt("expires_at", new Date().toISOString())
    .gte("starts_at", new Date(dayStart.getTime() - 8 * 60 * 60 * 1000).toISOString()).lte("starts_at", dayEnd.toISOString());
  appts.push(...((holds ?? []) as typeof appts));

  const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => aStart < bEnd && aEnd > bStart;

  // Time off (FL-087): shop closures (staff_id null) and per-staff blocks.
  const { data: offRows } = await admin.from("time_off").select("staff_id, starts_at, ends_at")
    .eq("shop_id", input.shopId).lt("starts_at", dayEnd.toISOString()).gt("ends_at", dayStart.toISOString());
  const blocked = (sid: string | null, t: number, end: number) => (offRows ?? []).some(o =>
    (o.staff_id === null || o.staff_id === sid) && overlaps(new Date(o.starts_at as string).getTime(), new Date(o.ends_at as string).getTime(), t, end));

  // Mobile Mode (FL-058): leave drive time around every visit.
  const { data: mob } = await admin.from("shops").select("mobile_enabled, drive_buffer_min").eq("id", input.shopId).maybeSingle();
  const bufferMs = mob?.mobile_enabled ? Number(mob.drive_buffer_min ?? 0) * 60000 : 0;

  // Rooms/equipment (FL-042): each resource this service needs must have spare capacity.
  const { data: needs } = await admin.from("service_resources").select("resource_id, resources!inner(capacity, active)").eq("service_id", input.serviceId);
  const resourceChecks: { capacity: number; names: Set<string> }[] = [];
  for (const n of (needs ?? []) as unknown as { resource_id: string; resources: { capacity: number; active: boolean } }[]) {
    if (!n.resources.active) continue;
    const { data: users } = await admin.from("service_resources").select("services!inner(name)").eq("resource_id", n.resource_id);
    resourceChecks.push({ capacity: n.resources.capacity, names: new Set(((users ?? []) as unknown as { services: { name: string } }[]).map(u => u.services.name)) });
  }
  const { data: apptNames } = resourceChecks.length ? await admin.from("appointments").select("service_name, starts_at, duration_minutes")
    .eq("shop_id", input.shopId).neq("status", "cancelled")
    .gte("starts_at", new Date(dayStart.getTime() - 8 * 60 * 60 * 1000).toISOString()).lte("starts_at", dayEnd.toISOString()) : { data: [] };
  const resourcesFree = (t: number, end: number) => resourceChecks.every(rc =>
    (apptNames ?? []).filter(a => rc.names.has(a.service_name as string) && overlaps(new Date(a.starts_at as string).getTime(), new Date(a.starts_at as string).getTime() + (a.duration_minutes as number) * 60000, t, end)).length < rc.capacity);

  const slots: string[] = [];
  for (let t = dayStart.getTime(); t + durationMinutes * 60000 <= dayEnd.getTime(); t += SLOT_INTERVAL_MINUTES * 60000) {
    const slotEnd = t + durationMinutes * 60000;

    const isFree = (sid: string | null) => !blocked(sid, t, slotEnd) && !appts.some(a => {
      if (a.staff_id !== sid) return false;
      const aStart = new Date(a.starts_at).getTime();
      return overlaps(aStart - bufferMs, aStart + (a.duration_minutes as number) * 60000 + bufferMs, t, slotEnd);
    });

    const available = unstaffed ? isFree(null) : staffIds.some(isFree);
    if (available && resourcesFree(t, slotEnd)) slots.push(new Date(t).toISOString());
  }

  return slots;
}

export async function createPublicBooking(input: {
  shopId: string;
  serviceId: string;
  staffId: string | null;
  startsAt: string;
  notes?: string;
  refCode?: string | null;
  offerToken?: string | null;
  address?: string;
  postal?: string;
}): Promise<{ error?: string; appointmentId?: string; discount?: number }> {
  const ctx = await getCustomerContext();
  if (!ctx) return { error: "You need to be signed in to book" };

  if (!await checkRateLimit(`create-booking:${ctx.customerId}`, 10, 10 * 60 * 1000)) {
    return { error: "Too many booking attempts — wait a few minutes and try again" };
  }

  const admin = createAdminClient();

  const { data: shop } = await admin.from("shops").select("id, owner_id, name, street_address, city, province, phone, trial_started_at, subscription_status, trial_override, trial_paused_at, client_referrals_enabled, client_referral_reward, paused_until, stripe_connected, mobile_enabled, service_fsas, travel_fee, timezone").eq("id", input.shopId).maybeSingle();
  if (!shop) return { error: "This shop couldn't be found" };

  const { status: shopAccessStatus } = computeAccessStatus(shop as { trial_started_at: string; subscription_status: string | null; trial_override: boolean; trial_paused_at: string | null });
  if (shopAccessStatus === "grace" || shopAccessStatus === "inactive" || isPausedNow(shop.paused_until as string | null)) {
    return { error: "This business isn't currently accepting new bookings" };
  }

  const { data: service } = await admin
    .from("services")
    .select("id, name, price, duration_minutes")
    .eq("id", input.serviceId)
    .eq("shop_id", input.shopId)
    .eq("active", true)
    .maybeSingle();
  if (!service) return { error: "This service is no longer available" };
  if (shop.mobile_enabled) {
    if (!input.address?.trim() || !input.postal || !validPostal(input.postal)) return { error: "Enter your street address and a valid postal code" };
    if (!inServiceArea(input.postal, (shop.service_fsas as string[]) ?? [])) return { error: "Sorry, that address is outside this business's service area" };
  }

  let stylistName: string | null = null;
  if (input.staffId) {
    const { data: staff } = await admin.from("staff").select("full_name").eq("id", input.staffId).eq("shop_id", input.shopId).eq("active", true).maybeSingle();
    if (!staff) return { error: "That team member is no longer available" };
    stylistName = staff.full_name as string;
  }

  // Re-check for a conflict at insert time (best-effort — a race is still possible
  // between two customers booking the same slot simultaneously, acceptable for v1).
  const slotStart = new Date(input.startsAt).getTime();
  const slotEnd = slotStart + (service.duration_minutes as number) * 60000;
  if (input.staffId) {
    const { data: conflicting } = await admin
      .from("appointments")
      .select("id, starts_at, duration_minutes")
      .eq("shop_id", input.shopId)
      .eq("staff_id", input.staffId)
      .neq("status", "cancelled")
      .gte("starts_at", new Date(slotStart - 4 * 60 * 60 * 1000).toISOString())
      .lte("starts_at", new Date(slotEnd).toISOString());
    const clash = (conflicting ?? []).some(a => {
      const aStart = new Date(a.starts_at).getTime();
      const aEnd = aStart + (a.duration_minutes as number) * 60000;
      return aStart < slotEnd && aEnd > slotStart;
    });
    if (clash) return { error: "That slot was just booked by someone else, pick another time" };
  }

  // The id is chosen up front so a referral discount can be claimed against
  // this exact booking before it's inserted.
  const appointmentId = randomUUID();
  // An AutoPilot offer replaces any referral discount (offers never stack).
  const offer = input.offerToken
    ? await claimOffer(admin, { shopId: input.shopId, token: input.offerToken, email: ctx.email, phone: ctx.phone, appointmentId, price: Number(service.price) })
    : null;
  const discount = offer ?? await claimBookingDiscount(admin, {
    shop: shop as { id: string; client_referrals_enabled: boolean; client_referral_reward: number },
    customerId: ctx.customerId,
    appointmentId,
    price: Number(service.price),
    refCode: input.refCode,
  });
  const travelFee = shop.mobile_enabled ? Number(shop.travel_fee ?? 0) : 0;
  const finalPrice = Math.round((Number(service.price) - (discount?.amount ?? 0) + travelFee) * 100) / 100;

  const manageToken = newManageToken();
  const { data: inserted, error } = await admin
    .from("appointments")
    .insert({
      id: appointmentId,
      shop_id: input.shopId,
      customer_id: ctx.customerId,
      manage_token: manageToken,
      location_address: shop.mobile_enabled ? `${input.address!.trim().slice(0, 200)}, ${input.postal!.toUpperCase().trim()}` : null,
      travel_fee: shop.mobile_enabled ? travelFee : null,
      card_consent_at: shop.stripe_connected ? new Date().toISOString() : null,
      client_name: ctx.fullName,
      client_phone: normalizePhoneForStorage(ctx.phone),
      client_email: ctx.email,
      client_notes: input.notes || null,
      service_name: service.name,
      stylist_name: stylistName,
      staff_id: input.staffId,
      starts_at: input.startsAt,
      duration_minutes: service.duration_minutes,
      price: finalPrice,
      discount_amount: discount?.amount ?? null,
      discount_reason: discount?.reason ?? null,
      status: "pending",
    })
    .select("id")
    .single();

  if (error || !inserted) {
    await discount?.release();
    return { error: error?.message ?? "Couldn't create that booking" };
  }

  await attributeAutopilotRevenue(admin, { shopId: input.shopId, clientEmail: ctx.email, clientPhone: ctx.phone, price: finalPrice, appointmentId: inserted.id as string });

  try {
    await sendBookingConfirmationEmail(ctx.email, {
      appointmentId: inserted.id as string,
      manageUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? "https://flow.flatpurse.com"}/a/${manageToken}`,
      shopName: shop.name as string,
      serviceName: service.name as string,
      startsAt: input.startsAt, tz: shop.timezone as string | null,
      durationMinutes: service.duration_minutes as number,
      stylistName,
      streetAddress: shop.street_address as string | null,
      city: shop.city as string | null,
      province: shop.province as string | null,
      shopPhone: shop.phone as string | null,
    });
  } catch {
    // Booking already succeeded — a failed confirmation email shouldn't fail the booking itself.
  }

  try {
    const { data: ownerRes } = await admin.auth.admin.getUserById(shop.owner_id as string);
    if (ownerRes?.user?.email) {
      const origin = await getRequestOrigin();
      await sendNewBookingAlertEmail(ownerRes.user.email, {
        clientName: ctx.fullName,
        serviceName: service.name as string,
        startsAt: input.startsAt, tz: shop.timezone as string | null,
        stylistName,
        dashboardUrl: `${origin}/dashboard/appointments`,
      });
    }
  } catch {
    // Non-fatal — the booking already succeeded.
  }

  return { appointmentId: inserted.id as string, discount: discount?.amount };
}

// Card payments are direct charges on the shop's own connected account: the
// shop pays Stripe's fees, Flow takes no application fee, and Stripe carries
// fraud and chargeback losses (see startStripeOnboarding's controller
// settings). Cards are saved on the platform customer so a client can reuse
// them at any shop, then cloned onto the shop's account for each charge.

type PayableAppointment = { id: string; shopId: string; stripeAccountId: string; kind: "deposit" | "full" | "none"; amount: number; tax: TaxBreakdown | null };
type Admin = ReturnType<typeof createAdminClient>;

/** New = has never completed a visit at this shop. */
async function isNewClient(admin: Admin, shopId: string, who: { customerId?: string | null; email?: string | null; phone?: string | null }): Promise<boolean> {
  const match = [
    who.customerId ? `customer_id.eq.${pgrstQuote(who.customerId)}` : null,
    who.email ? `client_email.eq.${pgrstQuote(who.email)}` : null,
    who.phone ? `client_phone.eq.${pgrstQuote(normalizePhoneForStorage(who.phone) ?? who.phone)}` : null,
  ].filter(Boolean).join(",");
  if (!match) return true;
  const { count } = await admin.from("appointments").select("id", { count: "exact", head: true }).eq("shop_id", shopId).eq("status", "completed").or(match);
  return !count;
}

type DepositShop = { full_price_online: boolean | null; deposit_mode: string; deposit_value: number | string; deposit_rule: string | null; deposit_over_minutes: number | null };
/** With deposits off a shop takes the full price online or nothing (its choice); with deposits on, a client owes the deposit or nothing yet. */
function payKind(shop: DepositShop, b: { price: number; minutes: number; isNewClient: boolean }): { kind: "deposit" | "full" | "none"; deposit: number } {
  if (shop.deposit_mode === "none") return { kind: b.price > 0 && shop.full_price_online !== false ? "full" : "none", deposit: 0 };
  const deposit = depositFor({
    deposit_mode: shop.deposit_mode as FeeMode, deposit_value: Number(shop.deposit_value),
    deposit_rule: (shop.deposit_rule ?? "all") as DepositRule, deposit_over_minutes: shop.deposit_over_minutes ?? 60,
  }, b);
  return deposit > 0 ? { kind: "deposit", deposit } : { kind: "none", deposit: 0 };
}

async function loadPayableAppointment(appointmentId: string, customerId: string): Promise<PayableAppointment | { error: string }> {
  const admin = createAdminClient();
  const { data: appt } = await admin
    .from("appointments")
    .select("id, shop_id, customer_id, client_email, client_phone, price, service_name, duration_minutes, status, paid_amount")
    .eq("id", appointmentId)
    .maybeSingle();
  if (!appt || appt.customer_id !== customerId) return { error: "Booking not found" };
  if (appt.paid_amount != null) return { error: "This booking is already paid" };
  if (["cancelled", "no_show", "completed"].includes(appt.status as string)) return { error: "This booking is closed" };

  const { data: shop } = await admin
    .from("shops")
    .select("stripe_account_id, stripe_connected, province, province_code, tax_registered, pst_on_services, tax_inclusive, deposit_mode, deposit_value, deposit_rule, deposit_over_minutes, full_price_online")
    .eq("id", appt.shop_id)
    .maybeSingle();
  if (!shop?.stripe_connected || !shop.stripe_account_id) return { error: "This shop isn't set up for online payments" };

  const base = { id: appt.id as string, shopId: appt.shop_id as string, stripeAccountId: shop.stripe_account_id as string };
  const price = Number(appt.price);
  const isNew = await isNewClient(admin, appt.shop_id as string, { customerId, email: appt.client_email as string | null, phone: appt.client_phone as string | null });
  const { kind, deposit } = payKind(shop, { price, minutes: appt.duration_minutes as number, isNewClient: isNew });
  // Deposits aren't taxed; tax is charged on the final bill.
  if (kind !== "full") return { ...base, kind, amount: deposit, tax: null };
  const { data: exempt } = await admin.from("services").select("id").eq("shop_id", appt.shop_id).eq("name", appt.service_name).eq("tax_exempt", true).limit(1);
  const tax = computeTax(shopTaxSettings(shop), [{ amount: price, kind: "service", exempt: Boolean(exempt?.length) }]);
  return { ...base, kind, amount: tax.total, tax };
}

/** Shown on the confirm step, before the booking exists: what this client pays today. */
export async function getPaymentPreview(input: { shopId: string; serviceId: string }): Promise<{ kind: "deposit" | "full" | "none"; amount: number }> {
  const ctx = await getCustomerContext();
  const admin = createAdminClient();
  const [{ data: shop }, { data: service }] = await Promise.all([
    admin.from("shops").select("stripe_connected, travel_fee, mobile_enabled, deposit_mode, deposit_value, deposit_rule, deposit_over_minutes, full_price_online").eq("id", input.shopId).maybeSingle(),
    admin.from("services").select("price, duration_minutes").eq("id", input.serviceId).eq("shop_id", input.shopId).maybeSingle(),
  ]);
  if (!shop?.stripe_connected || !service) return { kind: "none", amount: 0 };
  const price = Number(service.price) + (shop.mobile_enabled ? Number(shop.travel_fee ?? 0) : 0);
  const isNew = ctx ? await isNewClient(admin, input.shopId, { customerId: ctx.customerId, email: ctx.email, phone: ctx.phone }) : true;
  const { kind, deposit } = payKind(shop, { price, minutes: service.duration_minutes as number, isNewClient: isNew });
  return { kind, amount: kind === "deposit" ? deposit : price };
}

/** What the client will be charged, with tax lines, for the pay step's summary. */
export async function getAmountDue(input: { appointmentId: string }): Promise<{ kind?: "deposit" | "full" | "none"; amount?: number; tax?: TaxBreakdown | null; error?: string }> {
  const ctx = await getCustomerContext();
  if (!ctx) return { error: "You need to be signed in to pay" };
  const payable = await loadPayableAppointment(input.appointmentId, ctx.customerId);
  if ("error" in payable) return { error: payable.error };
  return { kind: payable.kind, amount: payable.amount, tax: payable.tax };
}

/** Starts saving a new card on the client's platform customer; the charge happens in payWithSavedCard once it's saved. */
export async function startNewCardSetup(input: { appointmentId: string }): Promise<{ clientSecret?: string; error?: string }> {
  const ctx = await getCustomerContext();
  if (!ctx) return { error: "You need to be signed in to pay" };
  const payable = await loadPayableAppointment(input.appointmentId, ctx.customerId);
  if ("error" in payable) return { error: payable.error };

  const admin = createAdminClient();
  const stripeCustomerId = await ensureStripeCustomerId(admin, ctx.customerId, ctx.email, ctx.fullName);
  try {
    const setup = await stripe().setupIntents.create({
      customer: stripeCustomerId,
      usage: "off_session",
      payment_method_types: ["card"],
      metadata: { appointment_id: payable.id },
    });
    return { clientSecret: setup.client_secret ?? undefined };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't start payment" };
  }
}

export async function payWithSavedCard(input: {
  appointmentId: string; paymentMethodId: string;
}): Promise<{ success?: boolean; requiresActionClientSecret?: string; stripeAccount?: string; error?: string }> {
  const ctx = await getCustomerContext();
  if (!ctx) return { error: "You need to be signed in to pay" };

  const payable = await loadPayableAppointment(input.appointmentId, ctx.customerId);
  if ("error" in payable) return { error: payable.error };
  if (payable.kind === "none") return { success: true };

  const admin = createAdminClient();
  const { data: customerRow } = await admin.from("customers").select("stripe_customer_id").eq("id", ctx.customerId).maybeSingle();
  const stripeCustomerId = customerRow?.stripe_customer_id as string | undefined;
  if (!stripeCustomerId) return { error: "No saved card found" };

  const pm = await stripe().paymentMethods.retrieve(input.paymentMethodId);
  if (pm.customer !== stripeCustomerId) return { error: "This card doesn't belong to you" };

  try {
    const cloned = await stripe().paymentMethods.create(
      { customer: stripeCustomerId, payment_method: input.paymentMethodId },
      { stripeAccount: payable.stripeAccountId },
    );
    const intent = await stripe().paymentIntents.create(
      {
        amount: Math.round(payable.amount * 100),
        currency: "cad",
        payment_method: cloned.id,
        payment_method_types: ["card"],
        confirm: true,
        metadata: {
          appointment_id: payable.id,
          kind: payable.kind,
          ...(payable.tax ? { tax_amount: payable.tax.tax.toFixed(2) } : {}),
        },
      },
      { stripeAccount: payable.stripeAccountId },
    );
    if (intent.status === "requires_action" && intent.client_secret) {
      return { requiresActionClientSecret: intent.client_secret, stripeAccount: payable.stripeAccountId };
    }
    if (intent.status === "succeeded") await settleIntent(admin, intent, payable.stripeAccountId);
    if (intent.status === "succeeded" || intent.status === "processing") return { success: true };
    return { error: "Payment could not be completed" };
  } catch (e) {
    const stripeErr = e as { payment_intent?: { client_secret?: string | null }; message?: string };
    if (stripeErr.payment_intent?.client_secret) {
      return { requiresActionClientSecret: stripeErr.payment_intent.client_secret, stripeAccount: payable.stripeAccountId };
    }
    return { error: stripeErr.message ?? "Payment failed" };
  }
}

/** After a card needed extra bank approval: records the payment without waiting for Stripe's webhook. */
export async function recordApprovedPayment(input: { appointmentId: string; clientSecret: string }): Promise<void> {
  const ctx = await getCustomerContext();
  const intentId = input.clientSecret.split("_secret_")[0];
  if (!ctx || !/^pi_[A-Za-z0-9]+$/.test(intentId)) return;
  const admin = createAdminClient();
  const { data: appt } = await admin.from("appointments").select("customer_id, shop_id").eq("id", input.appointmentId).maybeSingle();
  if (!appt || appt.customer_id !== ctx.customerId) return;
  const { data: shop } = await admin.from("shops").select("stripe_account_id").eq("id", appt.shop_id).maybeSingle();
  if (!shop?.stripe_account_id) return;
  try {
    const intent = await stripe().paymentIntents.retrieve(intentId, {}, { stripeAccount: shop.stripe_account_id as string });
    if (intent.metadata?.appointment_id === input.appointmentId) await settleIntent(admin, intent, shop.stripe_account_id as string);
  } catch { /* the webhook records it instead */ }
}

export async function submitReview(input: { shopId: string; rating: number; comment?: string }): Promise<{ error?: string }> {
  const ctx = await getCustomerContext();
  if (!ctx) return { error: "Sign in to leave a review" };
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return { error: "Pick a rating between 1 and 5 stars" };
  }

  const admin = createAdminClient();
  const { data: completedAppt } = await admin
    .from("appointments")
    .select("id")
    .eq("shop_id", input.shopId)
    .eq("customer_id", ctx.customerId)
    .eq("status", "completed")
    .limit(1)
    .maybeSingle();
  if (!completedAppt) return { error: "You can leave a review after a completed appointment here" };

  const { error } = await admin.from("reviews").upsert(
    {
      shop_id: input.shopId,
      customer_id: ctx.customerId,
      rating: input.rating,
      comment: input.comment?.trim() || null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "shop_id,customer_id" },
  );
  if (error) return { error: error.message };
  return {};
}

export async function deleteReview(shopId: string): Promise<{ error?: string }> {
  const ctx = await getCustomerContext();
  if (!ctx) return { error: "Sign in required" };

  const admin = createAdminClient();
  const { error } = await admin.from("reviews").delete().eq("shop_id", shopId).eq("customer_id", ctx.customerId);
  if (error) return { error: error.message };
  return {};
}

/** The signed-in client's referral link for this shop, or null when the shop has referrals off. */
export async function getMyReferralLink(shopId: string): Promise<{ url: string; reward: number } | null> {
  const ctx = await getCustomerContext();
  if (!ctx) return null;
  const admin = createAdminClient();
  const { data: shop } = await admin.from("shops").select("handle, client_referrals_enabled, client_referral_reward").eq("id", shopId).maybeSingle();
  if (!shop?.client_referrals_enabled || !shop.handle) return null;
  const code = await getOrCreateReferralCode(admin, shopId, ctx.customerId);
  return { url: `${await getRequestOrigin()}/book/${shop.handle}?ref=${code}`, reward: Number(shop.client_referral_reward) };
}
