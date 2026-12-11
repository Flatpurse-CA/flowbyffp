"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin, logAdminAction } from "@/lib/admin-guard";
import { toE164 } from "@/lib/phone";

/** Map a Flow Voice (Twilio) number to a salon. Used by the call-start webhook. */
export async function assignVoiceNumber(formData: FormData) {
  const { email } = await requireAdmin();
  const phone = toE164(String(formData.get("phone") ?? ""));
  const shopId = String(formData.get("shop_id") ?? "").trim();
  if (!phone || !/^[0-9a-f-]{36}$/i.test(shopId)) return;
  const admin = createAdminClient();
  const { data: shop } = await admin.from("shops").select("id").eq("id", shopId).maybeSingle();
  if (!shop) return;
  await admin.from("voice_numbers").upsert({ phone_e164: phone, shop_id: shopId }, { onConflict: "phone_e164" });
  await logAdminAction(email, "assign_voice_number", "shop", shopId, { phone });
  revalidatePath("/admin/voice");
}

export async function removeVoiceNumber(formData: FormData) {
  const { email } = await requireAdmin();
  const phone = String(formData.get("phone") ?? "");
  const admin = createAdminClient();
  const { data } = await admin.from("voice_numbers").delete().eq("phone_e164", phone).select("shop_id").maybeSingle();
  await logAdminAction(email, "remove_voice_number", "shop", (data?.shop_id as string | undefined) ?? null, { phone });
  revalidatePath("/admin/voice");
}
