import { insideWindow, POLICY_COLUMNS } from "@/lib/booking/policy";
import { sendBookingRescheduledEmail } from "@/lib/resend";
import { e164, fail, ok, spokenTime, voiceRoute } from "@/lib/voice/core";
import { claimHold } from "@/lib/voice/slots";
import { ownedAppointment, sendVoiceConfirmation } from "@/lib/voice/bookings";

/** reschedule_appointment: move a booking to a new held slot. Caller must own it. */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body }) => {
    const appt = await ownedAppointment(admin, shop.id, body.appointment_id, e164(body.caller_phone));
    if (!appt) return fail(403, "not_your_appointment", "I can't find that booking under the number you're calling from.");

    const { data: policy } = await admin.from("shops").select(POLICY_COLUMNS).eq("id", shop.id).maybeSingle();
    const windowHours = Number((policy as { cancel_window_hours?: number } | null)?.cancel_window_hours ?? 0);
    if (windowHours > 0 && insideWindow(appt.starts_at, windowHours)) {
      return fail(409, "inside_change_window", `Changes within ${windowHours} hours of the appointment need the salon directly.`);
    }

    const hold = await claimHold(admin, shop.id, body.new_slot_id, appt.id);
    if (!hold) return fail(409, "slot_taken", "That time was just taken.");

    const [{ data: service }, { data: staff }] = await Promise.all([
      admin.from("services").select("name").eq("id", hold.service_id).maybeSingle(),
      hold.staff_id ? admin.from("staff").select("full_name").eq("id", hold.staff_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const staffName = (staff?.full_name as string | undefined) ?? null;
    const serviceName = (service?.name as string | undefined) ?? appt.service_name;

    const { error } = await admin.from("appointments").update({
      starts_at: hold.starts_at,
      duration_minutes: hold.duration_minutes,
      staff_id: hold.staff_id,
      stylist_name: staffName,
      service_name: serviceName,
      updated_at: new Date().toISOString(),
    }).eq("id", appt.id);
    if (error) {
      await admin.from("voice_holds").delete().eq("id", hold.id);
      return fail(500, "reschedule_failed", "I couldn't move that booking.");
    }

    await sendVoiceConfirmation(shop, { phone: appt.client_phone!, service: serviceName, startsAt: hold.starts_at, staffName, manageToken: appt.manage_token, changed: true });
    if (appt.client_email) {
      try {
        await sendBookingRescheduledEmail(appt.client_email, { appointmentId: appt.id, shopName: shop.name, serviceName, startsAt: hold.starts_at, tz: shop.timezone, durationMinutes: hold.duration_minutes, stylistName: staffName, shopPhone: shop.phone });
      } catch { /* the move already succeeded */ }
    }

    return ok({ spoken: `${spokenTime(hold.starts_at, shop.timezone ?? undefined)}${staffName ? ` with ${staffName}` : ""}` });
  });
}
