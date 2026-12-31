import { createHmac } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ rpc: [] as [string, Record<string, unknown> | undefined][], fail: false, problems: [] as Record<string, unknown>[], alerts: [] as { subject: string; sections: { title: string; lines: string[] }[] }[] }));
const SECRET = `whsec_${Buffer.from("a-test-signing-key").toString("base64")}`;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: async (name: string, args?: Record<string, unknown>) => {
  s.rpc.push([name, args]);
  if (name === "resend_webhook_secret") return { data: SECRET, error: null };
  if (name === "claim_email_problems") return { data: s.problems.splice(0), error: null };
  return { data: null, error: s.fail ? { message: "down" } : null };
} }) }));
vi.mock("@/lib/adminAlerts", () => ({ alertAdmins: async (a: (typeof s.alerts)[number]) => { s.alerts.push(a); } }));
import { POST } from "@/app/api/webhooks/resend/route";
import { reportEmailProblems } from "@/lib/emailDelivery";

const notice = (body: object, o: { age?: number; sig?: string } = {}) => {
  const raw = JSON.stringify(body), ts = String(Math.floor(Date.now() / 1000) - (o.age ?? 0));
  const sig = createHmac("sha256", Buffer.from("a-test-signing-key")).update(`msg_1.${ts}.${raw}`).digest("base64");
  return POST(new Request("https://x.test", { method: "POST", body: raw, headers: { "svix-id": "msg_1", "svix-timestamp": ts, "svix-signature": o.sig ?? `v1,b2xk v1,${sig}` } }));
};
const saved = () => s.rpc.filter(([n]) => n === "record_email_delivery").map(([, a]) => a);
beforeEach(() => { Object.assign(s, { rpc: [], fail: false, problems: [], alerts: [] }); });

it("saves a delivery and the reason for a bounce", async () => {
  expect((await notice({ type: "email.delivered", created_at: "2026-12-31T10:00:00Z", data: { email_id: "e1" } })).status).toBe(200);
  await notice({ type: "email.bounced", data: { email_id: "e2", bounce: { message: "No such inbox" } } });
  expect(saved()).toEqual([{ p_id: "e1", p_status: "delivered", p_detail: null, p_at: "2026-12-31T10:00:00Z" }, { p_id: "e2", p_status: "bounced", p_detail: "No such inbox", p_at: null }]);
});
it("refuses a notice that is unsigned, wrongly signed or old", async () => {
  const e = { type: "email.delivered", data: { email_id: "e1" } };
  for (const r of [await notice(e, { sig: "" }), await notice(e, { sig: "v1,AAAA" }), await notice(e, { age: 600 })]) expect(r.status).toBe(401);
  expect(saved()).toEqual([]);
});
it("ignores opens, and asks Resend to try again when saving fails", async () => {
  expect((await notice({ type: "email.opened", data: { email_id: "e1" } })).status).toBe(200);
  expect(saved()).toEqual([]);
  s.fail = true;
  expect((await notice({ type: "email.delivered", data: { email_id: "e1" } })).status).toBe(500);
});
it("sends one alert for all new problems, and none when there are none", async () => {
  const p = { created_at: "2026-12-31T10:00:00Z", kind: "otp", subject: "Your code", shop_name: null, reason: "No such inbox" };
  s.problems = [{ ...p, recipient: "a@x.co", result: "bounced" }, { ...p, recipient: "b@x.co", result: "failed", shop_name: "Cut Co" }];
  expect(await reportEmailProblems()).toBe(2);
  expect(await reportEmailProblems()).toBe(0);
  expect(s.alerts).toHaveLength(1);
  expect(s.alerts[0].subject).toBe("2 emails didn't get through");
  expect(s.alerts[0].sections.flatMap((x) => x.lines)).toEqual(["b@x.co: Your code (Cut Co). No such inbox", "a@x.co: Your code. No such inbox"]);
});
