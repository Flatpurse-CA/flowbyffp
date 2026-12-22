// Shop-timezone conversion utility, used anywhere slot times are computed
// server-side (Vercel runs in UTC, not the shop's local timezone). Split out
// of the now-removed Family Hours feature, which this has no dependency on.

// Default only. Each shop has its own IANA zone in shops.timezone (set from its
// province); pass it in. Edmonton is the fallback for shops without one.
export const SHOP_TZ = "America/Edmonton";

// Resolves the shop's UTC offset for a given calendar date (probed at noon to
// avoid DST-transition-day edge cases at midnight), then converts a "HH:MM"
// wall-clock time on that date into the correct UTC instant.
function shopOffsetMinutes(dateStr: string, tz: string): number {
  const probe = new Date(`${dateStr}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(probe);
  const offsetPart = parts.find(p => p.type === "timeZoneName")?.value ?? "GMT-7";
  if (offsetPart === "GMT") return 0;
  // Half-hour zones (Newfoundland is GMT-3:30) carry minutes too.
  const match = offsetPart.match(/GMT([+-])(\d+)(?::(\d+))?/);
  if (!match) return -7 * 60;
  const mins = parseInt(match[2], 10) * 60 + (match[3] ? parseInt(match[3], 10) : 0);
  return match[1] === "-" ? -mins : mins;
}

export function shopWallTimeToUTC(dateStr: string, hhmm: string, tz: string = SHOP_TZ): Date {
  const offsetMinutes = shopOffsetMinutes(dateStr, tz);
  const [h, m] = hhmm.split(":").map(Number);
  const utcMs = Date.UTC(
    Number(dateStr.slice(0, 4)), Number(dateStr.slice(5, 7)) - 1, Number(dateStr.slice(8, 10)),
    h, m, 0, 0,
  ) - offsetMinutes * 60000;
  return new Date(utcMs);
}
