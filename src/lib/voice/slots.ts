import type { SupabaseClient } from "@supabase/supabase-js";
import { getAvailableSlots } from "@/app/book/[handle]/actions";
import { HOLD_MINUTES, addDays, isoWithOffset, localHour, spokenTime, todayLocal } from "./core";

export type StaffRow = { id: string; full_name: string };
export type VoiceSlot = { slot_id: string; start: string; spoken: string; staff_name: string | null };

const MAX_SLOTS = 6;
const MAX_DAYS = 14;
const MIN_LEAD_MS = 15 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isHoldId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

const inTimeOfDay = (iso: string, tod: string, tz: string) => {
  const h = localHour(iso, tz);
  if (tod === "morning") return h < 12;
  if (tod === "afternoon") return h >= 12 && h < 17;
  if (tod === "evening") return h >= 17;
  return true;
};

/**
 * Up to 6 open times (nearest first), each held for 5 minutes for this call.
 * Reuses the booking page's slot logic (hours, staff hours, time off, buffers,
 * rooms), then pins a real staff member to every slot so the hold is exact.
 */
export async function findAndHoldSlots(admin: SupabaseClient, input: {
  shopId: string;
  service: { id: string; minutes: number };
  staff: StaffRow | null;
  allStaff: StaffRow[];
  dateFrom: string | null;
  dateTo: string | null;
  timeOfDay: string | null;
  conversationId: string | null;
  tz: string;
}): Promise<VoiceSlot[]> {
  const nowIso = new Date().toISOString();
  // Expired holds go first (they'd block the one-open-hold index), then this
  // call's own earlier holds: a caller asking again shouldn't compete with themself.
  await admin.from("voice_holds").delete().eq("shop_id", input.shopId).is("consumed_at", null).lte("expires_at", nowIso);
  if (input.conversationId) {
    await admin.from("voice_holds").delete().eq("shop_id", input.shopId).is("consumed_at", null).eq("conversation_id", input.conversationId);
  }

  const today = todayLocal(input.tz);
  const from = input.dateFrom && input.dateFrom > today ? input.dateFrom : today;
  const lastAllowed = addDays(from, MAX_DAYS - 1);
  const to = input.dateTo && input.dateTo >= from ? (input.dateTo < lastAllowed ? input.dateTo : lastAllowed) : addDays(from, 6);

  const times: string[] = [];
  for (let d = from; d <= to && times.length < MAX_SLOTS; d = addDays(d, 1)) {
    const daySlots = await getAvailableSlots({ shopId: input.shopId, serviceId: input.service.id, staffId: input.staff?.id ?? "any", date: d });
    for (const s of daySlots) {
      if (new Date(s).getTime() < Date.now() + MIN_LEAD_MS) continue;
      if (input.timeOfDay && !inTimeOfDay(s, input.timeOfDay, input.tz)) continue;
      times.push(s);
      if (times.length >= MAX_SLOTS) break;
    }
  }
  if (times.length === 0) return [];

  // Pin a staff member to each "any staff" slot: first one free at that time.
  const assign = new Map<string, StaffRow | null>();
  if (input.staff || input.allStaff.length === 0) {
    for (const t of times) assign.set(t, input.staff);
  } else {
    const first = new Date(times[0]).getTime();
    const last = new Date(times[times.length - 1]).getTime() + input.service.minutes * 60_000;
    const winStart = new Date(first - 8 * 3_600_000).toISOString();
    const winEnd = new Date(last).toISOString();
    const [{ data: appts }, { data: holds }, { data: off }] = await Promise.all([
      admin.from("appointments").select("staff_id, starts_at, duration_minutes").eq("shop_id", input.shopId).neq("status", "cancelled").gte("starts_at", winStart).lte("starts_at", winEnd),
      admin.from("voice_holds").select("staff_id, starts_at, duration_minutes").eq("shop_id", input.shopId).is("consumed_at", null).gt("expires_at", nowIso).gte("starts_at", winStart).lte("starts_at", winEnd),
      admin.from("time_off").select("staff_id, starts_at, ends_at").eq("shop_id", input.shopId).lt("starts_at", winEnd).gt("ends_at", winStart),
    ]);
    const busy = [...(appts ?? []), ...(holds ?? [])] as { staff_id: string | null; starts_at: string; duration_minutes: number }[];
    for (const t of times) {
      const s = new Date(t).getTime();
      const e = s + input.service.minutes * 60_000;
      const free = input.allStaff.find((st) =>
        !busy.some((b) => b.staff_id === st.id && new Date(b.starts_at).getTime() < e && new Date(b.starts_at).getTime() + b.duration_minutes * 60_000 > s) &&
        !(off ?? []).some((o) => (o.staff_id === null || o.staff_id === st.id) && new Date(o.starts_at as string).getTime() < e && new Date(o.ends_at as string).getTime() > s));
      if (free) assign.set(t, free);
    }
  }

  const expires = new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString();
  const out: VoiceSlot[] = [];
  for (const t of times) {
    if (!assign.has(t)) continue;
    const st = assign.get(t) ?? null;
    const { data: hold, error } = await admin.from("voice_holds").insert({
      shop_id: input.shopId,
      service_id: input.service.id,
      staff_id: st?.id ?? null,
      starts_at: t,
      duration_minutes: input.service.minutes,
      conversation_id: input.conversationId,
      expires_at: expires,
    }).select("id").single();
    // A unique-index conflict means another caller holds this exact chair and time: skip it.
    if (error || !hold) continue;
    out.push({ slot_id: hold.id as string, start: isoWithOffset(t, input.tz), spoken: spokenTime(t, input.tz), staff_name: st?.full_name ?? null });
  }
  return out;
}

export type ClaimedHold = { id: string; service_id: string; staff_id: string | null; starts_at: string; duration_minutes: number };

/**
 * Consume a hold for a booking. Atomic: only one caller can ever claim it.
 * Then re-checks the calendar, since a booking from the dashboard does not
 * look at holds. Returns null when the time is gone.
 */
export async function claimHold(admin: SupabaseClient, shopId: string, holdId: unknown, ignoreAppointmentId?: string): Promise<ClaimedHold | null> {
  if (!isHoldId(holdId)) return null;
  const { data } = await admin.rpc("voice_claim_hold", { p_hold: holdId, p_shop: shopId });
  const hold = (Array.isArray(data) ? data[0] : data) as ClaimedHold | undefined;
  if (!hold) return null;

  const s = new Date(hold.starts_at).getTime();
  const e = s + hold.duration_minutes * 60_000;
  let q = admin.from("appointments").select("id, starts_at, duration_minutes").eq("shop_id", shopId).neq("status", "cancelled")
    .gte("starts_at", new Date(s - 8 * 3_600_000).toISOString()).lt("starts_at", new Date(e).toISOString());
  q = hold.staff_id ? q.eq("staff_id", hold.staff_id) : q.is("staff_id", null);
  const { data: clash } = await q;
  const taken = (clash ?? []).some((a) => a.id !== ignoreAppointmentId &&
    new Date(a.starts_at as string).getTime() + (a.duration_minutes as number) * 60_000 > s);
  return taken ? null : hold;
}
