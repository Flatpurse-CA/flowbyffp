import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { e164, knownClientName } from "@/lib/voice/core";
import { verifyElevenLabs } from "@/lib/voice/webhook";

type Turn = { role?: string; message?: string; time_in_call_secs?: number };

/**
 * Post-call webhook: ElevenLabs sends the transcript, summary and outcome when
 * a call ends. Saved per caller (shown on the Flow Voice page and tied to the
 * client by phone), counted in AutoPilot activity, and so in the Daily Brief.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyElevenLabs(raw, req.headers.get("elevenlabs-signature"))) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }

  let payload: { type?: string; data?: Record<string, unknown> };
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad_request" }, { status: 400 }); }
  if (payload.type && payload.type !== "post_call_transcription") return NextResponse.json({ received: true });

  const d = payload.data ?? {};
  const conversationId = String(d.conversation_id ?? "").slice(0, 120);
  if (!conversationId) return NextResponse.json({ error: "missing_conversation" }, { status: 400 });

  const meta = (d.metadata ?? {}) as { call_duration_secs?: number; phone_call?: { external_number?: string; agent_number?: string } };
  const analysis = (d.analysis ?? {}) as { transcript_summary?: string; call_successful?: string };
  const vars = ((d.conversation_initiation_client_data as { dynamic_variables?: Record<string, unknown> } | undefined)?.dynamic_variables) ?? {};
  const callerPhone = e164(meta.phone_call?.external_number) ?? e164(vars.caller_phone);
  const calledNumber = e164(meta.phone_call?.agent_number);

  const admin = createAdminClient();
  let shopId = typeof vars.business_id === "string" && /^[0-9a-f-]{36}$/i.test(vars.business_id) ? vars.business_id : null;
  if (!shopId && calledNumber) {
    const { data: line } = await admin.from("voice_numbers").select("shop_id").eq("phone_e164", calledNumber).maybeSingle();
    shopId = (line?.shop_id as string | undefined) ?? null;
  }

  const transcript = Array.isArray(d.transcript)
    ? (d.transcript as Turn[]).map((t) => ({ role: t.role ?? "", message: String(t.message ?? "").slice(0, 2000), t: t.time_in_call_secs ?? null })).slice(0, 400)
    : null;
  const summary = analysis.transcript_summary ? String(analysis.transcript_summary).slice(0, 2000) : null;
  const outcome = analysis.call_successful ?? (d.status as string | undefined) ?? null;

  // Retries upsert the call, but only the first delivery counts in AutoPilot.
  const { data: existing } = await admin.from("voice_calls").select("id").eq("conversation_id", conversationId).maybeSingle();

  const { error } = await admin.from("voice_calls").upsert({
    shop_id: shopId,
    conversation_id: conversationId,
    caller_phone: callerPhone,
    called_number: calledNumber,
    summary,
    outcome,
    transcript,
    duration_seconds: typeof meta.call_duration_secs === "number" ? Math.round(meta.call_duration_secs) : null,
  }, { onConflict: "conversation_id" });
  if (error) {
    console.error("[voice] post-call save failed", error);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  if (shopId && !existing) {
    const name = callerPhone ? await knownClientName(admin, shopId, callerPhone) : null;
    const who = name ?? callerPhone ?? "a caller";
    const { error: evErr } = await admin.from("autopilot_events").insert({
      shop_id: shopId,
      flow_key: "frontdesk",
      client_name: name,
      event_text: `Flow Voice answered a call from ${who}${summary ? `: ${summary.slice(0, 160)}` : ""}`,
    });
    if (evErr) console.error("[voice] autopilot event failed", evErr);
  }

  return NextResponse.json({ received: true });
}
