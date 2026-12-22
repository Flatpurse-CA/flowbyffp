import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { effectivePlan, planAllows } from "@/lib/planAccess";
import { VOICE_TZ, e164 } from "@/lib/voice/core";
import { verifyElevenLabs } from "@/lib/voice/webhook";

const NOT_SET_UP = {
  line_status: "not_set_up",
  business_id: "",
  business_name: "",
  business_type: "",
  business_city: "",
  business_timezone: VOICE_TZ,
  transfer_number: "",
  transfer_enabled: false,
};

const reply = (vars: Record<string, string | boolean>) =>
  NextResponse.json({ type: "conversation_initiation_client_data", dynamic_variables: vars });

/**
 * Conversation initiation webhook: a call just started. Work out which salon
 * owns the dialled number and hand Flo that salon's details.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyElevenLabs(raw, req.headers.get("elevenlabs-signature"))) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try { body = JSON.parse(raw); } catch { /* falls through to not set up */ }
  const called = e164(body.called_number) ?? e164(body.agent_number);
  const caller = e164(body.caller_id) ?? "";
  if (!called) return reply({ ...NOT_SET_UP, caller_phone: caller });

  const admin = createAdminClient();
  const { data: line } = await admin.from("voice_numbers").select("shop_id").eq("phone_e164", called).maybeSingle();
  if (!line) return reply({ ...NOT_SET_UP, caller_phone: caller });

  const { data: shop } = await admin.from("shops")
    .select("id, name, business_type, city, timezone, voice_enabled, voice_transfer_number, voice_transfer_enabled, plan, trial_started_at, subscription_status, trial_override, trial_paused_at")
    .eq("id", line.shop_id).maybeSingle();
  if (!shop || !shop.voice_enabled || !planAllows(effectivePlan(shop as Parameters<typeof effectivePlan>[0]), "voice")) {
    return reply({ ...NOT_SET_UP, caller_phone: caller });
  }

  const transfer = e164(shop.voice_transfer_number) ?? "";
  return reply({
    line_status: "active",
    business_id: shop.id as string,
    business_name: (shop.name as string) ?? "",
    business_type: String(shop.business_type ?? "").toLowerCase(),
    business_city: (shop.city as string) ?? "",
    business_timezone: (shop.timezone as string | null) ?? VOICE_TZ,
    transfer_number: transfer,
    transfer_enabled: Boolean(shop.voice_transfer_enabled && transfer),
    caller_phone: caller,
  });
}
