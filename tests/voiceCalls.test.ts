import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Db } from "./fakeDb";

const state = vi.hoisted(() => ({ db: {} as Record<string, Record<string, unknown>[]>, later: [] as Promise<unknown>[], emails: [] as { to: string; subject: string }[], sms: [] as string[] }));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (f: () => Promise<unknown>) => { state.later.push(Promise.resolve().then(f)); } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb(state.db) }));
vi.mock("@/app/book/[handle]/actions", () => ({ getAvailableSlots: async ({ date }: { date: string }) => [16, 17, 18, 21].map((h) => `${date}T${h}:00:00.000Z`) }));
vi.mock("@/lib/resend", () => ({ sendEmail: async (m: { to: string; subject: string }) => { state.emails.push(m); }, sendNewBookingAlertEmail: async () => {} }));
vi.mock("@/lib/sms/allowance", () => ({ sendShopSms: async (_s: string, _to: string, body: string) => { state.sms.push(body); return {}; } }));
vi.mock("@/lib/dashboard/autopilotAttribution", () => ({ attributeAutopilotRevenue: async () => {} }));
vi.mock("@/lib/twilio", () => ({ sendSms: async (_to: string, body: string) => { state.sms.push(body); return {}; } }));

import { POST as availability } from "@/app/voice/v1/availability/route";
import { POST as appointments } from "@/app/voice/v1/appointments/route";
import { POST as optOuts } from "@/app/voice/v1/opt-outs/route";
import { POST as initiation } from "@/app/api/voice/webhooks/initiation/route";
import { POST as postCall } from "@/app/api/voice/webhooks/post-call/route";
import { addLead, dialLead, queueWinbacks, runCallQueue, saveConsent } from "@/lib/voice/outbound";
import { loadBusiness, type Business } from "@/lib/voice/business";
import { LINE_CLOSED, PROMPT_VARIABLES, TEST_CALLS } from "@/lib/voice/prompts";

const ROOF = "22222222-2222-4222-8222-222222222222", SHOP = "11111111-1111-4111-8111-111111111111";
const EMMA = "+17805550142", SECRET = "a-long-enough-test-secret-value", HOOK = "hook-secret";
const NOON = new Date("2027-01-11T19:00:00Z"); // Monday noon in Edmonton
const allTests = Object.fromEntries(TEST_CALLS.map((t) => [t.key, "x"]));
let dials: Record<string, unknown>[], dialAnswer: () => Response | Promise<Response>, busy: { start: string; end: string }[], events: Record<string, unknown>[];
const db = () => fakeDb(state.db) as never;
const T = (name: string) => (state.db as Db)[name] ?? [];

beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ["Date"] });
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  Object.assign(process.env, { VOICE_TOOL_SECRET: SECRET, ELEVENLABS_API_KEY: "k", ELEVENLABS_WEBHOOK_SECRET: HOOK, GOOGLE_CALENDAR_SERVICE_ACCOUNT: JSON.stringify({ client_email: "cal@x.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }) });
  Object.assign(state, { later: [], emails: [], sms: [] });
  state.db = {
    voice_clients: [{ id: ROOF, name: "Roof Co", trade: "contractor", agent_name: "Alex", city: "Edmonton", timezone: "America/Edmonton", appointment_type: "an estimate", hours: { 1: ["09:00", "17:00"], 2: ["09:00", "17:00"] }, services: [{ code: "svc_1", name: "Roof check", minutes: 60, price: "Free" }], service_area: "Edmonton", price_guidance: "", faq: "", transfer_number: "+17805550199", alert_email: "boss@roof.co", calendar: "google", calendar_id: "cal1", live: true, included_minutes: 500 }],
    shops: [{ id: SHOP, name: "Example Studio", owner_id: "o", handle: "example", timezone: "America/Edmonton", plan: "pro_plus", subscription_status: "active", voice_enabled: true, voice_winback_enabled: true, voice_callbacks_enabled: true, voice_overage_ok: false, voice_demo: false, is_founder: true }],
    voice_agents: [{ kind: "contractor", agent_id: "ag_c", checks: allTests }, { kind: "flow", agent_id: "ag_f", checks: allTests }],
    voice_numbers: [{ phone_e164: "+17805550100", client_id: ROOF, business_id: ROOF, elevenlabs_id: "pn_1" }, { phone_e164: "+17805550101", shop_id: SHOP, business_id: SHOP, elevenlabs_id: "pn_2" }],
  };
  dials = []; events = []; busy = [];
  dialAnswer = () => Response.json({ success: true, message: "ok", conversation_id: `conv_${dials.length}`, callSid: "CA1" });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    if (url.includes("elevenlabs.io")) { dials.push(body); return dialAnswer(); }
    if (url.includes("oauth2")) return Response.json({ access_token: "t", expires_in: 3600 });
    if (url.includes("freeBusy")) return Response.json({ calendars: { cal1: { busy } } });
    if (url.includes("/events")) { events.push(body); return Response.json({ id: body.id }); }
    throw new Error(`Unexpected request to ${url}`);
  });
});
afterEach(async () => { await Promise.all(state.later); vi.useRealTimers(); vi.unstubAllGlobals(); });

