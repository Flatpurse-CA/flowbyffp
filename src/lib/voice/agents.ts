// Creates and updates the three agents in ElevenLabs from the code, so the
// prompt, tools and safety settings are always the ones in the build pack.
// Voice and language model are chosen in ElevenLabs and left alone here.

import type { SupabaseClient } from "@supabase/supabase-js";
import { eleven } from "./eleven";
import { AGENT_KINDS, AGENT_LABEL, firstMessage, systemPrompt, type AgentKind } from "./prompts";

const SECRET_NAME = "flow_voice_tool_secret";
const site = () => (process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "");

/** What must be set on the server before agents can be created. */
export const missingKeys = () => ["ELEVENLABS_API_KEY", "ELEVENLABS_WEBHOOK_SECRET", "VOICE_TOOL_SECRET"].filter((k) => !process.env[k] || (k === "VOICE_TOOL_SECRET" && process.env[k]!.length < 24));

type Field = { type: "string"; description: string } | { type: "string"; dynamic_variable: string };
const say = (description: string): Field => ({ type: "string", description });
// Filled in by the call itself. The AI never sees or chooses these.
const BUSINESS: Record<string, Field> = { business_id: { type: "string", dynamic_variable: "business_id" } };
const CALL: Record<string, Field> = { conversation_id: { type: "string", dynamic_variable: "system__conversation_id" } };
const CALLER: Record<string, Field> = { caller_phone: { type: "string", dynamic_variable: "customer_phone" } };

type Tool = { name: string; path: string; description: string; fields: Record<string, Field>; required: string[]; flowOnly?: boolean };
export const TOOLS: Tool[] = [
  { name: "check_availability", path: "/voice/v1/availability", description: "Finds real open times. Use before offering any time.", required: ["business_id", "conversation_id", "service_id"], fields: {
    ...BUSINESS, ...CALL, service_id: say("The code in square brackets after the service, like svc_1a2b3c4d."), staff_id: say("The code in square brackets after the team member's name, or any."),
    date_from: say("First day to check, as YYYY-MM-DD."), date_to: say("Last day to check, as YYYY-MM-DD."), part_of_day: say("morning, afternoon or evening. Leave empty for any time.") } },
  { name: "book_appointment", path: "/voice/v1/appointments", description: "Books the time the caller picked. Use only after the caller says a clear yes. It is booked only when status is booked. If status is slot_taken, apologize and offer the new times it returns.", required: ["business_id", "conversation_id", "slot_id", "service_id", "first_name", "last_name", "phone"], fields: {
    ...BUSINESS, ...CALL, slot_id: say("The slot_id of the chosen time from check_availability."), service_id: say("The same service code used to check."), first_name: say("Caller's first name."), last_name: say("Caller's last name."),
    phone: say("Confirmed mobile number, like +17805550142."), address: say("Only when a visit is needed. Otherwise empty."), notes: say("Short booking note. Never health details.") } },
  { name: "log_opt_out", path: "/voice/v1/opt-outs", description: "Blocks this number from any more calls. Use when someone asks not to be called.", required: ["business_id", "conversation_id", "phone"], fields: { ...BUSINESS, ...CALL, phone: { type: "string", dynamic_variable: "customer_phone" } } },
  { name: "lookup_client", path: "/api/voice/clients/lookup", description: "Finds the caller's record by phone. Use before changing or cancelling an appointment.", flowOnly: true, required: ["business_id", "phone"], fields: { ...BUSINESS, phone: { type: "string", dynamic_variable: "customer_phone" } } },
  { name: "get_upcoming_appointments", path: "/api/voice/appointments/upcoming", description: "Lists the caller's upcoming appointments. Needs client_id from lookup_client.", flowOnly: true, required: ["business_id", "client_id", "caller_phone"], fields: { ...BUSINESS, ...CALLER, client_id: say("client_id from lookup_client.") } },
  { name: "reschedule_appointment", path: "/api/voice/appointments/reschedule", description: "Moves an appointment to a new time from check_availability, after a clear yes.", flowOnly: true, required: ["business_id", "caller_phone", "appointment_id", "new_slot_id"], fields: { ...BUSINESS, ...CALLER, appointment_id: say("appointment_id from get_upcoming_appointments."), new_slot_id: say("slot_id of the new time.") } },
  { name: "cancel_appointment", path: "/api/voice/appointments/cancel", description: "Cancels an appointment after a clear yes.", flowOnly: true, required: ["business_id", "caller_phone", "appointment_id"], fields: { ...BUSINESS, ...CALLER, appointment_id: say("appointment_id from get_upcoming_appointments."), reason: say("Why, if they said.") } },
  { name: "take_message", path: "/api/voice/messages", description: "Saves a message for the team. Use when nobody is available or a tool failed twice.", flowOnly: true, required: ["business_id", "message"], fields: { ...BUSINESS, caller_name: say("Caller's name."), phone: say("Number to call back."), message: say("The message, in one or two sentences."), urgency: say("high if they are upset or it can't wait. Otherwise normal.") } },
];

