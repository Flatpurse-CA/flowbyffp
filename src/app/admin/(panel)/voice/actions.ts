"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin, logAdminAction } from "@/lib/admin-guard";
import { encryptAnswers, intakeConfigured } from "@/lib/intake/crypto";
import { toE164 } from "@/lib/phone";
import { connectNumber, syncAgents } from "@/lib/voice/agents";
import { loadBusiness } from "@/lib/voice/business";
import { parseHours, parseServices } from "@/lib/voice/clientCalendar";
import { addLead, dialLead } from "@/lib/voice/outbound";
import { AGENT_KINDS, TEST_CALLS, allPassed, type AgentKind } from "@/lib/voice/prompts";

export type Result = { ok?: string; error?: string };
const text = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? "").trim().slice(0, max);
const UUID = /^[0-9a-f-]{36}$/i;
const done = (r: Result): Result => { revalidatePath("/admin/voice"); return r; };
const failed = (e: unknown): Result => { console.error("[admin voice]", e); return done({ error: e instanceof Error ? e.message.slice(0, 300) : "Something went wrong. Try again." }); };

/** Points one saved number at its agent in ElevenLabs. */
async function connect(phone: string): Promise<Result> {
  const admin = createAdminClient();
  const { data: line } = await admin.from("voice_numbers").select("business_id").eq("phone_e164", phone).maybeSingle();
  const b = line ? await loadBusiness(admin, line.business_id) : null;
  if (!b) return { error: "That number has no owner." };
  const { data: agent } = await admin.from("voice_agents").select("agent_id").eq("kind", b.kind).maybeSingle();
  if (!agent?.agent_id) return { ok: `Saved. ${phone} connects when you set up the agents.` };
  const id = await connectNumber(phone, agent.agent_id as string);
  await admin.from("voice_numbers").update({ elevenlabs_id: id }).eq("phone_e164", phone);
  return id ? { ok: `${phone} now rings the agent for ${b.name}.` } : { error: `Saved, but ${phone} isn't in ElevenLabs yet. Import it there under Phone Numbers, then assign it again.` };
}

export async function setUpAgents(): Promise<Result> {
  const { email } = await requireAdmin();
  try {
    const admin = createAdminClient();
    const r = await syncAgents(admin);
    if (r.error) return done(r);
    const { data: numbers } = await admin.from("voice_numbers").select("phone_e164");
    const missing: string[] = [];
    for (const n of numbers ?? []) if ((await connect(n.phone_e164 as string)).error) missing.push(n.phone_e164 as string);
    await logAdminAction(email, "sync_voice_agents", "voice", null, {});
    return done({ ok: `Agents are up to date.${missing.length ? ` Not in ElevenLabs yet: ${missing.join(", ")}.` : ""}` });
  } catch (e) { return failed(e); }
}

export async function saveChecks(fd: FormData): Promise<Result> {
  const { email } = await requireAdmin();
  const kind = text(fd, "kind") as AgentKind;
  if (!AGENT_KINDS.includes(kind)) return { error: "Unknown agent." };
  const now = new Date().toISOString();
  const checks = Object.fromEntries(TEST_CALLS.filter((t) => fd.get(t.key) === "on").map((t) => [t.key, now]));
  const { error } = await createAdminClient().from("voice_agents").upsert({ kind, checks }, { onConflict: "kind" });
  if (error) return failed(error);
  await logAdminAction(email, "voice_test_calls", "voice", null, { kind, passed: Object.keys(checks).length });
  return done({ ok: allPassed(checks) ? "All ten passed. This agent can go live." : `${Object.keys(checks).length} of 10 passed.` });
}

/** Map a phone number to a salon or a service client. */
export async function assignVoiceNumber(fd: FormData): Promise<Result> {
  const { email } = await requireAdmin();
  const phone = toE164(text(fd, "phone"));
  const [type, id] = text(fd, "owner").split(":");
  if (!phone) return { error: "Enter the number with its area code." };
  if (!UUID.test(id ?? "") || !["shop", "client"].includes(type)) return { error: "Choose who the number is for." };
  const owner = type === "shop" ? { shop_id: id, client_id: null } : { shop_id: null, client_id: id };
  const { error } = await createAdminClient().from("voice_numbers").upsert({ phone_e164: phone, ...owner, elevenlabs_id: null }, { onConflict: "phone_e164" });
  if (error) return failed(error);
  await logAdminAction(email, "assign_voice_number", type, id, { phone });
  try { return done(await connect(phone)); } catch (e) { return failed(e); }
}

export async function removeVoiceNumber(fd: FormData): Promise<Result> {
  const { email } = await requireAdmin();
  const phone = text(fd, "phone");
  const { data, error } = await createAdminClient().from("voice_numbers").delete().eq("phone_e164", phone).select("business_id").maybeSingle();
  if (error) return failed(error);
  await logAdminAction(email, "remove_voice_number", "voice", (data?.business_id as string | undefined) ?? null, { phone });
  return done({ ok: `${phone} removed. Calls to it now hear that the line is closed.` });
}

