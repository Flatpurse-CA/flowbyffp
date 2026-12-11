"use server";

import { revalidatePath } from "next/cache";
import { getShopContext } from "@/lib/dashboard/shop";
import { shopHasFeature } from "@/lib/dashboard/plan";
import { createAdminClient } from "@/lib/supabase/admin";
import { toE164 } from "@/lib/phone";
import { newVoiceKey } from "@/lib/voice/core";

async function ownerShop() {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") return null;
  if (!(await shopHasFeature(ctx.shopId, "voice"))) return null;
  return ctx.shopId;
}

export async function saveVoiceSettings(formData: FormData): Promise<{ error?: string }> {
  const shopId = await ownerShop();
  if (!shopId) return { error: "Flow Voice is part of Pro+." };
  const rawTransfer = String(formData.get("transfer_number") ?? "").trim();
  const transfer = rawTransfer ? toE164(rawTransfer) : null;
  if (rawTransfer && !transfer) return { error: "Enter the transfer number with its area code." };
  const transferOn = formData.get("transfer_enabled") === "on";
  if (transferOn && !transfer) return { error: "Add a transfer number to turn transfers on." };

  const { error } = await createAdminClient().from("shops").update({
    voice_enabled: formData.get("voice_enabled") === "on",
    voice_transfer_number: transfer,
    voice_transfer_enabled: transferOn,
  }).eq("id", shopId);
  if (error) return { error: "Couldn't save. Try again." };
  revalidatePath("/dashboard/settings/voice");
  return {};
}

/** Creates or replaces the business's voice API key. The full key is shown once. */
export async function rotateVoiceKey(): Promise<{ key?: string; error?: string }> {
  const shopId = await ownerShop();
  if (!shopId) return { error: "Flow Voice is part of Pro+." };
  const { key, hash, hint } = newVoiceKey();
  const { error } = await createAdminClient().from("shops").update({ voice_api_key_hash: hash, voice_api_key_hint: hint }).eq("id", shopId);
  if (error) return { error: "Couldn't create a key. Try again." };
  revalidatePath("/dashboard/settings/voice");
  return { key };
}

export async function resolveVoiceMessage(id: string): Promise<void> {
  const shopId = await ownerShop();
  if (!shopId) return;
  await createAdminClient().from("voice_messages").update({ resolved_at: new Date().toISOString() }).eq("id", id).eq("shop_id", shopId);
  revalidatePath("/dashboard/settings/voice");
  revalidatePath("/dashboard/notifications");
}
