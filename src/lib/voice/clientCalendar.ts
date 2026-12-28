// Contractors and clinics keep their own calendar: Cal.com or Google. This reads
// open times, holds them for the call, and books. Salons use slots.ts instead.

import { createSign } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptAnswers } from "@/lib/intake/crypto";
import { zonedTime } from "@/lib/scheduler";
import type { ClientService, ServiceClient } from "./business";
import { HOLD_MINUTES, addDays, isoWithOffset, localHour, todayLocal } from "./core";
import { spreadTimes } from "./rules";

const LEAD_MS = 60 * 60_000; // nothing sooner than an hour from now
const STEP_MIN = 30;
type Busy = { start: number; end: number };

async function call(url: string, init: RequestInit): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(6000), cache: "no-store" });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

// ─── Cal.com ──────────────────────────────────────────────────────────────────

const calKey = (c: ServiceClient) => {
  if (!c.calendar_secret) throw new Error("Cal.com key missing");
  return decryptAnswers<{ key: string }>(c.calendar_secret).key;
};

async function calSlots(c: ServiceClient, s: ClientService, from: string, to: string): Promise<string[]> {
  const q = new URLSearchParams({ eventTypeId: String(s.eventTypeId), start: from, end: to, timeZone: c.timezone });
  const { status, json } = await call(`https://api.cal.com/v2/slots?${q}`, { headers: { Authorization: `Bearer ${calKey(c)}`, "cal-api-version": "2024-09-04" } });
  if (status !== 200) throw new Error(`Cal.com slots ${status}`);
  return Object.values((json.data ?? {}) as Record<string, { start: string }[]>).flat().map((x) => new Date(x.start).toISOString()).sort();
}

// ─── Google Calendar ──────────────────────────────────────────────────────────
// The client shares their calendar with our service account's email address.

let token: { value: string; until: number } | null = null;
async function googleToken(): Promise<string> {
  if (token && token.until > Date.now() + 60_000) return token.value;
  const sa = JSON.parse(process.env.GOOGLE_CALENDAR_SERVICE_ACCOUNT ?? "{}") as { client_email?: string; private_key?: string };
  if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_CALENDAR_SERVICE_ACCOUNT is not set");
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const iat = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/calendar", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 })}`;
  const assertion = `${body}.${createSign("RSA-SHA256").update(body).sign(sa.private_key, "base64url")}`;
  const { status, json } = await call("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  if (status !== 200 || typeof json.access_token !== "string") throw new Error(`Google sign-in ${status}`);
  token = { value: json.access_token, until: Date.now() + Number(json.expires_in ?? 3600) * 1000 };
  return token.value;
}

async function googleBusy(c: ServiceClient, from: Date, to: Date): Promise<Busy[]> {
  const { status, json } = await call("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST", headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: [{ id: c.calendar_id }] }),
  });
  const cal = (json.calendars as Record<string, { busy?: { start: string; end: string }[]; errors?: unknown[] }> | undefined)?.[c.calendar_id ?? ""];
  if (status !== 200 || !cal || cal.errors?.length) throw new Error(`Google calendar ${status}`);
  return (cal.busy ?? []).map((b) => ({ start: +new Date(b.start), end: +new Date(b.end) }));
}

/** Start times inside opening hours that don't touch anything busy. */
export function openStarts(hours: ServiceClient["hours"], tz: string, minutes: number, from: string, to: string, busy: Busy[], now = Date.now()): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const [y, m, day] = d.split("-").map(Number);
    const open = hours[String(new Date(Date.UTC(y, m - 1, day)).getUTCDay())];
    if (!open) continue;
    const [a, b] = open.map((t) => { const [h, mi] = t.split(":").map(Number); return +zonedTime(tz, y, m, day, h, mi); });
    for (let s = a; s + minutes * 60_000 <= b; s += STEP_MIN * 60_000) {
      const e = s + minutes * 60_000;
      if (s >= now + LEAD_MS && !busy.some((x) => x.start < e && x.end > s)) out.push(new Date(s).toISOString());
    }
  }
  return out;
}

// ─── Used by the endpoints ────────────────────────────────────────────────────

export const pickService = (c: ServiceClient, id: string): ClientService | null =>
  c.services.find((s) => s.code === id) ?? c.services.find((s) => s.name.toLowerCase() === id.toLowerCase()) ?? (c.services.length === 1 ? c.services[0] : null);

const partOfDay = (iso: string, part: string, tz: string) => {
  const h = localHour(iso, tz);
  return part === "morning" ? h < 12 : part === "afternoon" ? h >= 12 && h < 17 : part === "evening" ? h >= 17 : true;
};

export type V1Slot = { slot_id: string; start: string; staff_name: string | null };

