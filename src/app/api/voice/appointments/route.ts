import { randomUUID } from "node:crypto";
import { isPausedNow } from "@/lib/billing/pause";
import { amountFor, newManageToken, POLICY_COLUMNS, type FeeMode } from "@/lib/booking/policy";
import { computeAccessStatus } from "@/lib/dashboard/accessStatus";
import { attributeAutopilotRevenue } from "@/lib/dashboard/autopilotAttribution";
import { sendNewBookingAlertEmail } from "@/lib/resend";
import { VOICE_SOURCE, e164, fail, knownClientName, ok, phoneFromClientId, spokenTime, str, voiceRoute } from "@/lib/voice/core";
import { claimHold } from "@/lib/voice/slots";
import { ownerEmail, sendVoiceConfirmation } from "@/lib/voice/bookings";

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

/** book_appointment: book a held slot; creates the client if they're new (same as the no-account booking form). */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body, conversationId }) => {
    // Who: a returning client (client_id from lookup_client) or a new one.
    const returningPhone = phoneFromClientId(body.client_id);
    const phone = returningPhone ?? e164(body.phone);
    if (!phone) return fail(400, "phone_required", "I need a phone number for the booking.");
    let clientName = [str(body.first_name, 60), str(body.last_name, 60)].filter(Boolean).join(" ");
    if (returningPhone && !clientName) clientName = (await knownClientName(admin, shop.id, phone)) ?? "";
    if (!clientName) return fail(400, "name_required", "I need the client's name for the booking.");

    const { data: s } = await admin.from("shops")
      .select(`trial_started_at, subscription_status, trial_override, trial_paused_at, paused_until, ${POLICY_COLUMNS}`)
      .eq("id", shop.id).maybeSingle();
    if (!s) return fail(404, "not_found", "This business couldn't be found.");
    const access = computeAccessStatus(s as unknown as Parameters<typeof computeAccessStatus>[0]).status;
    if (access === "grace" || access === "inactive" || isPausedNow((s as { paused_until: string | null }).paused_until)) {
      return fail(403, "not_accepting", "This business isn't taking new bookings right now.");
    }

    const hold = await claimHold(admin, shop.id, body.slot_id);
    if (!hold) return fail(409, "slot_taken", "That time was just taken.");

    const [{ data: service }, { data: staff }] = await Promise.all([
      admin.from("services").select("name, price").eq("id", hold.service_id).maybeSingle(),
      hold.staff_id ? admin.from("staff").select("full_name").eq("id", hold.staff_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    if (!service) return fail(409, "slot_taken", "That time was just taken.");
    const staffName = (staff?.full_name as string | undefined) ?? null;
    const price = Number(service.price);

    // Link a platform customer account with this phone, like a dashboard booking does.
    const { data: customer } = await admin.from("customers").select("id").eq("phone", phone).limit(1).maybeSingle();

    const policy = s as unknown as { deposit_mode: FeeMode; deposit_value: number };
    const deposit = policy.deposit_mode && policy.deposit_mode !== "none" ? amountFor(policy.deposit_mode, Number(policy.deposit_value), price) : 0;

    const id = randomUUID();
    const manageToken = newManageToken();
    const { error } = await admin.from("appointments").insert({
      id,
      shop_id: shop.id,
      customer_id: (customer?.id as string | undefined) ?? null,
      manage_token: manageToken,
      client_name: clientName,
      client_phone: phone,
      client_notes: str(body.notes, 500) || null,
      service_name: service.name,
      stylist_name: staffName,
      staff_id: hold.staff_id,
      starts_at: hold.starts_at,
      duration_minutes: hold.duration_minutes,
      price,
      deposit_amount: deposit > 0 ? deposit : null,
      status: deposit > 0 ? "deposit" : "confirmed",
      booking_source: VOICE_SOURCE,
      voice_conversation_id: conversationId,
    });
    if (error) {
      // Give the slot back so the caller can try it again.
      await admin.from("voice_holds").delete().eq("id", hold.id);
      console.error("[voice] book insert failed", error);
      return fail(500, "booking_failed", "I couldn't save that booking.");
    }

    await attributeAutopilotRevenue(admin, { shopId: shop.id, clientEmail: null, clientPhone: phone, price, appointmentId: id });

    // No-account clients have no way to pay a deposit online yet, so the text
    // tells them it's due and the salon follows up. Payment is never taken by voice.
    await sendVoiceConfirmation(shop, {
      phone, service: service.name as string, startsAt: hold.starts_at, staffName, manageToken,
      depositNote: deposit > 0 ? `A deposit of $${deposit.toFixed(2)} is required; the salon will be in touch.` : null,
    });

    try {
      const to = await ownerEmail(admin, shop.owner_id);
      if (to) await sendNewBookingAlertEmail(to, { clientName, serviceName: service.name as string, startsAt: hold.starts_at, tz: shop.timezone, stylistName: staffName, dashboardUrl: `${site()}/dashboard/appointments` });
    } catch { /* the booking already succeeded */ }

    return ok({
      appointment_id: id,
      spoken: `${spokenTime(hold.starts_at, shop.timezone ?? undefined)}${staffName ? ` with ${staffName}` : ""}`,
      deposit_link_sent: false,
    });
  });
}
