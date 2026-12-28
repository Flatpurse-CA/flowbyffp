// Flow Voice (FL-102/103): shared pieces for the /api/voice endpoints the
// ElevenLabs agent ("Flo") calls. Every response is short, flat JSON: the LLM
// reads every field, and `message` may be said out loud, so it is always one
// plain sentence with no internal detail.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { effectivePlan, planAllows } from "@/lib/planAccess";
import { SHOP_TZ } from "@/lib/dashboard/shopTime";
import { toE164 } from "@/lib/phone";

/**
 * Bookings are created and shown in this wall-clock zone everywhere else in
 * Flow (booking page, dashboard), so voice uses the same one: a slot Flo reads
 * out must match what the salon sees on its calendar.
 */
export const VOICE_TZ = SHOP_TZ;
export const HOLD_MINUTES = 5;
export const VOICE_SOURCE = "flow_voice";

export type VoiceShop = {
  id: string;
  name: string;
  owner_id: string;
  handle: string | null;
  phone: string | null;
  voice_enabled: boolean;
  timezone: string | null;
};

export type VoiceCtx = { admin: SupabaseClient; shop: VoiceShop; conversationId: string | null; body: Record<string, unknown> };

export function ok(data: Record<string, unknown>) {
  return NextResponse.json({ ok: true, ...data });
}

export function fail(status: number, error: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ ok: false, error, message, ...extra }, { status });
}

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

/** A new per-business key. Only the hash is stored; the owner sees the key once. */
export function newVoiceKey() {
  const key = `fv_${randomBytes(24).toString("hex")}`;
  return { key, hash: hashKey(key), hint: key.slice(-4) };
}

const sameSecret = (a: string, b: string) => {
  const [x, y] = [createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest()];
  return timingSafeEqual(x, y);
};

/**
 * The secret ElevenLabs sends with every request from our own agents. It is kept
 * in ElevenLabs' secret store, never in a prompt. No secret set = nothing matches.
 */
export function platformSecret(req: Request): boolean {
  const secret = process.env.VOICE_TOOL_SECRET;
  const given = req.headers.get("x-voice-secret");
  return Boolean(secret && secret.length >= 24 && given && sameSecret(given, secret));
}

/**
 * Bearer key (or our agents' secret) -> business, then the tier gate. Returns the context, or the
 * error response to send back as-is.
 */
export async function voiceAuth(req: Request): Promise<VoiceCtx | NextResponse> {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
    if (!body || typeof body !== "object") throw new Error();
  } catch {
    return fail(400, "bad_request", "That request couldn't be read.");
  }

  const ours = platformSecret(req);
  const auth = req.headers.get("authorization") ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!ours && !key.startsWith("fv_")) return fail(401, "unauthorized", "This line isn't connected right now.");

  const admin = createAdminClient();
  const query = admin
    .from("shops")
    .select("id, name, owner_id, handle, phone, voice_enabled, timezone, voice_api_key_hash, plan, trial_started_at, subscription_status, trial_override, trial_paused_at");
  const { data: shop } = await (ours ? query.eq("id", String(body.business_id ?? "")) : query.eq("voice_api_key_hash", hashKey(key))).maybeSingle();

  const stored = Buffer.from(String(shop?.voice_api_key_hash ?? ""), "hex");
  const given = Buffer.from(hashKey(key), "hex");
  if (!shop || (!ours && (stored.length !== given.length || !timingSafeEqual(stored, given)))) {
    return fail(401, "unauthorized", "This line isn't connected right now.");
  }
  if (String(body.business_id ?? "") !== shop.id) return fail(401, "unauthorized", "This line isn't connected right now.");

  const plan = effectivePlan(shop as Parameters<typeof effectivePlan>[0]);
  if (!shop.voice_enabled || !planAllows(plan, "voice")) {
    return fail(403, "voice_not_enabled", "Phone booking isn't turned on for this business.");
  }

  return {
    admin,
    shop: shop as unknown as VoiceShop,
    conversationId: req.headers.get("x-conversation-id")?.slice(0, 120) || null,
    body,
  };
}

// ─── Strings ──────────────────────────────────────────────────────────────────

