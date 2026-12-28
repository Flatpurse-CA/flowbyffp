import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { VOICE_TZ, e164, platformSecret } from "@/lib/voice/core";
import { callVariables, loadBusiness, monthMinutes } from "@/lib/voice/business";
import { fill } from "@/lib/voice/outbound";
import { firstMessage, LINE_CLOSED, PROMPT_VARIABLES } from "@/lib/voice/prompts";
import { verifyElevenLabs } from "@/lib/voice/webhook";

const reply = (vars: Record<string, string | boolean>, agent?: Record<string, unknown>) =>
  NextResponse.json({ type: "conversation_initiation_client_data", dynamic_variables: vars, ...(agent ? { conversation_config_override: { agent } } : {}) });

/** Not a live line: one polite sentence, then hang up. Every variable is still sent, since a missing one drops the call. */
const closed = (caller: string) => reply(
  { ...Object.fromEntries(PROMPT_VARIABLES.map((k) => [k, ""])), line_status: "not_set_up", timezone: VOICE_TZ, business_timezone: VOICE_TZ, business_city: "", transfer_enabled: false, caller_phone: caller, customer_phone: caller },
  { first_message: LINE_CLOSED, prompt: { prompt: "This line is closed. You have already said goodbye. Use end_call now. Say nothing else and answer no questions." } },
);

/**
 * A call just came in. Work out which business owns the dialled number and hand
 * the agent that business's facts. ElevenLabs does not sign this request, so it
 * is checked by the secret header. The signed form is still accepted.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!platformSecret(req) && !verifyElevenLabs(raw, req.headers.get("elevenlabs-signature"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try { body = JSON.parse(raw); } catch { /* treated as a closed line */ }
  const called = e164(body.called_number) ?? e164(body.agent_number);
  const caller = e164(body.caller_id) ?? "";
  if (!called) return closed(caller);

  const admin = createAdminClient();
  const { data: line } = await admin.from("voice_numbers").select("business_id").eq("phone_e164", called).maybeSingle();
  const b = line ? await loadBusiness(admin, line.business_id) : null;
  if (!b?.answering || !(await monthMinutes(admin, b)).left) return closed(caller);

  const conversationId = typeof body.conversation_id === "string" ? body.conversation_id.slice(0, 120) : "";
  const [vars] = await Promise.all([
    callVariables(admin, b, { direction: "inbound", phone: caller, name: "", interest: "" }),
    // Ties the call to this business from its first second.
    conversationId ? admin.from("voice_calls").upsert({ ...b.owner, conversation_id: conversationId, direction: "inbound", caller_phone: caller || null, called_number: called }, { onConflict: "conversation_id", ignoreDuplicates: true }) : null,
  ]);
  return reply({
    ...vars, line_status: "active", business_city: vars.city, business_timezone: b.timezone, transfer_enabled: Boolean(vars.transfer_number), caller_phone: caller,
  }, { first_message: fill(firstMessage(b.kind, "inbound"), vars) });
}
