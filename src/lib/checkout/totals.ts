/** Pure money rules for checkout, shared by the server, the pay page and tests. */

export const DEFAULT_TIP_PRESETS = [15, 18, 20];
export const MAX_TIP = 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type PaidFields = { paid_amount: number | string | null; deposit_amount: number | string | null; refunded_amount?: number | string | null };

/** What the client has already paid towards this visit (a deposit, or the full price online), before refunds. */
export function paidSoFar(a: PaidFields): number {
  return r2(Number(a.paid_amount ?? a.deposit_amount ?? 0));
}

/** The part of that they still have credit for. */
export function alreadyPaid(a: PaidFields): number {
  return Math.max(0, r2(paidSoFar(a) - Number(a.refunded_amount ?? 0)));
}

/** Left to pay before any tip. */
export function balanceDue(totalWithTax: number, a: PaidFields): number {
  return Math.max(0, r2(totalWithTax - alreadyPaid(a)));
}

/** Tips are a share of the service price before tax. */
export const tipFor = (pct: number, beforeTax: number) => r2(beforeTax * pct / 100);

export function cleanTip(tip: unknown): number | null {
  const n = Number(tip);
  return Number.isFinite(n) && n >= 0 && n <= MAX_TIP ? r2(n) : null;
}

/** Three whole percentages between 1 and 50, smallest first (the reader shows exactly three). */
export function cleanTipPresets(list: unknown): number[] | null {
  if (!Array.isArray(list) || list.length !== 3) return null;
  const nums = list.map((n) => Math.round(Number(n)));
  if (nums.some((n) => !Number.isFinite(n) || n < 1 || n > 50) || new Set(nums).size !== 3) return null;
  return nums.sort((a, b) => a - b);
}

const DAY = 86_400_000;
/** Usual gap between visits in days, rounded to whole weeks so the weekday stays the same. First visits get 4 weeks. */
export function usualCycleDays(completedStarts: string[]): { days: number; fromHistory: boolean } {
  const t = completedStarts.map((s) => new Date(s).getTime()).sort((a, b) => a - b);
  const gaps = t.slice(1).map((x, i) => (x - t[i]) / DAY).filter((g) => g >= 1);
  if (!gaps.length) return { days: 28, fromHistory: false };
  const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  return { days: Math.min(182, Math.max(7, Math.round(avg / 7) * 7)), fromHistory: true };
}