export const toolConfig = (t: Tool, secretId: string) => ({ tool_config: {
  type: "webhook", name: t.name, description: t.description, response_timeout_secs: 10,
  api_schema: {
    url: `${site()}${t.path}`, method: "POST",
    request_headers: { "x-voice-secret": { secret_id: secretId }, "x-conversation-id": { variable_name: "system__conversation_id" } },
    request_body_schema: { type: "object", required: t.required, properties: t.fields },
  },
} });

const DATA = {
  call_outcome: { type: "string", enum: ["booked", "voicemail", "call_later", "not_a_fit", "opted_out", "needs_person", "other"], description: "How the call ended. booked: a tool confirmed a booking. call_later: they asked for a call at another time. not_a_fit: outside what the business does or where it works, or they don't want it. opted_out: they asked not to be called. needs_person: they asked for a person, were upset, or were promised a call back. voicemail: a machine answered." },
  service: { type: "string", description: "The service they wanted, in a few words. Empty if none." },
  objections: { type: "string", description: "Any concern they raised, such as price or timing, in one short sentence. Empty if none. Never include health details." },
  not_a_fit_reason: { type: "string", description: "Only when they were not a fit: why, in one short sentence." },
  callback_time: { type: "string", description: "Only when they asked for a call at another time: that date and time as YYYY-MM-DDTHH:MM." },
  two_line_summary: { type: "string", description: "Two short lines: what they wanted, and what happens next. Never include health details." },
};

export function agentConfig(kind: AgentKind, toolIds: string[], secretId: string, webhookId: string) {
  const system = (name: string, params: Record<string, unknown>, description = "") => ({ type: "system", name, description, params: { system_tool_type: name, ...params } });
  return {
    name: `Flow Voice: ${AGENT_LABEL[kind]}`,
    conversation_config: { agent: {
      first_message: firstMessage(kind, "inbound"),
      prompt: { prompt: systemPrompt(kind), tool_ids: toolIds, built_in_tools: {
        end_call: system("end_call", {}),
        voicemail_detection: system("voicemail_detection", { voicemail_message: null }),
        transfer_to_number: system("transfer_to_number", { transfers: [{ transfer_destination: { type: "phone_dynamic_variable", phone_number: "transfer_number" }, condition: "The caller asks for a person, is upset, or you failed to understand twice.", transfer_type: "conference" }] }),
      } },
    } },
    platform_settings: {
      data_collection: DATA,
      privacy: { record_voice: false },
      overrides: { enable_conversation_initiation_client_data_from_webhook: true, conversation_config_override: { agent: { first_message: true, prompt: { prompt: true } } } },
      workspace_overrides: {
        conversation_initiation_client_data_webhook: { url: `${site()}/api/voice/webhooks/initiation`, request_headers: { "x-voice-secret": { secret_id: secretId } } },
        webhooks: { post_call_webhook_id: webhookId, events: ["transcript", "call_initiation_failure"] },
      },
    },
  };
}

