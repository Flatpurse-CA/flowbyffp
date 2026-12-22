import type { SupabaseClient } from "@supabase/supabase-js";
import { sendShopSms } from "@/lib/sms/allowance";
import { sendEmail } from "@/lib/resend";
import { ACTIVE_STATUSES, phoneVariants, spokenTime, type VoiceShop } from "./core";

const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

/** The normal transactional confirmation text, with the client's manage link. Never blocks the booking. */
export async function sendVoiceConfirmation(shop: VoiceShop, input: {
  phone: string; service: string; startsAt: string; staffName: string | null; manageToken: string | null; changed?: boolean; depositNote?: string | null;
}) {
  const when = spokenTime(input.startsAt, shop.timezone ?? undefined);
  const who = input.staffName ? ` with ${input.staffName}` : "";
  const lead = input.changed ? "your booking moved to" : "you're booked for";
  const link = input.manageToken ? ` Manage or cancel: ${site()}/a/${input.manageToken}` : "";
  const deposit = input.depositNote ? ` ${input.depositNote}` : "";
  try {
    await sendShopSms(shop.id, input.phone, `${shop.name}: ${lead} ${input.service} on ${when}${who}.${deposit}${link}`, { marketing: false, kind: input.changed ? "voice_reschedule" : "voice_confirmation" });
  } catch (e) {
    console.error("[voice] confirmation sms failed", e);
  }
}

export async function ownerEmail(admin: SupabaseClient, ownerId: string): Promise<string | null> {
  const { data } = await admin.auth.admin.getUserById(ownerId);
  return data?.user?.email ?? null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Email the owner. Flow has no push sender yet, so urgent voice items go by email. */
export async function alertOwner(admin: SupabaseClient, shop: VoiceShop, subject: string, lines: string[]) {
  try {
    const to = await ownerEmail(admin, shop.owner_id);
    if (!to) return;
    await sendEmail({
      to,
      subject,
      html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto">${lines.map((l) => `<p style="color:#333;font-size:14px">${esc(l)}</p>`).join("")}<p style="color:#999;font-size:12px">From Flow Voice, your phone receptionist.</p></div>`,
    });
  } catch (e) {
    console.error("[voice] owner alert failed", e);
  }
}

export type OwnedAppointment = {
  id: string; customer_id: string | null; staff_id: string | null; stylist_name: string | null; service_name: string;
  starts_at: string; duration_minutes: number; price: number; status: string; client_name: string; client_phone: string | null;
  client_email: string | null; manage_token: string | null;
};

/**
 * The appointment, only if it is upcoming, still active, and booked under the
 * caller's phone number. Anything else reads as "not yours" to the caller.
 */
export async function ownedAppointment(admin: SupabaseClient, shopId: string, appointmentId: unknown, callerPhone: string | null): Promise<OwnedAppointment | null> {
  if (typeof appointmentId !== "string" || !/^[0-9a-f-]{36}$/i.test(appointmentId) || !callerPhone) return null;
  const { data } = await admin.from("appointments")
    .select("id, customer_id, staff_id, stylist_name, service_name, starts_at, duration_minutes, price, status, client_name, client_phone, client_email, manage_token")
    .eq("id", appointmentId).eq("shop_id", shopId).maybeSingle();
  if (!data) return null;
  const a = data as OwnedAppointment;
  if (!a.client_phone || !phoneVariants(callerPhone).includes(a.client_phone)) return null;
  if (!ACTIVE_STATUSES.includes(a.status) || new Date(a.starts_at).getTime() < Date.now()) return null;
  return a;
}