const roof = async () => (await loadBusiness(db(), ROOF)) as Business;
async function lead(consent = true, over: Partial<Parameters<typeof addLead>[2]> = {}) {
  const b = await roof();
  if (consent) await saveConsent(db(), b, { name: "Emma Lee", phone: EMMA, pageUrl: "https://flow.example/request-call/x" });
  return addLead(db(), b, { source: "form", name: "Emma Lee", phone: EMMA, interest: "a roof check", timezone: null, ...over });
}
const req = (body: object, headers: Record<string, string> = { "x-voice-secret": SECRET }) => new Request("https://x.test/v", { method: "POST", headers, body: JSON.stringify(body) });
const signed = (body: object) => {
  const raw = JSON.stringify(body), t = Math.floor(Date.now() / 1000);
  return new Request("https://x.test/v", { method: "POST", body: raw, headers: { "elevenlabs-signature": `t=${t},v0=${createHmac("sha256", HOOK).update(`${t}.${raw}`).digest("hex")}` } });
};
const ended = (conversation_id: string, results: Record<string, string> = {}, extra: object = {}) => signed({ type: "post_call_transcription", data: { conversation_id, metadata: { call_duration_secs: 95 }, analysis: { transcript_summary: "Long summary", data_collection_results: Object.fromEntries(Object.entries(results).map(([k, value]) => [k, { value }])) }, transcript: [], ...extra } });
const only = () => T("voice_leads")[0];

