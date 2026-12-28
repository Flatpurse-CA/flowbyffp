import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { alertBusiness, loadBusiness, monthMinutes } from "@/lib/voice/business";
import { e164, knownClientName } from "@/lib/voice/core";
import { finishCall } from "@/lib/voice/outbound";
import { OVERAGE_CENTS, saidTime } from "@/lib/voice/rules";
import { verifyElevenLabs } from "@/lib/voice/webhook";

type ToolResult = { tool_name?: string; is_error?: boolean };
type Turn = { role?: string; message?: string; time_in_call_secs?: number; tool_results?: ToolResult[] };
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * ElevenLabs reports here when a call ends, or never connected. Saves what
 * happened, moves the lead on, and tells a person when one is needed. Acts once
 * per call, however often the report is sent.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyElevenLabs(raw, req.headers.get("elevenlabs-signature"))) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }

  let payload: { type?: string; data?: Record<string, unknown> };
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad_request" }, { status: 400 }); }
  const failed = payload.type === "call_initiation_failure";
  if (payload.type && payload.type !== "post_call_transcription" && !failed) return NextResponse.json({ received: true });

  const d = payload.data ?? {};
  const conversationId = String(d.conversation_id ?? "").slice(0, 120);
  if (!conversationId) return NextResponse.json({ error: "missing_conversation" }, { status: 400 });

  const meta = (d.metadata ?? {}) as { call_duration_secs?: number; phone_call?: { external_number?: string; agent_number?: string } };
  const analysis = (d.analysis ?? {}) as { transcript_summary?: string; data_collection_results?: Record<string, { value?: unknown } | null> };
  const vars = ((d.conversation_initiation_client_data as { dynamic_variables?: Record<string, unknown> } | undefined)?.dynamic_variables) ?? {};
  const collected = (id: string) => { const v = analysis.data_collection_results?.[id]?.value; return v === null || v === undefined || /^(none|null|n\/a|unknown)?$/i.test(String(v).trim()) ? null : String(v).trim().slice(0, 1000); };

  const admin = createAdminClient();
  // The call's own row wins: it was written when the call began.
  const { data: row } = await admin.from("voice_calls").select("business_id, lead_id, direction, caller_phone, called_number").eq("conversation_id", conversationId).maybeSingle();
  const calledNumber = e164(meta.phone_call?.agent_number) ?? (row?.called_number as string | null) ?? null;
  let businessId = (row?.business_id as string | null) ?? (typeof vars.business_id === "string" && UUID.test(vars.business_id) ? vars.business_id : null);
  if (!businessId && calledNumber) {
    const { data: line } = await admin.from("voice_numbers").select("business_id").eq("phone_e164", calledNumber).maybeSingle();
    businessId = (line?.business_id as string | undefined) ?? null;
  }
  const b = businessId ? await loadBusiness(admin, businessId) : null;

  const outbound = row?.direction === "outbound" || vars.direction === "outbound";
  const phone = e164(meta.phone_call?.external_number) ?? (row?.caller_phone as string | null) ?? e164(vars.customer_phone) ?? e164(vars.caller_phone);
  const turns = Array.isArray(d.transcript) ? (d.transcript as Turn[]) : [];
  const tools = turns.flatMap((t) => t.tool_results ?? []);
  const summary = collected("two_line_summary") ?? (analysis.transcript_summary ? String(analysis.transcript_summary).slice(0, 2000) : null);
  const seconds = typeof meta.call_duration_secs === "number" ? Math.round(meta.call_duration_secs) : null;

  const { error } = await admin.from("voice_calls").upsert({
    ...(b?.owner ?? {}), conversation_id: conversationId, direction: outbound ? "outbound" : "inbound", caller_phone: phone, called_number: calledNumber, summary,
    transcript: turns.length ? turns.map((t) => ({ role: t.role ?? "", message: String(t.message ?? "").slice(0, 2000), t: t.time_in_call_secs ?? null })).slice(0, 400) : null,
    duration_seconds: seconds,
  }, { onConflict: "conversation_id" });
  if (error) {
    console.error("[voice] post-call save failed", error);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
  if (!b) return NextResponse.json({ received: true });

  const voicemail = tools.some((t) => t.tool_name === "voicemail_detection" && !t.is_error);
  const outcome = await finishCall(admin, {
    conversationId, b, phone, summary, notConnected: failed || (outbound && voicemail), toolErrors: tools.filter((t) => t.is_error).length,
    leadId: typeof vars.lead_id === "string" && UUID.test(vars.lead_id) ? vars.lead_id : null,
    said: collected("call_outcome")?.toLowerCase() ?? null, service: collected("service"), objections: collected("objections"), notFitReason: collected("not_a_fit_reason"),
    callbackAt: saidTime(collected("callback_time"), b.timezone),
  });
  if (!outcome || failed) return NextResponse.json({ received: true });

  if (b.shop) {
    const name = phone ? await knownClientName(admin, b.id, phone) : null;
    const who = name ?? phone ?? (outbound ? "a client" : "a caller");
    const { error: evErr } = await admin.from("autopilot_events").insert({
      shop_id: b.id, flow_key: "frontdesk", client_name: name,
      event_text: `Flow Voice ${outbound ? "called" : "answered a call from"} ${who}${summary ? `: ${summary.slice(0, 160)}` : ""}`,
    });
    if (evErr) console.error("[voice] autopilot event failed", evErr);

    // Tell the owner the moment this call used up the month's minutes.
    const m = await monthMinutes(admin, b);
    if (m.used >= m.included && m.used - Math.ceil((seconds ?? 0) / 60) < m.included) {
      await alertBusiness(admin, b, "Your Flow Voice minutes are used up", [
        `Flo has used the ${m.included} minutes in your plan this month.`,
        b.shop.voice_overage_ok ? `Extra minutes are on, so Flo keeps answering at C$${(OVERAGE_CENTS / 100).toFixed(2)} a minute.` : `Flo has stopped answering until the 1st. To keep the line open, turn on extra minutes (C$${(OVERAGE_CENTS / 100).toFixed(2)} each) on your Flow Voice page.`,
      ]);
    }
  }
  return NextResponse.json({ received: true });
}
