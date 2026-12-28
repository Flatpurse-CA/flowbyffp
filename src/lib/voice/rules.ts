// Rules checked before any call is dialled. No database or network here, so
// every one of them is covered by tests/voiceRules.test.ts.

import { localParts, zonedTime } from "@/lib/scheduler";

/** CRTC calling hours, in the called person's local time. Minutes after midnight. */
const HOURS = { weekday: [9 * 60, 21 * 60 + 30], weekend: [10 * 60, 18 * 60] } as const;

/** `at` if calls are allowed then, otherwise the start of the next window. */
export function nextCallTime(at: Date, tz: string): Date {
  const p = localParts(at, tz);
  const now = p.h * 60 + p.mi;
  for (let i = 0; i < 2; i++) {
    const day = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
    const wd = day.getUTCDay();
    const [open, close] = wd === 0 || wd === 6 ? HOURS.weekend : HOURS.weekday;
    if (i === 0 && now >= open && now < close) return at;
    if (i === 0 && now >= open) continue; // already closed today
    return zonedTime(tz, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(open / 60), open % 60);
  }
  throw new Error("unreachable");
}
export const isCallTime = (at: Date, tz: string) => nextCallTime(at, tz).getTime() === at.getTime();

const AREA_CODES: Record<string, string> = {
  "America/Vancouver": "604 250 778 236 672 257",
  "America/Edmonton": "403 587 780 825 368 867",
  "America/Regina": "306 639 474",
  "America/Winnipeg": "204 431 584",
  "America/Toronto": "416 647 437 942 905 289 365 742 519 226 548 382 705 249 683 613 343 753 807 514 438 263 450 579 354 418 581 367 819 873 468",
  "America/Halifax": "902 782 851 506 428",
  "America/St_Johns": "709 879",
};
const TZ_BY_CODE = new Map(Object.entries(AREA_CODES).flatMap(([tz, codes]) => codes.split(" ").map((c) => [c, tz] as const)));

/** Time zone for a Canadian number, or null for any other number. */
export const zoneForNumber = (e164: string) => (/^\+1\d{10}$/.test(e164) ? TZ_BY_CODE.get(e164.slice(2, 5)) ?? null : null);

/** The person's own clock: what their browser said on the form, else their area code. */
export function leadZone(phone: string, fromForm: string | null | undefined): string | null {
  const byNumber = zoneForNumber(phone);
  if (!byNumber) return null;
  if (fromForm && /^(America|Canada)\/[A-Za-z_/]+$/.test(fromForm)) {
    try { new Intl.DateTimeFormat("en-CA", { timeZone: fromForm }); return fromForm; } catch { /* unknown zone */ }
  }
  return byNumber;
}

export type DialCheck = { ok: true } | { ok: false; block: string } | { ok: false; waitUntil: Date };

/** Every rule, in order. A call goes out only on `ok: true`. */
export function mayDial(input: {
  phone: string; timezone: string | null; consentName: string | null; businessLive: boolean; hasLine: boolean; optedOut: boolean; minutesLeft: boolean; now: Date;
}): DialCheck {
  if (input.optedOut) return { ok: false, block: "Asked not to be called" };
  if (!input.consentName) return { ok: false, block: "No consent for AI calls" };
  const tz = leadZone(input.phone, input.timezone);
  if (!tz) return { ok: false, block: "Not a Canadian number" };
  if (!input.businessLive) return { ok: false, block: "Phone line isn't live yet" };
  if (!input.hasLine) return { ok: false, block: "No phone line assigned" };
  if (!input.minutesLeft) return { ok: false, block: "Out of call minutes this month" };
  const next = nextCallTime(input.now, tz);
  return next.getTime() === input.now.getTime() ? { ok: true } : { ok: false, waitUntil: next };
}

const HOUR = 3_600_000;
/** No answer or voicemail: again after 2 hours, then once the next day, then stop. */
export const retryAt = (attempts: number, now: Date): Date | null =>
  attempts <= 1 ? new Date(now.getTime() + 2 * HOUR) : attempts === 2 ? new Date(now.getTime() + 24 * HOUR) : null;

