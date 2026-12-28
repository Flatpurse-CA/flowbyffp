import type { SupabaseClient } from "@supabase/supabase-js";
import { loadBusiness, type Business } from "@/lib/voice/business";

/** The business behind a form link: a salon's booking handle, or a service client's id. Null when its form is off. */
export async function callFormBusiness(admin: SupabaseClient, id: string): Promise<Business | null> {
  let businessId = id;
  if (/^[a-z0-9-]{3,40}$/.test(id)) {
    const { data } = await admin.from("shops").select("id").eq("handle", id).maybeSingle();
    if (data) businessId = data.id as string;
  }
  const b = await loadBusiness(admin, businessId);
  if (b?.shop && !(b.answering && (b.shop.voice_callbacks_enabled || b.shop.voice_demo))) return null;
  return b;
}