export async function clientSlots(admin: SupabaseClient, c: ServiceClient, s: ClientService, input: { from: string | null; to: string | null; part: string; conversationId: string; limit: number }): Promise<V1Slot[]> {
  const today = todayLocal(c.timezone);
  const from = input.from && input.from > today ? input.from : today;
  const to = input.to && input.to >= from && input.to <= addDays(from, 13) ? input.to : addDays(from, 6);
  const nowIso = new Date().toISOString();
  await admin.from("voice_client_holds").delete().eq("client_id", c.id).is("consumed_at", null).or(`expires_at.lte.${nowIso},conversation_id.eq."${input.conversationId.replace(/["\\]/g, "")}"`);
  const [y, m, d] = to.split("-").map(Number);
  const dayAfter = zonedTime(c.timezone, y, m, d + 1, 0);
  const [times, { data: held }] = await Promise.all([
    c.calendar === "calcom" ? calSlots(c, s, from, to) : googleBusy(c, new Date(), dayAfter).then((busy) => openStarts(c.hours, c.timezone, s.minutes, from, to, busy)),
    admin.from("voice_client_holds").select("starts_at, duration_minutes").eq("client_id", c.id).is("consumed_at", null),
  ]);
  const taken = (held ?? []).map((h) => ({ start: +new Date(h.starts_at as string), end: +new Date(h.starts_at as string) + Number(h.duration_minutes) * 60_000 }));
  const free = times.filter((t) => +new Date(t) > Date.now() + 15 * 60_000 && partOfDay(t, input.part, c.timezone) && !taken.some((h) => h.start < +new Date(t) + s.minutes * 60_000 && h.end > +new Date(t)));
  const holds = await Promise.all(spreadTimes(free, input.limit).map((t) => admin.from("voice_client_holds").insert({
    client_id: c.id, service_code: s.code, starts_at: t, duration_minutes: s.minutes, conversation_id: input.conversationId, expires_at: new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString(),
  }).select("id, starts_at").single()));
  return holds.filter((h) => h.data).map((h) => ({ slot_id: h.data!.id as string, start: isoWithOffset(h.data!.starts_at as string, c.timezone), staff_name: null }));
}

/** Books in the client's own calendar. "taken" when the time went while they were talking. */
export async function bookInCalendar(c: ServiceClient, s: ClientService, hold: { id: string; starts_at: string }, who: { name: string; phone: string; address: string; notes: string }): Promise<{ ref: string } | "taken"> {
  const start = new Date(hold.starts_at);
  if (c.calendar === "calcom") {
    const { status, json } = await call("https://api.cal.com/v2/bookings", {
      method: "POST", headers: { Authorization: `Bearer ${calKey(c)}`, "Content-Type": "application/json", "cal-api-version": "2026-02-25" },
      body: JSON.stringify({
        start: start.toISOString(), eventTypeId: s.eventTypeId, attendee: { name: who.name, phoneNumber: who.phone, timeZone: c.timezone, language: "en" },
        metadata: { slot: hold.id, address: who.address.slice(0, 400), notes: who.notes.slice(0, 400) },
      }),
    });
    const ref = (json.data as { uid?: string } | undefined)?.uid;
    if (status < 300 && ref) return { ref };
    if (/no longer available|not available|already (has )?book|conflict/i.test(JSON.stringify(json.error ?? json))) return "taken";
    throw new Error(`Cal.com booking ${status}`);
  }
  const end = new Date(+start + s.minutes * 60_000);
  // The event id is the slot, so sending the same booking twice can't add a second event.
  const eventId = hold.id.replaceAll("-", "");
  const busy = await googleBusy(c, start, end);
  if (busy.some((b) => b.start < +end && b.end > +start)) return "taken";
  const { status } = await call(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(c.calendar_id ?? "")}/events`, {
    method: "POST", headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      id: eventId, summary: `${s.name}: ${who.name}`, location: who.address || undefined,
      description: [`Phone: ${who.phone}`, who.notes, "Booked by phone with the AI assistant."].filter(Boolean).join("\n"),
      start: { dateTime: start.toISOString(), timeZone: c.timezone }, end: { dateTime: end.toISOString(), timeZone: c.timezone },
    }),
  });
  if (status < 300 || status === 409) return { ref: eventId };
  throw new Error(`Google booking ${status}`);
}

/** Lines typed on the facts sheet: "Name | minutes | price | Cal.com event type id". */
export function parseServices(text: string): { services: ClientService[]; error?: string } {
  const services: ClientService[] = [];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [name, minutes, price = "", ev = ""] = line.split("|").map((x) => x.trim());
    const min = Number(minutes);
    if (!name || !Number.isInteger(min) || min < 5 || min > 600) return { services: [], error: `Check this service line: "${line}". Use Name | minutes | price.` };
    services.push({ code: `svc_${services.length + 1}`, name, minutes: min, price, ...(Number(ev) ? { eventTypeId: Number(ev) } : {}) });
  }
  return services.length ? { services } : { services, error: "Add at least one service." };
}

/** "Mon-Fri 9:00-17:00" lines to weekday hours. */
export function parseHours(text: string): { hours: ServiceClient["hours"]; error?: string } {
  const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const hours: ServiceClient["hours"] = {};
  for (const line of text.split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean)) {
    const m = /^([a-z]{3})[a-z]*(?:\s*-\s*([a-z]{3})[a-z]*)?\s+(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(line);
    const a = m ? names.indexOf(m[1]) : -1, b = m?.[2] ? names.indexOf(m[2]) : a;
    const from = m ? `${m[3].padStart(2, "0")}:${m[4]}` : "", to = m ? `${m[5].padStart(2, "0")}:${m[6]}` : "";
    if (!m || a < 0 || b < 0 || from >= to || to > "23:59") return { hours: {}, error: `Check this hours line: "${line}". Use Mon-Fri 9:00-17:00.` };
    for (let d = a; ; d = (d + 1) % 7) { hours[String(d)] = [from, to]; if (d === b) break; }
  }
  return Object.keys(hours).length ? { hours } : { hours, error: "Add the opening hours." };
}
