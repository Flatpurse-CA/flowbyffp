import { createAdminClient } from "@/lib/supabase/admin";
import { sendShopSms } from "@/lib/sms/allowance";
import { sendAppointmentReminderEmail, sendReviewRequestEmail } from "@/lib/resend";
import { twilioConfigured } from "@/lib/twilio";
import { toE164 } from "@/lib/phone";
import { DEFAULT_TZ, inQuietHours } from "@/lib/scheduler";
import { optedOutEmails } from "@/lib/unsubscribe";
import { reminder2hText, reviewText } from "@/lib/autopilot/messages";

const HOUR = 3_600_000;
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://flow.flatpurse.com";

/**
 * 2-hour reminders. Runs with the 10-minute job runner. (The 24-hour email is
 * the appointment-reminders edge function.) Bookings made inside the 2-hour
 * window get none: that client just booked.
 */
export async function runShortReminders(now = new Date()): Promise<{ sent: number; failed: number }> {
  const admin = createAdminClient();
  const out = { sent: 0, failed: 0 };
  const { data: appts } = await admin.from("appointments")
    .select("id, shop_id, client_name, client_email, client_phone, service_name, stylist_name, starts_at, created_at, shops!inner(name, timezone, phone, street_address, city, province, reminder_2h_enabled)")
    .eq("status", "confirmed").is("reminder_2h_sent_at", null).eq("shops.reminder_2h_enabled", true)
    .gt("starts_at", new Date(now.getTime() + 0.5 * HOUR).toISOString())
    .lte("starts_at", new Date(now.getTime() + 2 * HOUR).toISOString())
    .limit(200);

  for (const a of (appts ?? []) as unknown as {
    id: string; shop_id: string; client_name: string; client_email: string | null; client_phone: string | null; service_name: string; stylist_name: string | null; starts_at: string; created_at: string;
    shops: { name: string; timezone: string | null; phone: string | null; street_address: string | null; city: string | null; province: string | null };
  }[]) {
    if (new Date(a.starts_at).getTime() - new Date(a.created_at).getTime() < 2 * HOUR) continue;
    // Claim first, so an overlapping run can't send it twice.
    const { data: mine } = await admin.from("appointments").update({ reminder_2h_sent_at: now.toISOString() }).eq("id", a.id).is("reminder_2h_sent_at", null).select("id").maybeSingle();
    if (!mine) continue;
    const tz = a.shops.timezone ?? DEFAULT_TZ;
    const phone = toE164(a.client_phone);
    let error: string | undefined = "No way to reach this client";
    // Texts wait out the night (9pm to 8am), which is too late for an early booking, so those go by email.
    if (phone && twilioConfigured() && !inQuietHours(tz, now)) {
      const { data: stopped } = await admin.from("sms_opt_outs").select("phone").eq("phone", phone).maybeSingle();
      if (!stopped) {
        const time = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(a.starts_at));
        error = (await sendShopSms(a.shop_id, phone, reminder2hText({ name: a.client_name, shop: a.shops.name, service: a.service_name, time, phone: a.shops.phone }), { marketing: false, automated: true, kind: "reminder.2h" })).error;
      }
    }
    if (error && a.client_email) {
      const r = await sendAppointmentReminderEmail(a.client_email, {
        shopName: a.shops.name, serviceName: a.service_name, startsAt: a.starts_at, stylistName: a.stylist_name, tz,
        streetAddress: a.shops.street_address, city: a.shops.city, province: a.shops.province, shopPhone: a.shops.phone,
      });
      error = r.error?.message;
    }
    if (error) out.failed++; else out.sent++;
  }
  return out;
}

/** Asks for a review once, a set time after the visit (queued by finishVisit). */
export async function sendReviewRequest(appointmentId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: a } = await admin.from("appointments").select("id, shop_id, status, client_name, client_email, client_phone, review_requested_at").eq("id", appointmentId).maybeSingle();
  if (!a || a.status !== "completed" || a.review_requested_at) return;
  const { data: shop } = await admin.from("shops").select("name, handle, review_request_enabled").eq("id", a.shop_id).maybeSingle();
  if (!shop?.handle || !shop.review_request_enabled) return;
  const { data: mine } = await admin.from("appointments").update({ review_requested_at: new Date().toISOString() }).eq("id", a.id).is("review_requested_at", null).select("id").maybeSingle();
  if (!mine) return;
  const url = `${SITE}/book/${shop.handle}`;
  const email = (a.client_email as string | null)?.trim().toLowerCase();
  if (email) {
    if ((await optedOutEmails(admin, a.shop_id as string)).has(email)) return;
    await sendReviewRequestEmail(email, { shopId: a.shop_id as string, shopName: shop.name as string, reviewUrl: url });
    return;
  }
  const phone = toE164(a.client_phone as string | null);
  if (!phone || !twilioConfigured()) return;
  const { data: stopped } = await admin.from("sms_opt_outs").select("phone").eq("phone", phone).maybeSingle();
  if (stopped) return;
  await sendShopSms(a.shop_id as string, phone, reviewText({ name: String(a.client_name), shop: shop.name as string, url }), { marketing: true, automated: true, kind: "review_request" });
}
