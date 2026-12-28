import { describe, expect, it, vi } from "vitest";
import { DEFAULTS_COLUMNS, SMART_DEFAULTS, defaultsState, patchFor, type DefaultsRow } from "@/lib/smartDefaults";
import { planThatKeeps } from "@/lib/billing/trialPick";
import { refundTax, splitRefund } from "@/lib/checkout/refunds";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({}) }));

const off: DefaultsRow = {
  noshow_recovery_enabled: false, filler_enabled: false, winback_enabled: false, reminders_enabled: false, reminder_24h_enabled: false, reminder_2h_enabled: false,
  deposit_mode: "none", deposit_value: 0, deposit_rule: "all", deposit_over_minutes: 60, checkout_qr_enabled: false, checkout_link_enabled: false, interac_enabled: false,
  tips_enabled: false, tip_presets: null, book_next_enabled: false, review_request_enabled: false, review_delay_hours: null, default_commission_type: "percent",
  notification_prefs: { new_booking: false, daily_brief: false }, winback_offer_pct: 0,
};
const everything = (on: boolean) => Object.fromEntries(SMART_DEFAULTS.map((d) => [d.key, on]));

describe("smart defaults", () => {
  it("turning everything on turns every default on", () => {
    const row = { ...off, ...patchFor(everything(true), off) } as DefaultsRow;
    expect(Object.values(defaultsState(row)).every(Boolean)).toBe(true);
    expect(row.deposit_rule).toBe("smart");
    expect(row.deposit_value).toBe(20);
  });
  it("turning everything off turns every default off", () => {
    const on = { ...off, ...patchFor(everything(true), off) } as DefaultsRow;
    expect(Object.values(defaultsState({ ...on, ...patchFor(everything(false), on) } as DefaultsRow)).some(Boolean)).toBe(false);
  });
  it("leaves the owner's other notification choices alone", () => {
    expect(patchFor({ daily_brief: true }, off)).toEqual({ notification_prefs: { new_booking: false, daily_brief: true } });
  });
  it("only writes columns it also reads", () => {
    const read = new Set([...DEFAULTS_COLUMNS.split(", "), "full_price_online"]);
    for (const on of [true, false]) expect(Object.keys(patchFor(everything(on), off)).filter((k) => !read.has(k))).toEqual([]);
  });
  it("no default sends marketing consent, adds a paid upgrade or offers Tap to Pay", () => {
    const text = JSON.stringify(SMART_DEFAULTS.map((d) => [d.title, d.line]));
    expect(text).not.toMatch(/tap to pay|consent|upgrade/i);
  });
});

describe("the plan picked at trial end", () => {
  it("keeps AutoPilot on Pro+", () => expect(planThatKeeps({ flows: ["winback"], staff: 1 })).toBe("pro_plus"));
  it("needs only Pro for No-Show Recovery", () => expect(planThatKeeps({ flows: ["noshow"], staff: 1 })).toBe("pro"));
  it("starts at Starter with nothing to keep", () => expect(planThatKeeps({ flows: [], staff: 1 })).toBe("starter"));
  it("moves up for a bigger team", () => expect(planThatKeeps({ flows: [], staff: 50 })).toBe("pro_plus"));
});

describe("splitting a refund", () => {
  const bill = { intent: "pi_bill", leftCents: 8000, interac: false }, deposit = { intent: "pi_dep", leftCents: 2000, interac: false };
  it("takes the final bill first, then the deposit", () => {
    expect(splitRefund(9000, [bill, deposit])).toEqual({ card: [{ intent: "pi_bill", cents: 8000, interac: false }, { intent: "pi_dep", cents: 1000, interac: false }], interac: [], cashCents: 0 });
  });
  it("sends Interac to the reader and the rest to the card", () => {
    const r = splitRefund(10000, [{ ...bill, interac: true }, deposit]);
    expect(r.interac).toEqual([{ intent: "pi_bill", cents: 8000, interac: true }]);
    expect(r.card).toEqual([{ intent: "pi_dep", cents: 2000, interac: false }]);
  });
  it("what no card covers is cash", () => expect(splitRefund(5000, [deposit]).cashCents).toBe(3000));
  it("never refunds a charge twice", () => expect(splitRefund(1000, [{ ...bill, leftCents: 0 }]).card).toEqual([]));
  it("returns tax in proportion", () => expect(refundTax({ tax_amount: 5, paid_amount: 105 }, 52.5)).toBe(2.5));
});