describe("dialling", () => {
  it("sends every variable the prompts use, with the pack's opening line", async () => {
    expect(await dialLead(db(), await lead())).toBe("called");
    const d = dials[0] as { agent_id: string; agent_phone_number_id: string; to_number: string; conversation_initiation_client_data: { dynamic_variables: Record<string, string>; conversation_config_override: { agent: { first_message: string } } } };
    expect(d).toMatchObject({ agent_id: "ag_c", agent_phone_number_id: "pn_1", to_number: EMMA });
    const vars = d.conversation_initiation_client_data.dynamic_variables;
    expect(vars).toMatchObject({ business_id: ROOF, customer_name: "Emma", direction: "outbound", today: "Monday, January 11, 2027", timezone: "America/Edmonton" });
    for (const k of ["agent_name", "business_name", "city", "appointment_type", "business_hours", "services", "service_area", "price_guidance", "faq", "transfer_number"]) expect(vars[k], k).toBeTruthy();
    expect(d.conversation_initiation_client_data.conversation_config_override.agent.first_message).toBe("Hi Emma, this is Alex, the AI assistant for Roof Co. You asked for a call about a roof check. Do you have two minutes?");
    expect(T("voice_calls")[0]).toMatchObject({ conversation_id: "conv_1", business_id: ROOF, direction: "outbound" });
  });
  it("never calls without consent", async () => {
    expect(await dialLead(db(), await lead(false))).toBe("blocked");
    expect(dials).toHaveLength(0);
    expect(only()).toMatchObject({ status: "person", reason: "No consent for AI calls" });
  });
  it("doesn't accept consent given to another business name", async () => {
    const id = await lead();
    T("voice_consents")[0].form_text = "I agree to calls from Someone Else";
    expect(await dialLead(db(), id)).toBe("blocked");
    expect(dials).toHaveLength(0);
  });
  it("queues outside calling hours and dials when they open", async () => {
    const id = await lead();
    vi.setSystemTime(new Date("2027-01-12T05:00:00Z")); // 10 pm
    expect(await dialLead(db(), id)).toBe("queued");
    expect(only().next_call_at).toBe("2027-01-12T16:00:00.000Z");
    expect(await runCallQueue(db())).toEqual({ stuck: 0 });
    vi.setSystemTime(new Date("2027-01-12T16:05:00Z"));
    expect(await runCallQueue(db())).toEqual({ stuck: 0, called: 1 });
    expect(dials).toHaveLength(1);
  });
  it.each([["hasn't passed its ten tests", () => { state.db.voice_agents[0].checks = { ...allTests, robot: "" }; }], ["isn't live", () => { state.db.voice_clients[0].live = false; }], ["has no connected number", () => { state.db.voice_numbers[0].elevenlabs_id = null; }]])("won't call for a business that %s", async (_n, change) => {
    const id = await lead();
    change();
    expect(await dialLead(db(), id)).toBe("blocked");
    expect(dials).toHaveLength(0);
  });
  it("stops a Founders salon at 100 minutes unless extra minutes are on", async () => {
    const b = (await loadBusiness(db(), SHOP)) as Business;
    await saveConsent(db(), b, { name: "Emma", phone: EMMA, pageUrl: "x" });
    state.db.voice_calls = [{ conversation_id: "old", business_id: SHOP, duration_seconds: 6000, created_at: NOON.toISOString() }];
    const add = () => addLead(db(), b, { source: "form", name: "Emma", phone: EMMA, interest: "colour", timezone: null });
    expect(await dialLead(db(), await add())).toBe("blocked");
    state.db.shops[0].voice_overage_ok = true;
    expect(await dialLead(db(), await add())).toBe("called");
  });
  it("dials once when two workers pick up the same lead", async () => {
    const id = await lead();
    const r = await Promise.all([dialLead(db(), id), dialLead(db(), id), dialLead(db(), id)]);
    expect(r.filter((x) => x === "called")).toHaveLength(1);
    expect(dials).toHaveLength(1);
  });
  it("never redials when it isn't sure the call went out", async () => {
    const id = await lead();
    dialAnswer = () => new Response("oops", { status: 502 });
    expect(await dialLead(db(), id)).toBe("blocked");
    expect(only().status).toBe("person");
    expect(await runCallQueue(db())).toEqual({ stuck: 0 });
    expect(dials).toHaveLength(1);
    expect(state.emails[0]).toMatchObject({ to: "boss@roof.co", subject: "Please call Emma Lee" });
  });
  it("hands a call that never reported back to a person", async () => {
    await dialLead(db(), await lead());
    vi.setSystemTime(new Date(+NOON + 3 * 3_600_000));
    expect(await runCallQueue(db())).toEqual({ stuck: 1 });
    expect(only().status).toBe("person");
  });
});

