import { createAdminClient } from "@/lib/supabase/admin";
import { missingKeys } from "@/lib/voice/agents";
import type { ServiceClient } from "@/lib/voice/business";
import { AGENT_KINDS } from "@/lib/voice/prompts";
import { VoiceAdmin, type AdminLead } from "./VoiceAdmin";

export const dynamic = "force-dynamic";

const calendarEmail = () => { try { return (JSON.parse(process.env.GOOGLE_CALENDAR_SERVICE_ACCOUNT ?? "{}") as { client_email?: string }).client_email ?? null; } catch { return null; } };

/** Flow Voice for salons, and the done-for-you line for contractors and clinics. */
export default async function AdminVoicePage() {
  const admin = createAdminClient();
  const [{ data: agents }, { data: numbers }, { data: shops }, { data: clients }, { data: leads }] = await Promise.all([
    admin.from("voice_agents").select("kind, agent_id, checks, synced_at"),
    admin.from("voice_numbers").select("phone_e164, business_id, elevenlabs_id").order("created_at", { ascending: false }),
    admin.from("shops").select("id, name, voice_enabled, voice_demo").order("name").limit(1000),
    // Everything on the facts sheet except the stored key.
    admin.from("voice_clients").select("id, name, trade, agent_name, city, timezone, appointment_type, hours, services, service_area, price_guidance, faq, transfer_number, alert_email, calendar, calendar_id, live, included_minutes, setup_fee, monthly_fee").order("name"),
    admin.from("voice_leads").select("id, business_id, name, phone_e164, service_interest, status, reason, next_call_at").not("client_id", "is", null).order("created_at", { ascending: false }).limit(40),
  ]);
  return (
    <VoiceAdmin
      missing={missingKeys()}
      calendarEmail={calendarEmail()}
      agents={AGENT_KINDS.map((kind) => { const a = (agents ?? []).find((x) => x.kind === kind); return { kind, made: Boolean(a?.agent_id), checks: (a?.checks ?? {}) as Record<string, string> }; })}
      numbers={(numbers ?? []) as { phone_e164: string; business_id: string; elevenlabs_id: string | null }[]}
      shops={(shops ?? []) as { id: string; name: string; voice_enabled: boolean; voice_demo: boolean }[]}
      clients={(clients ?? []) as unknown as (Omit<ServiceClient, "calendar_secret"> & { setup_fee: number; monthly_fee: number })[]}
      leads={(leads ?? []) as AdminLead[]}
    />
  );
}
