import { redirect } from "next/navigation";
import PlanUpsell from "@/components/PlanUpsell";
import { getShopContext } from "@/lib/dashboard/shop";
import { shopHasFeature } from "@/lib/dashboard/plan";
import { createAdminClient } from "@/lib/supabase/admin";
import { VoiceClient, type VoiceCall, type VoiceMessage } from "./VoiceClient";

export const dynamic = "force-dynamic";

/** Settings > Flow Voice (FL-102/103): the AI phone receptionist. Pro+ only. */
export default async function VoiceSettingsPage() {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") redirect("/dashboard");
  if (!(await shopHasFeature(ctx.shopId, "voice"))) {
    return <PlanUpsell feature="Flow Voice" plan="Pro+" body="Upgrade to Pro+ and Flo answers your phone: books, moves and cancels appointments, and takes messages when you're busy." />;
  }

  const admin = createAdminClient();
  const [{ data: shop }, { data: numbers }, { data: messages }, { data: calls }] = await Promise.all([
    admin.from("shops").select("voice_enabled, voice_transfer_number, voice_transfer_enabled, voice_api_key_hint").eq("id", ctx.shopId).maybeSingle(),
    admin.from("voice_numbers").select("phone_e164").eq("shop_id", ctx.shopId),
    admin.from("voice_messages").select("id, caller_name, phone, message, urgency, created_at").eq("shop_id", ctx.shopId).is("resolved_at", null).order("created_at", { ascending: false }).limit(50),
    admin.from("voice_calls").select("id, caller_phone, summary, outcome, duration_seconds, created_at").eq("shop_id", ctx.shopId).order("created_at", { ascending: false }).limit(20),
  ]);

  return (
    <VoiceClient
      shopId={ctx.shopId}
      enabled={Boolean(shop?.voice_enabled)}
      transferNumber={(shop?.voice_transfer_number as string | null) ?? ""}
      transferEnabled={Boolean(shop?.voice_transfer_enabled)}
      keyHint={(shop?.voice_api_key_hint as string | null) ?? null}
      numbers={(numbers ?? []).map((n) => n.phone_e164 as string)}
      messages={(messages ?? []) as VoiceMessage[]}
      calls={(calls ?? []) as VoiceCall[]}
    />
  );
}
