import { beforeEach, expect, it, vi } from "vitest";
import { fakeDb } from "./fakeDb";

const s = vi.hoisted(() => ({ db: {} as Record<string, Record<string, unknown>[]>, keys: [] as string[], made: [] as Record<string, unknown>[], status: {} as Record<string, string> }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb(s.db) }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/stripe", () => ({ stripe: () => ({ checkout: { sessions: {
  create: async (p: Record<string, unknown>, o: { idempotencyKey: string; stripeAccount: string }) => {
    let i = s.keys.indexOf(o.idempotencyKey);
    if (i < 0) { i = s.keys.push(o.idempotencyKey) - 1; s.made.push({ ...p, account: o.stripeAccount }); }
    return { id: `cs_test_0000000${i}` };
  },
  retrieve: async (id: string) => ({ id, status: s.status[id] ?? "open", url: `https://pay.test/${id}`, payment_intent: { id: "pi_1", status: "succeeded", amount_received: 3600, metadata: { appointment_id: "a1", kind: "deposit" } } }),
} } }) }));
import { GET } from "@/app/a/[token]/deposit/route";
import { VOICE_SOURCE } from "@/lib/voice/core";

const token = "a".repeat(24);
const open = async () => (await GET(new Request("https://x.test"), { params: Promise.resolve({ token }) })).headers.get("location");
beforeEach(() => {
  Object.assign(s, { keys: [], made: [], status: {} });
  s.db = {
    appointments: [{ id: "a1", shop_id: "s1", manage_token: token, status: "deposit", booking_source: VOICE_SOURCE, deposit_amount: 36, paid_amount: null, starts_at: new Date(Date.now() + 86_400_000).toISOString() }],
    shops: [{ id: "s1", country: "Canada", stripe_connected: true, stripe_account_id: "acct_1" }],
  };
});

it("opens one card page for the exact deposit on the salon's account, however often it is tapped", async () => {
  expect(await open()).toBe("https://pay.test/cs_test_00000000");
  expect(await open()).toBe("https://pay.test/cs_test_00000000");
  expect(s.made).toMatchObject([{ account: "acct_1", line_items: [{ price_data: { currency: "cad", unit_amount: 3600 }, quantity: 1 }] }]);
});
it("records the deposit and confirms the booking when the client comes back, then never charges again", async () => {
  await open();
  s.status.cs_test_00000000 = "complete";
  expect(await open()).toMatch(new RegExp(`/a/${token}$`));
  expect(s.db.appointments[0]).toMatchObject({ status: "confirmed", paid_amount: 36, deposit_payment_intent: "pi_1" });
  expect(await open()).toMatch(new RegExp(`/a/${token}$`));
  expect(s.made).toHaveLength(1);
});
it("starts a new page when the last one expired", async () => {
  await open();
  s.status.cs_test_00000000 = "expired";
  expect(await open()).toBe("https://pay.test/cs_test_00000001");
});
it("takes nothing for a cancelled booking or one not made by phone", async () => {
  s.db.appointments[0].status = "cancelled";
  expect(await open()).toMatch(new RegExp(`/a/${token}$`));
  Object.assign(s.db.appointments[0], { status: "deposit", booking_source: "dashboard" });
  expect(await open()).toMatch(new RegExp(`/a/${token}$`));
  expect(s.made).toHaveLength(0);
});
