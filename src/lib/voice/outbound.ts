// Calls Flo makes: who may be called, when, and what happens to them after.

import type { SupabaseClient } from "@supabase/supabase-js";
import { alertBusiness, callsAllowed, callVariables, loadBusiness, monthMinutes, type Business } from "./business";
import { e164, knownClientName, phoneVariants, spokenTime } from "./core";
import { eleven, ElevenError } from "./eleven";
import { consentText, firstMessage } from "./prompts";
import { afterCall, decideOutcome, leadZone, mayDial, nextCallTime, type Outcome } from "./rules";

const DAY = 86_400_000;
export type LeadSource = "form" | "winback" | "quote" | "test";
export const fill = (text: string, vars: Record<string, string>) => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");

/** Saves proof of consent: who, which number, the exact words, when and where. */
export async function saveConsent(admin: SupabaseClient, b: Business, input: { name: string; phone: string; pageUrl: string }) {
  const { error } = await admin.from("voice_consents").insert({ ...b.owner, name: input.name, phone_e164: input.phone, form_text: consentText(b.name), page_url: input.pageUrl });
  if (error) throw error;
}

/** Someone to call back. One open lead per number: asking twice updates the first. */
export async function addLead(admin: SupabaseClient, b: Business, input: { source: LeadSource; name: string; phone: string; interest: string; timezone: string | null; person?: string }): Promise<string> {
  const tz = leadZone(input.phone, input.timezone);
  const row: Record<string, unknown> = {
    ...b.owner, source: input.source, name: input.name, phone_e164: input.phone, service_interest: input.interest, timezone: input.timezone, attempts: 0,
    ...(input.person ? { status: "person", reason: input.person, next_call_at: null } : { status: "waiting", reason: null, next_call_at: (tz ? nextCallTime(new Date(), tz) : new Date()).toISOString() }),
  };
  const { data: open } = await admin.from("voice_leads").select("id").eq("business_id", b.id).eq("phone_e164", input.phone).eq("status", "waiting").limit(1).maybeSingle();
  const { data, error } = open
    ? await admin.from("voice_leads").update(row).eq("id", open.id).eq("status", "waiting").select("id").maybeSingle()
    : await admin.from("voice_leads").insert(row).select("id").single();
  if (error || !data) throw error ?? new Error("Lead not saved");
  return data.id as string;
}

/** Blocks a number for this business, withdraws its consent and drops any queued call. */
export async function optOut(admin: SupabaseClient, b: Pick<Business, "id" | "owner">, phone: string, conversationId: string | null) {
  const now = new Date();
  const { error } = await admin.from("voice_opt_outs").upsert({
    ...b.owner, phone_e164: phone, conversation_id: conversationId, created_at: now.toISOString(), keep_until: optOutUntil(now).toISOString(),
  }, { onConflict: "business_id,phone_e164" });
  if (error) throw error;
  await Promise.all([
    admin.from("voice_consents").update({ withdrawn_at: now.toISOString() }).eq("business_id", b.id).eq("phone_e164", phone).is("withdrawn_at", null),
    admin.from("voice_leads").update({ status: "opted_out", reason: "Asked not to be called", next_call_at: null }).eq("business_id", b.id).eq("phone_e164", phone).in("status", ["waiting", "calling", "person"]),
  ]);
}
/** Do-not-call requests are kept for 3 years and 14 days. */
export function optOutUntil(from: Date): Date {
  const d = new Date(from);
  d.setUTCFullYear(d.getUTCFullYear() + 3);
  return new Date(d.getTime() + 14 * DAY);
}

