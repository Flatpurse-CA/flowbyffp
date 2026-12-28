// Who a call is for: a Flow salon, or a contractor or clinic on the done-for-you
// line. Also the facts each call starts with, since Flo may only use those.

import type { SupabaseClient } from "@supabase/supabase-js";
import { effectivePlan, planAllows, SHOP_PLAN_COLUMNS } from "@/lib/planAccess";
import { localParts, zonedTime } from "@/lib/scheduler";
import { sendEmail } from "@/lib/resend";
import { alertOwner } from "./bookings";
import { VOICE_TZ, e164, firstNameOf, type VoiceShop } from "./core";
import { allPassed, type AgentKind } from "./prompts";
import { INCLUDED_MINUTES, minutesUsed } from "./rules";

export type ClientService = { code: string; name: string; minutes: number; price: string; eventTypeId?: number };
export type ServiceClient = {
  id: string; name: string; trade: "contractor" | "clinic"; agent_name: string; city: string; timezone: string; appointment_type: string;
  hours: Record<string, [string, string]>; services: ClientService[]; service_area: string; price_guidance: string; faq: string;
  transfer_number: string | null; alert_email: string; calendar: "calcom" | "google"; calendar_id: string | null; calendar_secret: string | null;
  live: boolean; included_minutes: number;
};
type ShopFlags = VoiceShop & { voice_demo: boolean; voice_callbacks_enabled: boolean; voice_winback_enabled: boolean; voice_overage_ok: boolean; is_founder: boolean };

export type Business = {
  id: string; kind: AgentKind; name: string; timezone: string; transferNumber: string | null;
  shop: ShopFlags | null; client: ServiceClient | null;
  /** The column that ties rows to this business. */
  owner: { shop_id: string } | { client_id: string };
  /** All ten test calls passed for this agent. */
  ready: boolean;
  /** Incoming calls may be answered. */
  answering: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadBusiness(admin: SupabaseClient, id: unknown): Promise<Business | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const [{ data: shop }, { data: client }, { data: agents }] = await Promise.all([
    admin.from("shops").select(`id, name, owner_id, handle, phone, voice_enabled, timezone, voice_transfer_number, voice_transfer_enabled, voice_demo, voice_callbacks_enabled, voice_winback_enabled, voice_overage_ok, is_founder, ${SHOP_PLAN_COLUMNS}`).eq("id", id).maybeSingle(),
    admin.from("voice_clients").select("*").eq("id", id).maybeSingle(),
    admin.from("voice_agents").select("kind, checks"),
  ]);
  const passed = (kind: AgentKind) => allPassed((agents ?? []).find((a) => a.kind === kind)?.checks as Record<string, unknown> | undefined);
  if (shop) {
    const s = shop as unknown as ShopFlags & Parameters<typeof effectivePlan>[0] & { voice_transfer_number: string | null; voice_transfer_enabled: boolean };
    const on = s.voice_enabled && planAllows(effectivePlan(s), "voice");
    const ready = passed("flow");
    return {
      id: s.id, kind: "flow", name: s.name, timezone: s.timezone ?? VOICE_TZ, shop: s, client: null, owner: { shop_id: s.id },
      transferNumber: s.voice_transfer_enabled ? e164(s.voice_transfer_number) : null, ready, answering: on && (ready || s.voice_demo),
    };
  }
  if (client) {
    const c = client as unknown as ServiceClient;
    // Before going live only the test line rings, so test calls can be answered.
    return { id: c.id, kind: c.trade, name: c.name, timezone: c.timezone, shop: null, client: c, owner: { client_id: c.id }, transferNumber: e164(c.transfer_number), ready: passed(c.trade), answering: true };
  }
  return null;
}

/** Whether this business may call out for this kind of lead. */
export function callsAllowed(b: Business, source: string): boolean {
  if (b.client) return source === "test" || (b.client.live && b.ready);
  if (!b.shop || !b.answering) return false;
  if (source === "test") return b.shop.voice_demo;
  return source === "winback" ? b.ready && b.shop.voice_winback_enabled : b.shop.voice_callbacks_enabled;
}

/** Call minutes in `now`'s calendar month, and whether another call may start. */
export async function monthMinutes(admin: SupabaseClient, b: Business, now = new Date()): Promise<{ used: number; included: number; left: boolean }> {
  const p = localParts(now, VOICE_TZ);
  const nextMonth = p.m === 12 ? zonedTime(VOICE_TZ, p.y + 1, 1, 1, 0) : zonedTime(VOICE_TZ, p.y, p.m + 1, 1, 0);
  const { data } = await admin.from("voice_calls").select("duration_seconds").eq("business_id", b.id).gte("created_at", zonedTime(VOICE_TZ, p.y, p.m, 1, 0).toISOString()).lt("created_at", nextMonth.toISOString()).limit(10000);
  const used = minutesUsed((data ?? []).map((r) => Number(r.duration_seconds ?? 0)));
  const included = b.client ? b.client.included_minutes : b.shop?.is_founder ? INCLUDED_MINUTES.founders : INCLUDED_MINUTES.list;
  // Service clients are invoiced by hand, so their line never stops mid-month.
  return { used, included, left: Boolean(b.client) || used < included || Boolean(b.shop?.voice_overage_ok) };
}