describe("after the call", () => {
  it("retries voicemail after 2 hours, then the next day, then stops", async () => {
    const id = await lead();
    const voicemail = { transcript: [{ role: "agent", tool_results: [{ tool_name: "voicemail_detection", is_error: false }] }] };
    await dialLead(db(), id); await postCall(ended("conv_1", {}, voicemail));
    expect(only()).toMatchObject({ status: "waiting", next_call_at: "2027-01-11T21:00:00.000Z" });
    vi.setSystemTime(new Date("2027-01-11T21:01:00Z")); await runCallQueue(db());
    await postCall(signed({ type: "call_initiation_failure", data: { conversation_id: "conv_2", failure_reason: "no-answer", metadata: {} } }));
    expect(only()).toMatchObject({ status: "waiting", next_call_at: "2027-01-12T21:01:00.000Z" });
    vi.setSystemTime(new Date("2027-01-12T21:02:00Z")); await runCallQueue(db());
    await postCall(ended("conv_3", { call_outcome: "voicemail" }));
    expect(only()).toMatchObject({ status: "closed", reason: "No answer after 3 calls" });
    expect(dials).toHaveLength(3);
  });
  it("acts once, however many times the report is sent", async () => {
    await dialLead(db(), await lead());
    await Promise.all([1, 2, 3].map(() => postCall(ended("conv_1", { call_outcome: "needs_person", two_line_summary: "Wants a person.\nCall back." }))));
    expect(state.emails).toHaveLength(1);
    expect(only().status).toBe("person");
    expect(T("voice_calls")[0]).toMatchObject({ outcome: "needs_person", summary: "Wants a person.\nCall back.", duration_seconds: 95 });
  });
  it("alerts a person when the agent said booked but nothing is in the calendar", async () => {
    await dialLead(db(), await lead());
    await postCall(ended("conv_1", { call_outcome: "booked" }));
    expect(only().status).toBe("person");
  });
  it("records an opt-out the tool missed, and the next call is blocked", async () => {
    const id = await lead();
    await dialLead(db(), id);
    await postCall(ended("conv_1", { call_outcome: "opted_out" }));
    expect(only().status).toBe("opted_out");
    expect(T("voice_consents")[0].withdrawn_at).toBeTruthy();
    expect(await dialLead(db(), await lead())).toBe("blocked"); // even after ticking the box again
    expect(dials).toHaveLength(1);
  });
  it("refuses a report without a valid signature", async () => {
    expect((await postCall(req({ type: "post_call_transcription", data: { conversation_id: "conv_1" } }))).status).toBe(401);
  });
});

describe("the three endpoints", () => {
  const base = { business_id: ROOF, conversation_id: "conv_9", service_id: "svc_1" };
  const who = { first_name: "Emma", last_name: "Lee", phone: EMMA, address: "1 Main St", notes: "" };
  const slots = async () => (await (await availability(req({ ...base, date_from: "2027-01-12", date_to: "2027-01-12", part_of_day: "afternoon" }))).json()).slots as { slot_id: string; start: string; staff_name: null }[];

  it("offers exactly two real times", async () => {
    busy = [{ start: "2027-01-12T19:00:00Z", end: "2027-01-12T20:00:00Z" }]; // noon to 1 is taken
    const s = await slots();
    expect(s.map((x) => x.start)).toEqual(["2027-01-12T13:00:00-07:00", "2027-01-12T15:00:00-07:00"]);
    expect(Object.keys(s[0]).sort()).toEqual(["slot_id", "staff_name", "start"]);
  });
  it("books once, even when the same request arrives three times at once", async () => {
    const [s] = await slots();
    const answers = await Promise.all([1, 2, 3].map(async () => (await appointments(req({ ...base, ...who, slot_id: s.slot_id }))).json()));
    expect(new Set(answers.map((a) => a.status))).toEqual(new Set(["booked"]));
    expect(new Set(answers.map((a) => a.appointment_id)).size).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ summary: "Roof check: Emma Lee", location: "1 Main St" });
    await Promise.all(state.later);
    expect(state.sms).toEqual(["Roof Co: you're booked for Roof check on Tuesday, January 12 at 12:00 PM. Need to change it? Call +17805550199."]);
    expect(state.emails).toHaveLength(1);
  });
  it("says slot_taken with two new times when it went mid-call", async () => {
    const [s] = await slots();
    busy = [{ start: "2027-01-12T19:00:00Z", end: "2027-01-12T20:00:00Z" }];
    const a = await (await appointments(req({ ...base, ...who, slot_id: s.slot_id }))).json();
    expect(a.status).toBe("slot_taken");
    expect(a.slots).toHaveLength(2);
    expect(events).toHaveLength(0);
  });
  it("never says booked when the calendar is down", async () => {
    const [s] = await slots();
    vi.stubGlobal("fetch", async () => new Response("down", { status: 500 }));
    const r = await appointments(req({ ...base, ...who, slot_id: s.slot_id }));
    expect(r.status).toBe(500);
    expect((await r.json()).status).toBe("error");
  });
  it("rejects a missing or wrong secret, and one business acting on another's call", async () => {
    expect((await availability(req(base, {}))).status).toBe(401);
    expect((await availability(req(base, { "x-voice-secret": "wrong" }))).status).toBe(401);
    state.db.voice_calls = [{ conversation_id: "conv_9", business_id: SHOP }];
    expect((await availability(req(base))).status).toBe(401);
  });
  it("takes an opt-out even when the salon's voice line is off", async () => {
    state.db.shops[0].voice_enabled = false;
    expect((await availability(req({ business_id: SHOP, conversation_id: "c", service_id: "x" }))).status).toBe(403);
    const r = await optOuts(req({ business_id: SHOP, conversation_id: "c", phone: EMMA }));
    expect(await r.json()).toEqual({ status: "opted_out" });
    expect(T("voice_opt_outs")).toHaveLength(1);
  });
});