export type Outcome = "booked" | "no_answer" | "call_later" | "not_a_fit" | "opted_out" | "needs_person" | "other";
export type LeadPatch = { status: "waiting" | "booked" | "closed" | "opted_out" | "person"; reason: string | null; next_call_at: string | null; attempts?: number };

/** What happens to a lead after a call. */
export function afterCall(outcome: Outcome, input: { attempts: number; now: Date; timezone: string; callbackAt?: string | null; notFitReason?: string | null }): LeadPatch {
  const at = (d: Date) => nextCallTime(d, input.timezone).toISOString();
  switch (outcome) {
    case "booked": return { status: "booked", reason: null, next_call_at: null };
    case "opted_out": return { status: "opted_out", reason: "Asked not to be called", next_call_at: null };
    case "not_a_fit": return { status: "closed", reason: input.notFitReason?.slice(0, 300) || "Not a fit", next_call_at: null };
    case "no_answer": {
      const next = retryAt(input.attempts, input.now);
      return next ? { status: "waiting", reason: "No answer, trying again", next_call_at: at(next) } : { status: "closed", reason: "No answer after 3 calls", next_call_at: null };
    }
    case "call_later": {
      const t = input.callbackAt ? new Date(input.callbackAt) : null;
      const ok = t && !Number.isNaN(t.getTime()) && t > input.now && t.getTime() < input.now.getTime() + 60 * 24 * HOUR;
      return ok ? { status: "waiting", reason: "Asked for a call then", next_call_at: at(t), attempts: 0 } : { status: "person", reason: "Wants a call later, time unclear", next_call_at: null };
    }
    case "needs_person": return { status: "person", reason: "Needs a person", next_call_at: null };
    default: return { status: "person", reason: "Call ended without a result", next_call_at: null };
  }
}

// ─── Minutes ──────────────────────────────────────────────────────────────────

export const INCLUDED_MINUTES = { list: 150, founders: 100 };
export const OVERAGE_CENTS = 35;
export const minutesUsed = (seconds: number[]) => Math.ceil(seconds.reduce((n, s) => n + s, 0) / 60);
export const overage = (used: number, included: number) => ({ minutes: Math.max(0, used - included), cents: Math.max(0, used - included) * OVERAGE_CENTS });

/** What a call led to. Flow's own records win over what the transcript analysis says. */
export function decideOutcome(input: { said?: string | null; booked: boolean; optedOut: boolean; notConnected: boolean; toolErrors: number }): Outcome {
  if (input.optedOut || input.said === "opted_out") return "opted_out";
  if (input.booked) return "booked";
  if (input.notConnected || input.said === "no_answer" || input.said === "voicemail") return "no_answer";
  // Told "booked" with nothing in the calendar, or the tools kept failing: a person must check.
  if (input.said === "booked" || input.toolErrors >= 2) return "needs_person";
  if (input.said === "call_later" || input.said === "not_a_fit" || input.said === "needs_person") return input.said;
  return "other";
}

/** Up to `n` times at least two hours apart, so the two offered are a real choice. Tops up with closer ones. */
export function spreadTimes(times: string[], n: number): string[] {
  const picked: string[] = [];
  for (const t of times) if (picked.length < n && picked.every((p) => Math.abs(+new Date(p) - +new Date(t)) >= 2 * HOUR)) picked.push(t);
  for (const t of times) if (picked.length < n && !picked.includes(t)) picked.push(t);
  return picked.sort((a, b) => +new Date(a) - +new Date(b));
}

/** A time the analysis wrote down. Without an offset it means the person's own clock. */
export function saidTime(text: string | null | undefined, tz: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text?.trim() ?? "");
  if (!m) return null;
  const d = m[6] ? new Date(text!.trim().replace(" ", "T")) : zonedTime(tz, +m[1], +m[2], +m[3], +m[4], +m[5]);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
