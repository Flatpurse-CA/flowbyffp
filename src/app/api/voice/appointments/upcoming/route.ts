import { ACTIVE_STATUSES, e164, fail, ok, phoneFromClientId, phoneVariants, spokenTime, voiceRoute } from "@/lib/voice/core";

/** get_upcoming_appointments: the client's future bookings, max 5, soonest first. */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body }) => {
    const phone = phoneFromClientId(body.client_id);
    if (!phone) return fail(400, "client_required", "I couldn't find that client.");
    // When the agent passes the caller's number, it must be the same client.
    const caller = e164(body.caller_phone);
    if (caller && caller !== phone) return fail(403, "not_your_appointment", "I can only look up bookings for the number you're calling from.");

    const { data } = await admin.from("appointments")
      .select("id, service_name, stylist_name, starts_at")
      .eq("shop_id", shop.id)
      .in("client_phone", phoneVariants(phone))
      .in("status", ACTIVE_STATUSES)
      .gt("starts_at", new Date().toISOString())
      .order("starts_at", { ascending: true })
      .limit(5);

    return ok({
      appointments: (data ?? []).map((a) => ({
        appointment_id: a.id,
        service: a.service_name,
        staff_name: a.stylist_name ?? null,
        spoken: spokenTime(a.starts_at as string, shop.timezone ?? undefined),
      })),
    });
  });
}