/** Safe to press again: updates what exists, creates what doesn't. */
export async function syncAgents(admin: SupabaseClient): Promise<{ error?: string }> {
  const missing = missingKeys();
  if (missing.length) return { error: `Add these on Vercel first: ${missing.join(", ")}.` };
  const postCall = `${site()}/api/voice/webhooks/post-call`;
  const { webhooks } = await eleven<{ webhooks: { webhook_id: string; webhook_url: string }[] }>("GET", "/v1/workspace/webhooks");
  const hook = webhooks.find((w) => w.webhook_url === postCall);
  if (!hook) return { error: `Add a webhook in ElevenLabs (Settings, Webhooks) for ${postCall}, and put its secret in ELEVENLABS_WEBHOOK_SECRET.` };

  const secret = { name: SECRET_NAME, value: process.env.VOICE_TOOL_SECRET! };
  const { secrets } = await eleven<{ secrets: { secret_id: string; name: string }[] }>("GET", "/v1/convai/secrets");
  let secretId = secrets.find((s) => s.name === SECRET_NAME)?.secret_id;
  if (secretId) await eleven("PATCH", `/v1/convai/secrets/${secretId}`, { type: "update", ...secret });
  else secretId = (await eleven<{ secret_id: string }>("POST", "/v1/convai/secrets", { type: "new", ...secret })).secret_id;

  const { data: saved } = await admin.from("voice_agents").select("kind, agent_id, tool_ids");
  const ids: Record<string, string> = Object.assign({}, ...(saved ?? []).map((r) => r.tool_ids as Record<string, string>));
  for (const t of TOOLS) {
    const body = toolConfig(t, secretId);
    if (ids[t.name]) await eleven("PATCH", `/v1/convai/tools/${ids[t.name]}`, body);
    else {
      ids[t.name] = (await eleven<{ id: string }>("POST", "/v1/convai/tools", body)).id;
      // Saved as each is made, so a failure half way doesn't leave copies behind.
      await admin.from("voice_agents").upsert({ kind: "flow", tool_ids: ids }, { onConflict: "kind" });
    }
  }
  for (const kind of AGENT_KINDS) {
    const tools = TOOLS.filter((t) => kind === "flow" || !t.flowOnly);
    const config = agentConfig(kind, tools.map((t) => ids[t.name]), secretId, hook.webhook_id);
    let agentId = saved?.find((r) => r.kind === kind)?.agent_id as string | null | undefined;
    if (agentId) await eleven("PATCH", `/v1/convai/agents/${agentId}`, config);
    else agentId = (await eleven<{ agent_id: string }>("POST", "/v1/convai/agents/create", config)).agent_id;
    const { error } = await admin.from("voice_agents").upsert({ kind, agent_id: agentId, tool_ids: Object.fromEntries(tools.map((t) => [t.name, ids[t.name]])), synced_at: new Date().toISOString() }, { onConflict: "kind" });
    if (error) return { error: `Couldn't save the ${AGENT_LABEL[kind]} agent: ${error.message}` };
  }
  return {};
}

/** Points a number already imported into ElevenLabs at the right agent. Returns its ElevenLabs id, or null when it isn't there. */
export async function connectNumber(phone: string, agentId: string): Promise<string | null> {
  const numbers = await eleven<{ phone_number: string; phone_number_id: string }[]>("GET", "/v1/convai/phone-numbers");
  const found = numbers.find((n) => n.phone_number.replace(/[^\d+]/g, "") === phone);
  if (!found) return null;
  await eleven("PATCH", `/v1/convai/phone-numbers/${found.phone_number_id}`, { agent_id: agentId });
  return found.phone_number_id;
}
