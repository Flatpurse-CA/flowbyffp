import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/stripe", () => ({ stripe: () => stripeMock }));
const update = vi.fn();
const preview = vi.fn();
let sub: Record<string, unknown>;
const stripeMock = {
  subscriptions: { retrieve: async () => sub, update, list: async () => ({ data: [sub] }) },
  invoices: { createPreview: preview },
  prices: { retrieve: async (id: string) => ({ id, unit_amount: 18900, recurring: { interval: "month" } }) },
  checkout: { sessions: { list: async () => ({ data: [] }), expire: vi.fn(), create: vi.fn() } },
};

process.env.STRIPE_PRICE_PRO_MONTHLY = "price_pro";
process.env.STRIPE_PRICE_PRO_PLUS_MONTHLY = "price_plus";
process.env.STRIPE_PRICE_STARTER_MONTHLY = "price_starter";
for (const [k, v] of [["STARTER", "f1"], ["PRO", "f2"], ["PRO_PLUS", "f3"]]) process.env[`STRIPE_PRICE_FOUNDERS_${k}_MONTHLY`] = v;

import { applyPlanChange, billedNow, quotePlanChange } from "@/lib/billing/subscription";
import { canStartPlan, createPlanCheckout } from "@/lib/billing/trialCheckout";
import { nextChargeAmount } from "@/lib/billing/notices";

const NOW = Math.floor(Date.now() / 1000);
const line = (amount: number, start: number, tax = 0) => ({ amount, period: { start }, discount_amounts: [], taxes: tax ? [{ amount: tax, tax_behavior: "exclusive" }] : [] });
const saved: Record<string, unknown>[] = [];
function shopDb(row: Record<string, unknown>) {
  return { from: () => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: row }), update: (v: Record<string, unknown>) => { saved.push(v); return { eq: async () => ({ error: null }) }; } };
    return q;
  } } as never;
}
const reset = (over = {}) => {
  sub = { id: "sub_1", status: "active", metadata: { shop_id: "s" }, items: { data: [{ id: "si_1", current_period_end: NOW + 20 * 86400, price: { id: "price_pro", recurring: { interval: "month" } } }] }, ...over };
  update.mockReset(); preview.mockReset(); saved.length = 0;
  preview.mockResolvedValue({ total: 7000, amount_due: 7000, lines: { data: [line(-5900, NOW), line(12600, NOW, 300)] } });
};
const paying = { subscription_id: "sub_1", subscription_status: "active", is_founder: false };

describe("Founders price", () => {
  it("is fixed and matches the pricing page", () => {
    expect(nextChargeAmount({ plan: "starter", billing_interval: "monthly", is_founder: true })).toBe(29);
    expect(nextChargeAmount({ plan: "pro", billing_interval: "monthly", is_founder: true })).toBe(66);
    expect(nextChargeAmount({ plan: "pro_plus", billing_interval: "annual", is_founder: true })).toBe(1380);
    expect(nextChargeAmount({ plan: "pro", billing_interval: "monthly", is_founder: false })).toBe(89);
  });
});

describe("what is billed today", () => {
  it("uses the invoice when every line is for now", () => {
    expect(billedNow({ total: 7000, amount_due: 6500, lines: { data: [line(7000, NOW)] } } as never, NOW)).toEqual({ due: 6500, credit: 0 });
  });
  it("leaves out the next period and adds tax", () => {
    expect(billedNow({ total: 0, amount_due: 0, lines: { data: [line(-3000, NOW), line(8000, NOW, 400), line(18900, NOW + 9e5)] } } as never, NOW)).toEqual({ due: 5400, credit: 0 });
  });
  it("turns a downgrade into credit", () => {
    expect(billedNow({ total: -2500, amount_due: 0, lines: { data: [line(-2500, NOW)] } } as never, NOW)).toEqual({ due: 0, credit: 2500 });
  });
});

describe("a paying shop changing plan", () => {
  it("is quoted first and nothing changes", async () => {
    reset();
    const { change } = await quotePlanChange(shopDb(paying), "s", "pro_plus", "monthly");
    expect(change).toMatchObject({ today: 70, credit: 0, price: 189, founders: false });
    expect(update).not.toHaveBeenCalled();
  });
  it("changes the same subscription at the quoted moment", async () => {
    reset();
    const { change } = await quotePlanChange(shopDb(paying), "s", "pro_plus", "monthly");
    expect(await applyPlanChange(shopDb(paying), "s", change!)).toEqual({});
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe("sub_1");
    expect(update.mock.calls[0][1]).toMatchObject({ items: [{ id: "si_1", price: "price_plus" }], proration_date: change!.at, payment_behavior: "error_if_incomplete" });
    expect(saved).toEqual([{ plan: "pro_plus", billing_interval: "monthly" }]);
  });
  it("keeps the Founders price", async () => {
    reset();
    await quotePlanChange(shopDb({ ...paying, is_founder: true }), "s", "pro_plus", "monthly");
    expect(preview.mock.calls[0][0].subscription_details.items[0].price).toBe("f3");
  });
  it("is stopped if the price moved or the quote is old", async () => {
    reset();
    const agreed = { plan: "pro_plus" as const, interval: "monthly" as const, today: 60, at: NOW };
    expect((await applyPlanChange(shopDb(paying), "s", agreed)).error).toContain("price changed");
    expect((await applyPlanChange(shopDb(paying), "s", { ...agreed, today: 70, at: NOW - 3600 })).error).toContain("expired");
    expect(update).not.toHaveBeenCalled();
  });
  it("keeps the old plan when the card is declined", async () => {
    reset();
    update.mockRejectedValue(Object.assign(new Error("declined"), { type: "StripeCardError" }));
    expect((await applyPlanChange(shopDb(paying), "s", { plan: "pro_plus", interval: "monthly", today: 70, at: NOW })).error).toContain("declined");
    expect(saved).toEqual([]);
  });
  it("is refused while cancelling or paused", async () => {
    reset({ cancel_at_period_end: true });
    expect((await quotePlanChange(shopDb(paying), "s", "pro_plus", "monthly")).error).toContain("set to cancel");
    reset({ pause_collection: { behavior: "void" } });
    expect((await quotePlanChange(shopDb(paying), "s", "pro_plus", "monthly")).error).toContain("paused");
  });
});

describe("one subscription per shop", () => {
  it("never opens a checkout while Stripe has a live plan", async () => {
    reset();
    const r = await createPlanCheckout({ admin: shopDb({ stripe_customer_id: "cus_1", subscription_status: null }), shopId: "s", planKey: "pro", interval: "monthly", claimFounders: false, origin: "", successPath: "", cancelPath: "" });
    expect(r.error).toContain("already have a plan");
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });
  it("lets ended and cancelled shops start again, but not live or comped ones", () => {
    const s = (subscription_status: string | null, trial_override = false) => canStartPlan({ subscription_status, trial_override, plan: "starter" });
    expect([s(null), s("canceled"), s("incomplete_expired")]).toEqual([true, true, true]);
    expect([s("active"), s("trialing"), s("past_due"), s("unpaid"), s(null, true)]).toEqual([false, false, false, false, false]);
  });
});
