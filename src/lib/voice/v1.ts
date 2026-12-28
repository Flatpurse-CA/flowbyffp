// The three endpoints in the build pack: /voice/v1/availability, /appointments
// and /opt-outs. Same contract for salons, contractors and clinics; only the
// calendar behind them changes.

import { after, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendSms } from "@/lib/twilio";
import { alreadyBooked, bookHeldSlot } from "./book";
import { alertBusiness, loadBusiness, serviceCode, staffCode, type Business } from "./business";
import { bookInCalendar, clientSlots, pickService, type V1Slot } from "./clientCalendar";
import { VOICE_TZ, e164, fuzzyPick, platformSecret, spokenTime, str } from "./core";
import { findAndHoldSlots, isHoldId, type StaffRow } from "./slots";

export type V1Ctx = { admin: SupabaseClient; b: Business; conversationId: string; body: Record<string, unknown> };

const json = (data: Record<string, unknown>, status = 200) => NextResponse.json(data, { status });
export const v1Error = (status: number, error: string, message: string, extra: Record<string, unknown> = {}) => json({ status: "error", error, message, ...extra }, status);

/** Secret header, then the business, then the switch. `always` skips the switch: an opt-out must never be refused. */
export async function v1Route(req: Request, fn: (ctx: V1Ctx) => Promise<NextResponse>, always = false): Promise<NextResponse> {
  if (!platformSecret(req)) return v1Error(401, "unauthorized", "This line isn't connected right now.");
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return v1Error(400, "bad_request", "That request couldn't be read.");
  }
  try {
    const admin = createAdminClient();
    const conversationId = str(body.conversation_id, 120) || str(req.headers.get("x-conversation-id"), 120);
    const [b, { data: call }] = await Promise.all([
      loadBusiness(admin, body.business_id),
      conversationId ? admin.from("voice_calls").select("business_id").eq("conversation_id", conversationId).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    // A call belongs to one business from its first second. It can't act for another.
    if (!b || (call?.business_id && call.business_id !== b.id)) return v1Error(401, "unauthorized", "This line isn't connected right now.");
    if (!always && !b.answering) return v1Error(403, "not_enabled", "Phone booking isn't turned on for this business.");
    return await fn({ admin, b, conversationId, body });
  } catch (e) {
    console.error("[voice v1]", new URL(req.url).pathname, e);
    return v1Error(500, "server_error", "Something went wrong on our side.");
  }
}

/** The number on the line, for when the agent leaves it out. */
export async function callPhone(admin: SupabaseClient, conversationId: string): Promise<string | null> {
  if (!conversationId) return null;
  const { data } = await admin.from("voice_calls").select("caller_phone").eq("conversation_id", conversationId).maybeSingle();
  return e164(data?.caller_phone);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown) => (DATE.test(str(v, 10)) ? str(v, 10) : null);
const PARTS = ["morning", "afternoon", "evening"];

export type Offer = { slots: V1Slot[] } | { error: "service_not_found" | "staff_not_found"; options: string[] };

/** Exactly two open times (or fewer when that's all there is), each held for this call. */
export async function offerSlots(ctx: V1Ctx, input: { serviceId: string; staffId: string; from: unknown; to: unknown; part: unknown }): Promise<Offer> {
  const { admin, b, conversationId } = ctx;
  const part = PARTS.includes(str(input.part, 12).toLowerCase()) ? str(input.part, 12).toLowerCase() : "";

  if (b.client) {
    const service = pickService(b.client, input.serviceId);
    if (!service) return { error: "service_not_found", options: b.client.services.map((s) => `${s.name} [${s.code}]`) };
    return { slots: await clientSlots(admin, b.client, service, { from: day(input.from), to: day(input.to), part, conversationId, limit: 2 }) };
  }

  const [{ data: services }, { data: staffRows }] = await Promise.all([
    admin.from("services").select("id, name, duration_minutes").eq("shop_id", b.id).eq("active", true).order("name"),
    admin.from("staff").select("id, full_name").eq("shop_id", b.id).eq("active", true).order("full_name"),
  ]);
  const menu = services ?? [];
  const service = menu.find((s) => serviceCode(s.id as string) === input.serviceId || s.id === input.serviceId) ?? fuzzyPick(input.serviceId, menu, (s) => s.name as string);
  if (!service) return { error: "service_not_found", options: menu.map((s) => `${s.name} [${serviceCode(s.id as string)}]`).slice(0, 20) };

  const team = (staffRows ?? []) as StaffRow[];
  let staff: StaffRow | null = null;
  if (input.staffId && !/^(any|anyone|whoever|no preference|none)$/i.test(input.staffId)) {
    staff = team.find((s) => staffCode(s.id) === input.staffId || s.id === input.staffId) ?? fuzzyPick(input.staffId, team, (s) => s.full_name);
    if (!staff) return { error: "staff_not_found", options: team.map((s) => `${s.full_name} [${staffCode(s.id)}]`).slice(0, 20) };
  }
  const slots = await findAndHoldSlots(admin, {
    shopId: b.id, service: { id: service.id as string, minutes: service.duration_minutes as number }, staff, allStaff: team,
    dateFrom: day(input.from), dateTo: day(input.to), timeOfDay: part || null, conversationId: conversationId || null, tz: b.shop!.timezone ?? VOICE_TZ, pick: 2,
  });
  return { slots: slots.map(({ slot_id, start, staff_name }) => ({ slot_id, start, staff_name })) };
}

/** The time went while they were talking: say so, with two new ones from that day on. */
async function slotTaken(ctx: V1Ctx, serviceId: string, from: string | null): Promise<NextResponse> {
  const offer = await offerSlots(ctx, { serviceId, staffId: "any", from, to: null, part: "" });
  return json({ status: "slot_taken", slots: "slots" in offer ? offer.slots : [] });
}
const booked = (id: string) => json({ status: "booked", appointment_id: id });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function bookSlot(ctx: V1Ctx): Promise<NextResponse> {
  const { admin, b, conversationId, body } = ctx;
  if (!conversationId) return v1Error(400, "conversation_required", "That booking couldn't be saved.");
  const name = [str(body.first_name, 60), str(body.last_name, 60)].filter(Boolean).join(" ");
  if (!name) return v1Error(400, "name_required", "What name should the booking be under?");
  const phone = e164(body.phone) ?? (await callPhone(admin, conversationId));
  if (!phone) return v1Error(400, "phone_required", "What's the best mobile number?");
  const slotId = body.slot_id;
  const serviceId = str(body.service_id, 80);
  const address = str(body.address, 200);
  const notes = str(body.notes, 500);
  return b.client ? bookClient(ctx, { slotId, serviceId, name, phone, address, notes }) : bookShop(ctx, { slotId, serviceId, name, phone, notes: [address && `Address: ${address}`, notes].filter(Boolean).join("\n") });
}

async function bookShop(ctx: V1Ctx, w: { slotId: unknown; serviceId: string; name: string; phone: string; notes: string }): Promise<NextResponse> {
  const { admin, b, conversationId } = ctx;
  const before = await alreadyBooked(admin, conversationId, w.slotId);
  if (before) return booked(before);
  const { data: hold } = isHoldId(w.slotId) ? await admin.from("voice_holds").select("starts_at, service_id").eq("id", w.slotId).eq("shop_id", b.id).maybeSingle() : { data: null };
  const r = await bookHeldSlot(admin, b.shop!, { slotId: w.slotId, phone: w.phone, clientName: w.name, notes: w.notes, conversationId });
  if (!("error" in r)) return booked(r.id);
  if (r.error === "not_accepting") return v1Error(403, "not_accepting", "This business isn't taking new bookings right now.");
  if (r.error === "failed") return v1Error(500, "booking_failed", "I couldn't save that booking.");
  // The same request may still be saving on another server: give it a moment before calling the time gone.
  await wait(600);
  const now = await alreadyBooked(admin, conversationId, w.slotId);
  if (now) return booked(now);
  return slotTaken(ctx, (hold?.service_id as string | undefined) ?? w.serviceId, hold ? localDay(hold.starts_at as string, b.timezone) : null);
}

const localDay = (iso: string, tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(iso));

async function bookClient(ctx: V1Ctx, w: { slotId: unknown; serviceId: string; name: string; phone: string; address: string; notes: string }): Promise<NextResponse> {
  const { admin, b, conversationId } = ctx;
  const c = b.client!;
  const mine = async () => {
    const { data } = await admin.from("voice_client_holds").select("booking_ref, starts_at, service_code, consumed_at").eq("id", w.slotId as string).eq("client_id", c.id).eq("conversation_id", conversationId).maybeSingle();
    return data;
  };
  if (!isHoldId(w.slotId)) return slotTaken(ctx, w.serviceId, null);
  let row = await mine();
  if (row?.booking_ref) return booked(row.booking_ref as string);

  const now = new Date().toISOString();
  const { data: hold } = await admin.from("voice_client_holds").update({ consumed_at: now })
    .eq("id", w.slotId).eq("client_id", c.id).eq("conversation_id", conversationId).is("consumed_at", null).gt("expires_at", now).select("id, starts_at, service_code").maybeSingle();
  if (!hold) {
    row = await mine(); // the same request may have claimed it a moment ago
    if (row?.booking_ref) return booked(row.booking_ref as string);
    if (row?.consumed_at) {
      // A first try is still running, or ended without a clear answer. Never book on top of it.
      await wait(600);
      row = await mine();
      return row?.booking_ref ? booked(row.booking_ref as string) : v1Error(500, "booking_unclear", "I couldn't confirm that booking.");
    }
    return slotTaken(ctx, (row?.service_code as string | undefined) ?? w.serviceId, row ? localDay(row.starts_at as string, c.timezone) : null);
  }

  const service = pickService(c, hold.service_code as string)!;
  let result: Awaited<ReturnType<typeof bookInCalendar>>;
  try {
    result = await bookInCalendar(c, service, { id: hold.id as string, starts_at: hold.starts_at as string }, w);
  } catch (e) {
    // A timeout may have booked it anyway, so the hold stays used. A clear refusal frees it for another try.
    if (!(e instanceof Error && e.name === "TimeoutError")) await admin.from("voice_client_holds").update({ consumed_at: null }).eq("id", hold.id);
    throw e;
  }
  if (result === "taken") {
    await admin.from("voice_client_holds").delete().eq("id", hold.id);
    return slotTaken(ctx, service.code, localDay(hold.starts_at as string, c.timezone));
  }
  const { error } = await admin.from("voice_client_holds").update({ booking_ref: result.ref }).eq("id", hold.id);
  if (error) console.error("[voice v1] booking ref not saved", error);

  const when = spokenTime(hold.starts_at as string, c.timezone);
  after(async () => {
    const [sms] = await Promise.all([
      sendSms(w.phone, `${c.name}: you're booked for ${service.name} on ${when}.${c.transfer_number ? ` Need to change it? Call ${c.transfer_number}.` : ""}`),
      alertBusiness(admin, b, `New booking: ${service.name}, ${when}`, [`${w.name} (${w.phone}) booked ${service.name} for ${when}.`, ...(w.address ? [`Address: ${w.address}`] : []), ...(w.notes ? [w.notes] : [])]),
    ]);
    if (sms.error) console.error("[voice v1] confirmation text failed", sms.error);
  });
  return booked(result.ref);
}