/** A test shop's line works before the ten calls have passed. */
export async function setTestShop(fd: FormData): Promise<Result> {
  const { email } = await requireAdmin();
  const id = text(fd, "shop_id");
  const on = fd.get("on") === "1";
  if (!UUID.test(id)) return { error: "Choose a salon." };
  const { error } = await createAdminClient().from("shops").update({ voice_demo: on }).eq("id", id);
  if (error) return failed(error);
  await logAdminAction(email, on ? "voice_test_shop_on" : "voice_test_shop_off", "shop", id, {});
  return done({ ok: on ? "Test calls are on for that salon." : "Test calls are off." });
}

export async function saveServiceClient(fd: FormData): Promise<Result> {
  const { email } = await requireAdmin();
  const id = text(fd, "id");
  const name = text(fd, "name", 80), alert = text(fd, "alert_email", 120), city = text(fd, "city", 60), timezone = text(fd, "timezone", 60);
  if (!name || !city) return { error: "Add the business name and city." };
  if (!/^\S+@\S+\.\S+$/.test(alert)) return { error: "Add the email that gets bookings and alerts." };
  try { new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "x" }); } catch { return { error: "Check the time zone, like America/Edmonton." }; }
  const hours = parseHours(text(fd, "hours", 1000));
  if (hours.error) return { error: hours.error };
  const services = parseServices(text(fd, "services", 4000));
  if (services.error) return { error: services.error };
  const calendar = text(fd, "calendar") === "calcom" ? "calcom" : "google";
  const calendarId = text(fd, "calendar_id", 200), key = text(fd, "calendar_key", 300);
  if (calendar === "google" && !calendarId) return { error: "Add the Google calendar ID." };
  if (calendar === "calcom" && services.services.some((s) => !s.eventTypeId)) return { error: "Cal.com needs an event type ID at the end of every service line." };
  if (key && !intakeConfigured()) return { error: "Set INTAKE_ENCRYPTION_KEY on Vercel before saving a Cal.com key." };
  const rawTransfer = text(fd, "transfer_number", 30);
  const transfer = toE164(rawTransfer);
  if (rawTransfer && !transfer) return { error: "Check the transfer number." };
  const num = (k: string, fallback: number) => { const n = Number(text(fd, k)); return text(fd, k) !== "" && Number.isFinite(n) && n >= 0 ? n : fallback; };

  const admin = createAdminClient();
  if (calendar === "calcom" && !key) {
    const { data: had } = UUID.test(id) ? await admin.from("voice_clients").select("calendar_secret").eq("id", id).maybeSingle() : { data: null };
    if (!had?.calendar_secret) return { error: "Add the Cal.com API key." };
  }
  const row = {
    name, city, timezone, alert_email: alert, trade: text(fd, "trade") === "clinic" ? "clinic" : "contractor", agent_name: text(fd, "agent_name", 40) || "Flo",
    appointment_type: text(fd, "appointment_type", 80) || "a visit", hours: hours.hours, services: services.services, service_area: text(fd, "service_area", 500),
    price_guidance: text(fd, "price_guidance", 1000), faq: text(fd, "faq", 4000), transfer_number: transfer, calendar, calendar_id: calendarId || null,
    included_minutes: Math.round(num("included_minutes", 500)), setup_fee: num("setup_fee", 1500), monthly_fee: num("monthly_fee", 400),
    ...(key ? { calendar_secret: encryptAnswers({ key }) } : {}),
  };
  const { error } = UUID.test(id) ? await admin.from("voice_clients").update(row).eq("id", id) : await admin.from("voice_clients").insert(row);
  if (error) return failed(error);
  await logAdminAction(email, "save_voice_client", "voice_client", UUID.test(id) ? id : null, { name });
  return done({ ok: `${name} saved.` });
}

export async function setClientLive(fd: FormData): Promise<Result> {
  const { email } = await requireAdmin();
  const id = text(fd, "id");
  const live = fd.get("on") === "1";
  const admin = createAdminClient();
  const b = await loadBusiness(admin, id);
  if (!b?.client) return { error: "That client wasn't found." };
  if (live && !b.ready) return { error: "Pass all ten test calls first." };
  if (live && !b.transferNumber) return { error: "Add a transfer number first. Callers must be able to reach a person." };
  const { error } = await admin.from("voice_clients").update({ live }).eq("id", id);
  if (error) return failed(error);
  await logAdminAction(email, live ? "voice_client_live" : "voice_client_paused", "voice_client", id, {});
  return done({ ok: live ? `${b.name} is live.` : `${b.name} is back to test calls.` });
}

/** Quote follow-up. The same rules apply: no consent on file, no call. */
export async function addQuoteLead(fd: FormData): Promise<Result> {
  await requireAdmin();
  const admin = createAdminClient();
  const b = await loadBusiness(admin, text(fd, "client_id"));
  const phone = toE164(text(fd, "phone", 30));
  const name = text(fd, "name", 80), interest = text(fd, "interest", 120);
  if (!b?.client) return { error: "Choose a client." };
  if (!name || !phone || !interest) return { error: "Add their name, number and what the quote was for." };
  try {
    const id = await addLead(admin, b, { source: "quote", name, phone, interest, timezone: null });
    const r = await dialLead(admin, id);
    if (r === "called") return done({ ok: `Calling ${name} now.` });
    if (r === "queued") return done({ ok: `${name} will be called when calling hours open.` });
    const { data } = await admin.from("voice_leads").select("reason").eq("id", id).maybeSingle();
    return done({ error: `Not called. ${data?.reason ?? "Try again"}.` });
  } catch (e) { return failed(e); }
}