// ─── Facts ────────────────────────────────────────────────────────────────────

/** Short codes the agent can repeat back without mistakes. */
export const serviceCode = (id: string) => `svc_${id.slice(0, 8)}`;
export const staffCode = (id: string) => `stf_${id.slice(0, 8)}`;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const clock = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
};
export function hoursText(days: { weekday: number; from: string; to: string }[]): string {
  return DAYS.map((d, i) => { const h = days.find((x) => x.weekday === i); return `${d} ${h ? `${clock(h.from)} to ${clock(h.to)}` : "closed"}`; }).join(", ");
}

async function shopFacts(admin: SupabaseClient, shopId: string): Promise<Record<string, string>> {
  const [{ data: shop }, { data: hours }, { data: services }, { data: staff }] = await Promise.all([
    admin.from("shops").select("business_type, city, voice_policies, cancel_window_hours, deposit_mode, deposit_value").eq("id", shopId).maybeSingle(),
    admin.from("business_hours").select("weekday, open, start_time, end_time").eq("shop_id", shopId),
    admin.from("services").select("id, name, price, duration_minutes").eq("shop_id", shopId).eq("active", true).order("name").limit(60),
    admin.from("staff").select("id, full_name").eq("shop_id", shopId).eq("active", true).order("full_name").limit(40),
  ]);
  const s = (shop ?? {}) as { business_type?: string; city?: string; voice_policies?: string; cancel_window_hours?: number; deposit_mode?: string; deposit_value?: number };
  const policies = [
    s.cancel_window_hours ? `Free to cancel or change up to ${s.cancel_window_hours} hours before.` : "",
    s.deposit_mode === "fixed" ? `Some bookings need a deposit of $${Number(s.deposit_value)}.` : s.deposit_mode === "percent" ? `Some bookings need a deposit of ${Number(s.deposit_value)} percent.` : "",
    s.voice_policies ?? "",
  ].filter(Boolean).join(" ");
  return {
    business_type: String(s.business_type ?? "salon").toLowerCase(), city: s.city ?? "",
    business_hours: hoursText((hours ?? []).filter((h) => h.open).map((h) => ({ weekday: Number(h.weekday), from: String(h.start_time), to: String(h.end_time) }))),
    service_menu: (services ?? []).map((x) => `${x.name}, $${Number(x.price)}, ${x.duration_minutes} minutes [${serviceCode(x.id as string)}]`).join("; ") || "None listed",
    staff_list: (staff ?? []).map((x) => `${x.full_name} [${staffCode(x.id as string)}]`).join(", ") || "None listed",
    policies: policies || "None listed",
  };
}

function clientFacts(c: ServiceClient): Record<string, string> {
  return {
    agent_name: c.agent_name, city: c.city, appointment_type: c.appointment_type, business_type: c.trade,
    business_hours: hoursText(Object.entries(c.hours).map(([d, [from, to]]) => ({ weekday: Number(d), from, to }))),
    services: c.services.map((s) => `${s.name}${s.price ? `, ${s.price}` : ""}, ${s.minutes} minutes [${s.code}]`).join("; ") || "None listed",
    service_area: c.service_area || "Not listed", price_guidance: c.price_guidance || "Say the team confirms the price", faq: c.faq || "None listed",
  };
}

/** Every variable the prompt and tools use. business_id comes from here, never from the AI. */
export async function callVariables(admin: SupabaseClient, b: Business, input: { direction: "inbound" | "outbound"; phone: string; name: string; interest: string }, now = new Date()): Promise<Record<string, string>> {
  const facts = b.client ? clientFacts(b.client) : await shopFacts(admin, b.id);
  return {
    ...facts,
    business_id: b.id, business_name: b.name, direction: input.direction, timezone: b.timezone,
    today: new Intl.DateTimeFormat("en-US", { timeZone: b.timezone, weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(now),
    customer_name: firstNameOf(input.name), customer_phone: input.phone, service_interest: input.interest || "your booking",
    transfer_number: b.transferNumber ?? "",
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Email whoever runs the business. */
export async function alertBusiness(admin: SupabaseClient, b: Business, subject: string, lines: string[]) {
  if (b.shop) return alertOwner(admin, b.shop, subject, lines);
  try {
    await sendEmail({ to: b.client!.alert_email, subject, html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto">${lines.map((l) => `<p style="color:#333;font-size:14px">${esc(l)}</p>`).join("")}</div>` });
  } catch (e) {
    console.error("[voice] client alert failed", e);
  }
}
