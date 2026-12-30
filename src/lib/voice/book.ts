import { randomUUID } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isPausedNow } from "@/lib/billing/pause";
import { depositFor, newManageToken, POLICY_COLUMNS, type Policy } from "@/lib/booking/policy";
import { computeAccessStatus } from "@/lib/dashboard/accessStatus";
import { attributeAutopilotRevenue } from "@/lib/dashboard/autopilotAttribution";
import { sendNewBookingAlertEmail } from "@/lib/resend";
import { ownerEmail, sendVoiceConfirmation } from "./bookings";
import { phoneVariants, VOICE_SOURCE, type VoiceShop } from "./core";
import { claimHold, isHoldId } from "./slots";

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

export type BookResult =
  | { id: string; startsAt: string; staffName: string | null; service: string; depositLinkSent: boolean }
  | { error: "not_accepting" | "slot_taken" | "failed" };

/** The booking this call already made with this slot, if any. */
export async function alreadyBooked(admin: SupabaseClient, conversationId: string | null, slotId: unknown): Promise<string | null> {
  if (!conversationId || !isHoldId(slotId)) return null;
  const { data } = await admin.from("appointments").select("id").eq("voice_conversation_id", conversationId).eq("voice_slot_id", slotId).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** Turns a held slot into a salon booking: re-checks the calendar, saves, confirms by text and tells the owner. */
export async function bookHeldSlot(admin: SupabaseClient, shop: VoiceShop, input: { slotId: unknown; phone: string; clientName: string; notes: string; conversationId: string | null }): Promise<BookResult> {
  const { data: s } = await admin.from("shops")
    .select(`trial_started_at, subscription_status, trial_override, trial_paused_at, paused_until, stripe_connected, stripe_account_id, ${POLICY_COLUMNS}`)
    .eq("id", shop.id).maybeSingle();
  if (!s) return { error: "not_accepting" };
  const access = computeAccessStatus(s as unknown as Parameters<typeof computeAccessStatus>[0]).status;
  if (access === "grace" || access === "inactive" || isPausedNow((s as { paused_until: string | null }).paused_until)) {
    return { error: "not_accepting" };
  }

  const hold = await claimHold(admin, shop.id, input.slotId);
  if (!hold) return { error: "slot_taken" };

  const [{ data: service }, { data: staff }] = await Promise.all([
    admin.from("services").select("name, price").eq("id", hold.service_id).maybeSingle(),
    hold.staff_id ? admin.from("staff").select("full_name").eq("id", hold.staff_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (!service) return { error: "slot_taken" };
  const staffName = (staff?.full_name as string | undefined) ?? null;
  const price = Number(service.price);

  // Link a platform customer account with this phone, like a dashboard booking does.
  const { data: customer } = await admin.from("customers").select("id").eq("phone", input.phone).limit(1).maybeSingle();

  // The same deposit rule as booking online: some salons only ask new clients and long services.
  const policy = s as unknown as Policy & { stripe_connected: boolean | null; stripe_account_id: string | null };
  const { data: visits } = await admin.from("appointments").select("id").eq("shop_id", shop.id).eq("status", "completed").in("client_phone", phoneVariants(input.phone)).limit(1);
  const deposit = policy.deposit_mode && policy.deposit_mode !== "none"
    ? depositFor({ ...policy, deposit_rule: policy.deposit_rule ?? "all", deposit_over_minutes: policy.deposit_over_minutes ?? 60 }, { price, minutes: Number(hold.duration_minutes), isNewClient: !visits?.length })
    : 0;
  const canPayOnline = deposit > 0 && Boolean(policy.stripe_connected && policy.stripe_account_id);

  const id = randomUUID();
  const manageToken = newManageToken();
  const { error } = await admin.from("appointments").insert({
    id,
    shop_id: shop.id,
    customer_id: (customer?.id as string | undefined) ?? null,
    manage_token: manageToken,
    client_name: input.clientName,
    client_phone: input.phone,
    client_notes: input.notes || null,
    service_name: service.name,
    stylist_name: staffName,
    staff_id: hold.staff_id,
    starts_at: hold.starts_at,
    duration_minutes: hold.duration_minutes,
    price,
    deposit_amount: deposit > 0 ? deposit : null,
    status: deposit > 0 ? "deposit" : "confirmed",
    booking_source: VOICE_SOURCE,
    voice_conversation_id: input.conversationId,
    voice_slot_id: input.conversationId ? hold.id : null,
  });
  if (error) {
    // Give the slot back so the caller can try it again.
    await admin.from("voice_holds").delete().eq("id", hold.id);
    console.error("[voice] book insert failed", error);
    return { error: "failed" };
  }

  // The caller is waiting on the line: texts and emails go out after the answer.
  after(async () => {
    await attributeAutopilotRevenue(admin, { shopId: shop.id, clientEmail: null, clientPhone: input.phone, price, appointmentId: id });

    // Payment is never taken by voice: the text carries a secure link. A salon
    // without card payments set up has no page to link to, so it follows up itself.
    await sendVoiceConfirmation(shop, {
      phone: input.phone, service: service.name as string, startsAt: hold.starts_at, staffName, manageToken,
      depositNote: canPayOnline ? `Pay your $${deposit.toFixed(2)} deposit here: ${site()}/a/${manageToken}/deposit` : deposit > 0 ? `A deposit of $${deposit.toFixed(2)} is required; the salon will be in touch.` : null,
    });

    try {
      const to = await ownerEmail(admin, shop.owner_id);
      if (to) await sendNewBookingAlertEmail(to, { clientName: input.clientName, serviceName: service.name as string, startsAt: hold.starts_at, tz: shop.timezone, stylistName: staffName, dashboardUrl: `${site()}/dashboard/appointments` });
    } catch { /* the booking already succeeded */ }
  });

  return { id, startsAt: hold.starts_at, staffName, service: service.name as string, depositLinkSent: canPayOnline };
}
