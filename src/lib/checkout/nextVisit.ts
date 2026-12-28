import type { SupabaseClient } from "@supabase/supabase-js";
import { getAvailableSlots } from "@/app/book/[handle]/actions";
import { pgrstQuote } from "@/lib/postgrest";
import { DEFAULT_TZ } from "@/lib/scheduler";
import { sendBookingConfirmedEmail } from "@/lib/resend";
import { usualCycleDays } from "@/lib/checkout/totals";

const DAY = 86_400_000;
const localDate = (d: Date, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
const localMinutes = (iso: string, tz: string) => {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso)).split(":").map(Number);
  return h * 60 + m;
};

export type NextSuggestion = {
  date: string; slots: string[]; pick: string | null; tz: string;
  cycleDays: number; fromHistory: boolean; bookedFor: string | null;
};

async function context(admin: SupabaseClient, id: string, shopId: string) {
  const { data: a } = await admin.from("appointments")
    .select("id, shop_id, customer_id, client_name, client_email, client_phone, service_name, stylist_name, staff_id, starts_at, duration_minutes, price, discount_amount")
    .eq("id", id).eq("shop_id", shopId).maybeSingle();
  if (!a) return null;
  const [{ data: shop }, { data: services }] = await Promise.all([
    admin.from("shops").select("name, timezone, street_address, city, province, phone, book_next_enabled").eq("id", shopId).maybeSingle(),
    admin.from("services").select("id, price, duration_minutes").eq("shop_id", shopId).eq("name", a.service_name).eq("active", true).limit(1),
  ]);
  return { a, shop, service: services?.[0] ?? null, tz: (shop?.timezone as string | null) ?? DEFAULT_TZ };
}

/** The same person's bookings at this shop, matched on account, email or phone. */
function sameClient(a: { customer_id: unknown; client_email: unknown; client_phone: unknown }): string | null {
  const parts = [
    a.customer_id ? `customer_id.eq.${pgrstQuote(String(a.customer_id))}` : null,
    a.client_email ? `client_email.eq.${pgrstQuote(String(a.client_email))}` : null,
    a.client_phone ? `client_phone.eq.${pgrstQuote(String(a.client_phone))}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(",") : null;
}

/** The next visit on the client's usual cycle, at their usual time, moved to the next open day if that one is full. */
export async function suggestNext(admin: SupabaseClient, input: { id: string; shopId: string; date?: string }): Promise<NextSuggestion | null> {
  const c = await context(admin, input.id, input.shopId);
  if (!c?.service || !c.shop?.book_next_enabled) return null;
  const who = sameClient(c.a);
  const { data: history } = who
    ? await admin.from("appointments").select("starts_at, status").eq("shop_id", input.shopId).or(who).order("starts_at", { ascending: false }).limit(60)
    : { data: [{ starts_at: c.a.starts_at, status: "completed" }] };
  const now = Date.now();
  const upcoming = (history ?? []).filter((h) => ["confirmed", "pending", "deposit"].includes(h.status as string) && new Date(h.starts_at as string).getTime() > now).at(-1);
  const { days, fromHistory } = usualCycleDays((history ?? []).filter((h) => h.status === "completed").slice(0, 12).map((h) => h.starts_at as string));

  const usual = localMinutes(c.a.starts_at as string, c.tz);
  const base = Math.max(new Date(c.a.starts_at as string).getTime(), now) + days * DAY;
  const slotsOn = (date: string) => getAvailableSlots({ shopId: input.shopId, serviceId: c.service!.id as string, staffId: (c.a.staff_id as string | null) ?? "any", date });

  let date = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : localDate(new Date(base), c.tz);
  let slots = await slotsOn(date);
  for (let i = 1; !input.date && !slots.length && i < 7; i++) {
    date = localDate(new Date(base + i * DAY), c.tz);
    slots = await slotsOn(date);
  }
  slots = slots.filter((s) => new Date(s).getTime() > now);
  const pick = slots.length ? slots.reduce((best, s) => Math.abs(localMinutes(s, c.tz) - usual) < Math.abs(localMinutes(best, c.tz) - usual) ? s : best) : null;
  return { date, slots, pick, tz: c.tz, cycleDays: days, fromHistory, bookedFor: (upcoming?.starts_at as string | undefined) ?? null };
}

export async function bookNext(admin: SupabaseClient, input: { id: string; shopId: string; startsAt: string }): Promise<{ error?: string; startsAt?: string }> {
  const at = new Date(input.startsAt);
  if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) return { error: "Pick a time in the future" };
  const c = await context(admin, input.id, input.shopId);
  if (!c?.service || !c.shop) return { error: "This service is no longer available" };
  const { count } = await admin.from("appointments").select("id", { count: "exact", head: true }).eq("booked_from_id", input.id).neq("status", "cancelled");
  if (count) return { error: "The next visit is already booked" };
  const open = await getAvailableSlots({ shopId: input.shopId, serviceId: c.service.id as string, staffId: (c.a.staff_id as string | null) ?? "any", date: localDate(at, c.tz) });
  if (!open.includes(at.toISOString())) return { error: "That time was just taken. Pick another." };

  const { data: made, error } = await admin.from("appointments").insert({
    shop_id: input.shopId, customer_id: c.a.customer_id, client_name: c.a.client_name, client_email: c.a.client_email, client_phone: c.a.client_phone,
    service_name: c.a.service_name, stylist_name: c.a.stylist_name, staff_id: c.a.staff_id,
    starts_at: at.toISOString(), duration_minutes: c.service.duration_minutes, price: c.service.price,
    status: "confirmed", booked_from_id: input.id,
  }).select("id").single();
  if (error || !made) return { error: error?.message ?? "Couldn't book that time" };
  if (c.a.client_email) {
    await sendBookingConfirmedEmail(c.a.client_email as string, {
      appointmentId: made.id as string, shopName: c.shop.name as string, serviceName: c.a.service_name as string,
      startsAt: at.toISOString(), tz: c.tz, durationMinutes: c.service.duration_minutes as number, stylistName: c.a.stylist_name as string | null,
      streetAddress: c.shop.street_address as string | null, city: c.shop.city as string | null, province: c.shop.province as string | null, shopPhone: c.shop.phone as string | null,
    }).catch(() => {});
  }
  return { startsAt: at.toISOString() };
}