describe("salon bookings", () => {
  const SVC = "aaaaaaaa-0000-4000-8000-000000000001", SAM = "bbbbbbbb-0000-4000-8000-000000000001";
  const ask = { business_id: SHOP, conversation_id: "conv_s", service_id: "svc_aaaaaaaa", staff_id: "any" };
  const who = { first_name: "Emma", last_name: "Lee", phone: EMMA, address: "", notes: "Prefers a quiet appointment" };
  beforeEach(() => {
    state.db.services = [{ id: SVC, shop_id: SHOP, name: "Balayage", duration_minutes: 60, price: 180, active: true }];
    state.db.staff = [{ id: SAM, shop_id: SHOP, full_name: "Sam", active: true }];
  });
  const offer = async () => (await (await availability(req({ ...ask, date_from: "2027-01-12", date_to: "2027-01-12", part_of_day: "" }))).json()).slots as { slot_id: string; start: string; staff_name: string }[];
  it("offers two times with a named team member, then books one exactly once", async () => {
    const s = await offer();
    expect(s.map(({ start, staff_name }) => [start, staff_name])).toEqual([["2027-01-12T09:00:00-07:00", "Sam"], ["2027-01-12T11:00:00-07:00", "Sam"]]);
    const answers = await Promise.all([1, 2, 3].map(async () => (await appointments(req({ ...ask, ...who, slot_id: s[0].slot_id }))).json()));
    expect(answers.map((a) => a.status)).toEqual(["booked", "booked", "booked"]);
    expect(T("appointments")).toMatchObject([{ client_name: "Emma Lee", service_name: "Balayage", staff_id: SAM, starts_at: "2027-01-12T16:00:00.000Z", price: 180, voice_conversation_id: "conv_s", client_notes: "Prefers a quiet appointment" }]);
    expect(new Set(answers.map((a) => a.appointment_id))).toEqual(new Set([T("appointments")[0].id]));
    await Promise.all(state.later);
    expect(state.sms).toHaveLength(1);
  });
  it("texts a secure link for the deposit, as Flo promises", async () => {
    Object.assign(state.db.shops[0], { deposit_mode: "percent", deposit_value: 20, deposit_rule: "smart", deposit_over_minutes: 60, stripe_connected: true, stripe_account_id: "acct_1" });
    const s = await offer();
    await appointments(req({ ...ask, ...who, slot_id: s[0].slot_id }));
    await Promise.all(state.later);
    const a = T("appointments")[0];
    expect(a).toMatchObject({ status: "deposit", deposit_amount: 36 });
    expect(state.sms[0]).toContain(`Pay your $36.00 deposit here: `);
    expect(state.sms[0]).toContain(`/a/${a.manage_token}/deposit`);
  });
  it("asks no deposit from a returning client when the salon only wants it from new ones", async () => {
    Object.assign(state.db.shops[0], { deposit_mode: "percent", deposit_value: 20, deposit_rule: "smart", deposit_over_minutes: 60, stripe_connected: true, stripe_account_id: "acct_1" });
    state.db.appointments = [{ id: "old", shop_id: SHOP, client_phone: EMMA, status: "completed", starts_at: "2026-11-01T16:00:00.000Z", duration_minutes: 60 }];
    const s = await offer();
    await appointments(req({ ...ask, ...who, slot_id: s[0].slot_id }));
    await Promise.all(state.later);
    expect(T("appointments")[1]).toMatchObject({ status: "confirmed", deposit_amount: null });
    expect(state.sms[0]).not.toContain("deposit");
  });
  it("offers two new times when the front desk booked that chair mid-call", async () => {
    const s = await offer();
    state.db.appointments = [{ id: "x", shop_id: SHOP, staff_id: SAM, starts_at: "2027-01-12T16:00:00.000Z", duration_minutes: 60, status: "confirmed" }];
    const a = await (await appointments(req({ ...ask, ...who, slot_id: s[0].slot_id }))).json();
    expect(a.status).toBe("slot_taken");
    expect(a.slots).toHaveLength(2);
    expect(a.slots.map((x: { start: string }) => x.start)).not.toContain("2027-01-12T09:00:00-07:00");
    expect(T("appointments")).toHaveLength(1);
  });
});