export function str(v: unknown, max = 200): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** "Tuesday, December 8 at 2:30 PM" */
export function spokenTime(iso: string | Date, tz = VOICE_TZ): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(d);
  return `${day} at ${time}`;
}

/** ISO 8601 with the zone's offset, e.g. 2026-12-08T14:30:00-07:00 */
export function isoWithOffset(iso: string | Date, tz = VOICE_TZ): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offsetMin = Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** Local hour (0-23) of an instant in the voice zone. */
export function localHour(iso: string, tz = VOICE_TZ): number {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)));
}

/** "YYYY-MM-DD" for today in the voice zone. */
export function todayLocal(tz = VOICE_TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ─── Fuzzy matching ───────────────────────────────────────────────────────────

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/**
 * Best match for what the caller said ("skin fade", "marcus") among the real
 * names, or null when nothing is close enough to trust.
 */
export function fuzzyPick<T>(query: string, items: T[], nameOf: (t: T) => string): T | null {
  const q = norm(query);
  if (!q) return null;
  let best: { item: T; score: number } | null = null;
  for (const item of items) {
    const n = norm(nameOf(item));
    if (!n) continue;
    let score: number;
    if (n === q) score = 100;
    else if (n.startsWith(q) || q.startsWith(n)) score = 85;
    else if (n.includes(q) || q.includes(n)) score = 75;
    else {
      const qt = q.split(" ");
      const nt = n.split(" ");
      const shared = qt.filter((t) => nt.some((u) => u === t || (t.length > 3 && editDistance(t, u) <= 1))).length;
      const tokenScore = (shared / Math.max(qt.length, 1)) * 70;
      const dist = editDistance(q, n);
      const editScore = dist <= Math.max(1, Math.floor(Math.max(q.length, n.length) / 5)) ? 65 : 0;
      score = Math.max(tokenScore, editScore);
    }
    if (!best || score > best.score) best = { item, score };
  }
  return best && best.score >= 50 ? best.item : null;
}

// ─── Clients ──────────────────────────────────────────────────────────────────

/**
 * Voice client ids are derived from the caller's phone number, so lookups stay
 * stateless and nothing about a client but their first name enters the call.
 */
export const clientIdFor = (e164: string) => `cli_${e164.replace(/\D/g, "")}`;
export function phoneFromClientId(id: unknown): string | null {
  const m = typeof id === "string" ? /^cli_(\d{8,15})$/.exec(id.trim()) : null;
  return m ? `+${m[1]}` : null;
}
export const e164 = (raw: unknown) => toE164(typeof raw === "string" ? raw : null);

/** Phone formats a stored client_phone might be in, for matching older rows. */
export function phoneVariants(p: string): string[] {
  const digits = p.replace(/\D/g, "");
  const local = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  const set = new Set([p, digits, local, `1${local}`, `+1${local}`]);
  if (local.length === 10) set.add(`(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`).add(`${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`);
  return [...set];
}

/** The most recent name this shop has for a phone number, or null. */
export async function knownClientName(admin: SupabaseClient, shopId: string, phone: string): Promise<string | null> {
  const { data } = await admin
    .from("appointments")
    .select("client_name")
    .eq("shop_id", shopId)
    .in("client_phone", phoneVariants(phone))
    .order("starts_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data?.client_name) return String(data.client_name);
  const { data: c } = await admin.from("clients").select("full_name").eq("shop_id", shopId).in("phone", phoneVariants(phone)).limit(1).maybeSingle();
  return c?.full_name ? String(c.full_name) : null;
}

export const firstNameOf = (full: string) => full.trim().split(/\s+/)[0] ?? "";

/** Auth + tier gate + a safe catch-all, so no stack trace ever reaches the call. */
export async function voiceRoute(req: Request, fn: (ctx: VoiceCtx) => Promise<NextResponse>): Promise<NextResponse> {
  const ctx = await voiceAuth(req);
  if (ctx instanceof NextResponse) return ctx;
  try {
    return await fn(ctx);
  } catch (e) {
    console.error("[voice]", req.url, e);
    return fail(500, "server_error", "Something went wrong on our side.");
  }
}

export const ACTIVE_STATUSES = ["pending", "confirmed", "deposit"];
