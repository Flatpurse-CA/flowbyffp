import { amountFor, insideWindow, POLICY_COLUMNS, type Policy } from "@/lib/booking/policy";
import { unattributeAutopilotRevenue } from "@/lib/dashboard/autopilotAttribution";
import { e164, fail, ok, voiceRoute } from "@/lib/voice/core";
import { ownedAppointment } from "@/lib/voice/bookings";

/**
 * cancel_appointment: cancel under the salon's own policy. Never charges a
 * card. The freed slot is picked up by AutoPilot's Last-Minute Slot Filler,
 * which looks for recently cancelled bookings on its next run.
 */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body }) => {
    const appt = await ownedAppointment(admin, shop.id, body.appointment_id, e164(body.caller_phone));
    if (!appt) return fail(403, "not_your_appointment", "I can't find that booking under the number you're calling from.");

    const { data: p } = await admin.from("shops").select(POLICY_COLUMNS).eq("id", shop.id).maybeSingle();
    const policy = p as unknown as Policy | null;
    const fee = policy && insideWindow(appt.starts_at, policy.cancel_window_hours)
      ? amountFor(policy.late_cancel_fee_mode, policy.late_cancel_fee_value, Number(appt.price))
      : 0;

    // The reason (body.reason) is said on the call and kept in the post-call summary.
    const { error } = await admin.from("appointments").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", appt.id);
    if (error) return fail(500, "cancel_failed", "I couldn't cancel that booking.");
    await unattributeAutopilotRevenue(admin, appt.id);

    return ok({ cancelled: true, fee_applies: fee > 0 });
  });
}