describe("incoming calls", () => {
  const ring = (called: string, headers?: Record<string, string>) => initiation(req({ caller_id: EMMA, called_number: called, conversation_id: "conv_in" }, headers));
  it("answers as the right business, with the secret header ElevenLabs sends", async () => {
    const r = await (await ring("+17805550101")).json();
    expect(r.dynamic_variables).toMatchObject({ business_id: SHOP, business_name: "Example Studio", direction: "inbound", customer_phone: EMMA, line_status: "active" });
    expect(r.conversation_config_override.agent.first_message).toBe("Thanks for calling Example Studio. This is Flo, the AI assistant. Would you like to book, change an appointment, or ask a question?");
    expect(T("voice_calls")[0]).toMatchObject({ conversation_id: "conv_in", business_id: SHOP });
  });
  it("turns away anyone without the secret", async () => expect((await ring("+17805550101", {})).status).toBe(401));
  it.each([["unknown number", () => {}, "+17805550000"], ["tests not passed", () => { state.db.voice_agents[1].checks = {}; }, "+17805550101"], ["out of minutes", () => { state.db.voice_calls = [{ conversation_id: "old", business_id: SHOP, duration_seconds: 6000, created_at: NOON.toISOString() }]; }, "+17805550101"]])("closes the line politely: %s", async (_n, change, called) => {
    change();
    const r = await (await ring(called)).json();
    expect(r.conversation_config_override.agent.first_message).toBe(LINE_CLOSED);
    for (const k of PROMPT_VARIABLES) expect(r.dynamic_variables, k).toHaveProperty(k);
  });
});

it("wins back only clients who agreed, are 30 days quiet and have nothing booked", async () => {
  const b = (await loadBusiness(db(), SHOP)) as Business;
  const people = { "+17805550001": ["2026-11-01T18:00:00Z"], "+17805550002": ["2027-01-02T18:00:00Z"], "+17805550003": ["2026-11-01T18:00:00Z", "2027-01-20T18:00:00Z"] };
  state.db.appointments = [...Object.entries(people), ["+17805550004", ["2026-11-01T18:00:00Z"]] as const].flatMap(([p, dates]) => dates.map((d) => ({ shop_id: SHOP, client_phone: p, starts_at: d, service_name: "Balayage", client_name: "Ana Roy", status: "completed" })));
  for (const phone of Object.keys(people)) await saveConsent(db(), b, { name: "Ana Roy", phone, pageUrl: "x" }); // the fourth never agreed
  expect(await queueWinbacks(db())).toBe(1);
  expect(T("voice_leads")).toMatchObject([{ phone_e164: "+17805550001", source: "winback", service_interest: "Balayage" }]);
  expect(await queueWinbacks(db())).toBe(0); // not again within 90 days
});
