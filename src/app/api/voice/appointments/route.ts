import { e164, fail, knownClientName, ok, phoneFromClientId, spokenTime, str, voiceRoute } from "@/lib/voice/core";
import { bookHeldSlot } from "@/lib/voice/book";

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

    const b = await bookHeldSlot(admin, shop, { slotId: body.slot_id, phone, clientName, notes: str(body.notes, 500), conversationId });
    if ("error" in b) {
      if (b.error === "slot_taken") return fail(409, "slot_taken", "That time was just taken.");
      if (b.error === "failed") return fail(500, "booking_failed", "I couldn't save that booking.");
      return fail(403, "not_accepting", "This business isn't taking new bookings right now.");
    }

    return ok({
      appointment_id: b.id,
      spoken: `${spokenTime(b.startsAt, shop.timezone ?? undefined)}${b.staffName ? ` with ${b.staffName}` : ""}`,
      deposit_link_sent: b.depositLinkSent,
    });
  });
}
