import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_AGE_S = 30 * 60;

/**
 * ElevenLabs webhook signature: header `ElevenLabs-Signature: t=<unix>,v0=<hex>`
 * where v0 = HMAC-SHA256(secret, `${t}.${rawBody}`). Unsigned, stale or
 * mismatched requests are rejected. No secret configured = reject everything.
 */
export function verifyElevenLabs(rawBody: string, header: string | null, secret = process.env.ELEVENLABS_WEBHOOK_SECRET): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  const v0 = parts.v0;
  if (!t || !v0 || Math.abs(Date.now() / 1000 - t) > MAX_AGE_S) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(v0, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
