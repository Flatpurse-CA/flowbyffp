import { describe, expect, it, vi } from "vitest";
import { amountFor, depositFor, insideWindow, policyText, type Policy } from "@/lib/booking/policy";
import { fsaOf, inServiceArea, validPostal } from "@/lib/booking/mobile";
import { computeTax } from "@/lib/tax";
import { balanceDue, cleanTip, cleanTipPresets, tipFor, usualCycleDays } from "@/lib/checkout/totals";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

describe("booking policy fees", () => {
  it("fixed fee never exceeds the price", () => expect(amountFor("fixed", 50, 30)).toBe(30));
  it("percent fee rounds up to the cent", () => expect(amountFor("percent", 20, 33.33)).toBe(6.67));
  it("none is free", () => expect(amountFor("none", 99, 100)).toBe(0));
  it("window check", () => {
    expect(insideWindow(new Date(Date.now() + 3_600_000).toISOString(), 24)).toBe(true);
    expect(insideWindow(new Date(Date.now() + 48 * 3_600_000).toISOString(), 24)).toBe(false);
  });
  it("policy text names the fees", () => {
    const p: Policy = { deposit_mode: "percent", deposit_value: 20, cancel_window_hours: 24, late_cancel_fee_mode: "percent", late_cancel_fee_value: 50, no_show_fee_mode: "fixed", no_show_fee_value: 40, deposit_rule: "all", deposit_over_minutes: 60, full_price_online: true };
    const t = policyText(p, 100);
    expect(t).toContain("24 hours");
    expect(t).toContain("$50.00");
    expect(t).toContain("$40.00");
  });
});

describe("mobile service area", () => {
  it("parses FSA", () => expect(fsaOf("t2p 1j9")).toBe("T2P"));
  it("validates postal codes", () => { expect(validPostal("T2P 1J9")).toBe(true); expect(validPostal("12345")).toBe(false); });
  it("matches prefixes", () => {
    expect(inServiceArea("T2P1J9", ["T2"])).toBe(true);
    expect(inServiceArea("T3A0A1", ["T2P", "T2R"])).toBe(false);
    expect(inServiceArea("T3A0A1", [])).toBe(true);
  });
});

describe("deposits", () => {
  const p = { deposit_mode: "percent" as const, deposit_value: 20, deposit_rule: "smart" as const, deposit_over_minutes: 60 };
  it("asks new clients, whatever the length", () => expect(depositFor(p, { price: 65, minutes: 45, isNewClient: true })).toBe(13));
  it("asks regulars only when the service runs over the limit", () => {
    expect(depositFor(p, { price: 65, minutes: 60, isNewClient: false })).toBe(0);
    expect(depositFor(p, { price: 200, minutes: 61, isNewClient: false })).toBe(40);
  });
  it("asks everyone when the rule is all bookings", () => expect(depositFor({ ...p, deposit_rule: "all" }, { price: 65, minutes: 30, isNewClient: false })).toBe(13));
  it("is never below Stripe's 50 cent minimum or above the price", () => {
    expect(depositFor(p, { price: 1, minutes: 30, isNewClient: true })).toBe(0.5);
    expect(depositFor({ ...p, deposit_mode: "none" }, { price: 65, minutes: 90, isNewClient: true })).toBe(0);
    expect(depositFor(p, { price: 0, minutes: 90, isNewClient: true })).toBe(0);
  });
});

describe("checkout totals", () => {
  it("takes the deposit off the bill", () => expect(balanceDue(68.25, { paid_amount: 13, deposit_amount: 13 })).toBe(55.25));
  it("owes nothing when the full price was paid online", () => expect(balanceDue(68.25, { paid_amount: 68.25, deposit_amount: null })).toBe(0));
  it("a refunded deposit no longer counts as credit", () => expect(balanceDue(68.25, { paid_amount: 13, deposit_amount: 13, refunded_amount: 13 })).toBe(68.25));
  it("tips are worked out before tax", () => expect(tipFor(18, 65)).toBe(11.7));
  it("rejects bad tips", () => { expect(cleanTip(-1)).toBeNull(); expect(cleanTip("x")).toBeNull(); expect(cleanTip(5000)).toBeNull(); expect(cleanTip("7.50")).toBe(7.5); });
  it("keeps exactly three different tip buttons", () => {
    expect(cleanTipPresets([20, 15, 18])).toEqual([15, 18, 20]);
    expect(cleanTipPresets([15, 15, 20])).toBeNull();
    expect(cleanTipPresets([15, 18])).toBeNull();
    expect(cleanTipPresets([0, 18, 20])).toBeNull();
  });
});

describe("usual cycle", () => {
  const day = (d: string) => `2026-${d}T18:00:00Z`;
  it("first visits get four weeks", () => expect(usualCycleDays([day("01-05")])).toEqual({ days: 28, fromHistory: false }));
  it("rounds to whole weeks so the weekday holds", () => expect(usualCycleDays([day("01-05"), day("01-27"), day("02-16")]).days).toBe(21));
});

describe("tax engine", () => {
  it("unregistered shops charge no tax", () => {
    expect(computeTax({ provinceCode: "AB", registered: false, pstOnServices: false, inclusive: false }, [{ amount: 100, kind: "service" }]).tax).toBe(0);
  });
  it("Alberta GST is 5%", () => {
    expect(computeTax({ provinceCode: "AB", registered: true, pstOnServices: false, inclusive: false }, [{ amount: 100, kind: "service" }]).tax).toBe(5);
  });
  it("Ontario HST is 13%", () => {
    expect(computeTax({ provinceCode: "ON", registered: true, pstOnServices: false, inclusive: false }, [{ amount: 100, kind: "service" }]).tax).toBe(13);
  });
});