async function mayCall(admin: SupabaseClient, businessId: string, phone: string) {
  const [{ data: consent }, { data: out }] = await Promise.all([
    admin.from("voice_consents").select("name, form_text").eq("business_id", businessId).eq("phone_e164", phone).is("withdrawn_at", null).order("consented_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("voice_opt_outs").select("id").eq("business_id", businessId).eq("phone_e164", phone).gt("keep_until", new Date().toISOString()).maybeSingle(),
  ]);
  return { consent: consent as { name: string; form_text: string } | null, optedOut: Boolean(out) };
}

export const isOptedOut = async (admin: SupabaseClient, businessId: string, phone: string) => (await mayCall(admin, businessId, phone)).optedOut;

type Lead = { id: string; business_id: string; source: LeadSource; name: string; phone_e164: string; service_interest: string; timezone: string | null; status: string; attempts: number };
const LEAD = "id, business_id, source, name, phone_e164, service_interest, timezone, status, attempts";

/** Checks every rule, then dials. Never dials the same lead twice at once, and never redials after an unclear failure. */
export async function dialLead(admin: SupabaseClient, leadId: string, now = new Date()): Promise<"called" | "queued" | "blocked" | "skipped"> {
  const { data } = await admin.from("voice_leads").select(LEAD).eq("id", leadId).eq("status", "waiting").maybeSingle();
  const lead = data as Lead | null;
  if (!lead) return "skipped";
  const b = await loadBusiness(admin, lead.business_id);
  if (!b) return "skipped";
  const [{ consent, optedOut }, { data: line }, { data: agent }, minutes] = await Promise.all([
    mayCall(admin, b.id, lead.phone_e164),
    admin.from("voice_numbers").select("phone_e164, elevenlabs_id").eq("business_id", b.id).not("elevenlabs_id", "is", null).limit(1).maybeSingle(),
    admin.from("voice_agents").select("agent_id").eq("kind", b.kind).maybeSingle(),
    monthMinutes(admin, b, now),
  ]);
  const check = mayDial({
    phone: lead.phone_e164, timezone: lead.timezone, now, optedOut, minutesLeft: minutes.left, businessLive: callsAllowed(b, lead.source), hasLine: Boolean(line && agent?.agent_id),
    // The consent must name this business. One given under an old name doesn't count.
    consentName: consent?.form_text.includes(b.name) ? consent.name : null,
  });
  const waiting = () => admin.from("voice_leads");
  if (!check.ok) {
    if ("waitUntil" in check) {
      await waiting().update({ next_call_at: check.waitUntil.toISOString() }).eq("id", lead.id).eq("status", "waiting");
      return "queued";
    }
    await waiting().update({ status: optedOut ? "opted_out" : "person", reason: check.block, next_call_at: null }).eq("id", lead.id).eq("status", "waiting");
    return "blocked";
  }

  // Already on the phone with them (they filled in the form twice): look again later.
  const { data: busy } = await admin.from("voice_leads").select("id").eq("business_id", b.id).eq("phone_e164", lead.phone_e164).eq("status", "calling").limit(1).maybeSingle();
  if (busy) {
    await waiting().update({ next_call_at: new Date(now.getTime() + 30 * 60_000).toISOString() }).eq("id", lead.id).eq("status", "waiting");
    return "queued";
  }

  const { data: claimed } = await waiting().update({ status: "calling", attempts: lead.attempts + 1, last_call_at: now.toISOString(), next_call_at: null, reason: null })
    .eq("id", lead.id).eq("status", "waiting").eq("attempts", lead.attempts).select("id").maybeSingle();
  if (!claimed) return "skipped";

  try {
    const vars = await callVariables(admin, b, { direction: "outbound", phone: lead.phone_e164, name: lead.name, interest: lead.service_interest }, now);
    const r = await eleven<{ success?: boolean; message?: string; conversation_id?: string | null }>("POST", "/v1/convai/twilio/outbound-call", {
      agent_id: agent!.agent_id, agent_phone_number_id: line!.elevenlabs_id, to_number: lead.phone_e164,
      conversation_initiation_client_data: { dynamic_variables: { ...vars, lead_id: lead.id }, conversation_config_override: { agent: { first_message: fill(firstMessage(b.kind, "outbound", lead.source), vars) } } },
      telephony_call_config: { twilio_call_recording_enabled: false },
    });
    if (!r.success || !r.conversation_id) throw new ElevenError(400, r.message || "The call was refused");
    const { error } = await admin.from("voice_calls").upsert({
      ...b.owner, conversation_id: r.conversation_id, lead_id: lead.id, direction: "outbound", caller_phone: lead.phone_e164, called_number: line!.phone_e164,
    }, { onConflict: "conversation_id", ignoreDuplicates: true });
    if (error) console.error("[voice] call row not saved", error);
    return "called";
  } catch (e) {
    const unclear = !(e instanceof ElevenError) || e.status === null;
    console.error("[voice] dial failed", e);
    const reason = unclear ? "Not sure the call went out. Check before calling again" : "The call couldn't be placed";
    await admin.from("voice_leads").update({ status: "person", reason }).eq("id", lead.id).eq("status", "calling");
    await alertBusiness(admin, b, `Please call ${lead.name}`, [`Flo couldn't call ${lead.name} (${lead.phone_e164}) about ${lead.service_interest || "a booking"}.`, `${reason}.`]);
    return "blocked";
  }
}

/** Every 10 minutes: dial whoever is due. Calls that never reported back go to a person. */
export async function runCallQueue(admin: SupabaseClient, now = new Date()): Promise<Record<string, number>> {
  const { data: stuck } = await admin.from("voice_leads").update({ status: "person", reason: "The call never reported back" })
    .eq("status", "calling").lt("last_call_at", new Date(now.getTime() - 2 * 3_600_000).toISOString()).select("id");
  const { data: due } = await admin.from("voice_leads").select("id").eq("status", "waiting").lte("next_call_at", now.toISOString()).order("next_call_at").limit(10);
  const done = await Promise.allSettled((due ?? []).map((l) => dialLead(admin, l.id as string, now)));
  const count: Record<string, number> = { stuck: stuck?.length ?? 0 };
  for (const d of done) { const k = d.status === "fulfilled" ? d.value : "error"; count[k] = (count[k] ?? 0) + 1; }
  return count;
}

/** Once a day per shop: clients who said yes to calls and haven't been in for 30 days. */
export async function queueWinbacks(admin: SupabaseClient, now = new Date()): Promise<number> {
  const { data: shops } = await admin.from("shops").select("id").eq("voice_winback_enabled", true).limit(500);
  let queued = 0;
  for (const { id } of shops ?? []) {
    const b = await loadBusiness(admin, id);
    if (!b || !callsAllowed(b, "winback")) continue;
    const [{ data: consents }, { data: recent }, { data: outs }] = await Promise.all([
      admin.from("voice_consents").select("name, phone_e164").eq("business_id", b.id).is("withdrawn_at", null).order("consented_at", { ascending: false }).limit(2000),
      admin.from("voice_leads").select("phone_e164").eq("business_id", b.id).gte("created_at", new Date(now.getTime() - 90 * DAY).toISOString()).limit(5000),
      admin.from("voice_opt_outs").select("phone_e164").eq("business_id", b.id).limit(5000),
    ]);
    const skip = new Set([...(recent ?? []), ...(outs ?? [])].map((r) => r.phone_e164 as string));
    let today = 0;
    for (const c of consents ?? []) {
      const phone = c.phone_e164 as string;
      if (today >= 10) break;
      if (skip.has(phone)) continue;
      skip.add(phone);
      const { data: last } = await admin.from("appointments").select("starts_at, service_name").eq("shop_id", b.id).neq("status", "cancelled").in("client_phone", phoneVariants(phone)).order("starts_at", { ascending: false }).limit(1).maybeSingle();
      // Newest visit first, so an upcoming one also rules them out.
      if (!last || new Date(last.starts_at as string).getTime() > now.getTime() - 30 * DAY) continue;
      await addLead(admin, b, { source: "winback", name: (await knownClientName(admin, b.id, phone)) ?? (c.name as string), phone, interest: String(last.service_name ?? ""), timezone: null });
      today++;
    }
    queued += today;
  }
  return queued;
}

export type CallReport = {
  conversationId: string; b: Business; leadId: string | null; phone: string | null; notConnected: boolean; toolErrors: number; summary: string | null;
  said: string | null; service: string | null; objections: string | null; notFitReason: string | null; callbackAt: string | null;
};

/** Acts on a finished call exactly once, however often ElevenLabs reports it. */
export async function finishCall(admin: SupabaseClient, r: CallReport, now = new Date()): Promise<Outcome | null> {
  const { data: call } = await admin.from("voice_calls").update({ finished_at: now.toISOString() }).eq("conversation_id", r.conversationId).is("finished_at", null).select("lead_id, direction").maybeSingle();
  if (!call) return null;
  const { b } = r;
  const leadId = (call.lead_id as string | null) ?? r.leadId;
  const [{ data: appt }, { data: hold }, { data: out }, { data: leadRow }] = await Promise.all([
    b.shop ? admin.from("appointments").select("starts_at, service_name").eq("shop_id", b.id).eq("voice_conversation_id", r.conversationId).neq("status", "cancelled").order("created_at", { ascending: false }).limit(1).maybeSingle() : Promise.resolve({ data: null }),
    b.client ? admin.from("voice_client_holds").select("starts_at, service_code").eq("client_id", b.id).eq("conversation_id", r.conversationId).not("booking_ref", "is", null).order("consumed_at", { ascending: false }).limit(1).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("voice_opt_outs").select("id").eq("business_id", b.id).eq("conversation_id", r.conversationId).maybeSingle(),
    leadId ? admin.from("voice_leads").select(LEAD).eq("id", leadId).eq("business_id", b.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const lead = leadRow as Lead | null;
  const bookedFor = (appt?.starts_at ?? hold?.starts_at ?? null) as string | null;
  const service = (appt?.service_name as string | undefined) ?? b.client?.services.find((s) => s.code === hold?.service_code)?.name ?? r.service;
  const outcome = decideOutcome({ said: r.said, booked: Boolean(bookedFor), optedOut: Boolean(out), notConnected: r.notConnected, toolErrors: r.toolErrors });

  await admin.from("voice_calls").update({ outcome, service, booked_for: bookedFor, objections: r.objections, ...(lead ? { lead_id: lead.id } : {}) }).eq("conversation_id", r.conversationId);

  // They said stop but the tool didn't save it: save it now.
  const phone = lead?.phone_e164 ?? r.phone;
  if (outcome === "opted_out" && !out && phone) await optOut(admin, b, phone, r.conversationId);
  // Booked by phone, in or out: nobody needs to call them about it any more.
  if (outcome === "booked" && phone) await admin.from("voice_leads").update({ status: "booked", reason: null, next_call_at: null }).eq("business_id", b.id).eq("phone_e164", phone).in("status", ["waiting", "calling"]);

  let person = outcome === "needs_person";
  if (lead && lead.status === "calling" && outcome !== "booked" && outcome !== "opted_out") {
    const patch = afterCall(outcome, { attempts: lead.attempts, now, timezone: leadZone(lead.phone_e164, lead.timezone) ?? b.timezone, callbackAt: r.callbackAt, notFitReason: r.notFitReason });
    await admin.from("voice_leads").update(patch).eq("id", lead.id).eq("status", "calling");
    person ||= patch.status === "person";
  }
  if (person) {
    const who = lead?.name ?? (b.shop && phone ? await knownClientName(admin, b.id, phone) : null) ?? "A caller";
    const at = spokenTime(now, b.timezone);
    await Promise.all([
      alertBusiness(admin, b, `Please call ${who === "A caller" ? phone ?? "a caller" : who} back`, [`${who}${phone ? ` (${phone})` : ""} needs a person. The call ended ${at}.`, ...(r.summary ? [r.summary] : [])]),
      b.shop ? saveMessage(admin, b.id, { who: lead?.name ?? null, phone, conversationId: r.conversationId, text: r.summary ?? "Asked for a person. Please call back." }) : null,
    ]);
  }
  return outcome;
}

/** Shows in Needs your attention, unless Flo already took a message on this call. */
async function saveMessage(admin: SupabaseClient, shopId: string, m: { who: string | null; phone: string | null; conversationId: string; text: string }) {
  const { data: had } = await admin.from("voice_messages").select("id").eq("shop_id", shopId).eq("conversation_id", m.conversationId).limit(1).maybeSingle();
  if (had) return;
  const { error } = await admin.from("voice_messages").insert({ shop_id: shopId, caller_name: m.who, phone: e164(m.phone), message: m.text.slice(0, 1000), urgency: "high", conversation_id: m.conversationId });
  if (error) console.error("[voice] message not saved", error);
}
