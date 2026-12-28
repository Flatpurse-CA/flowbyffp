"use server";

import { revalidatePath } from "next/cache";
import { getShopContext } from "@/lib/dashboard/shop";
import { shopHasFeature } from "@/lib/dashboard/plan";
import { createAdminClient } from "@/lib/supabase/admin";
import { toE164 } from "@/lib/phone";
import { newVoiceKey } from "@/lib/voice/core";
import { optOut } from "@/lib/voice/outbound";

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
    voice_policies: String(formData.get("policies") ?? "").trim().slice(0, 1500) || null,
    voice_callbacks_enabled: formData.get("callbacks") === "on",
    voice_winback_enabled: formData.get("winback") === "on",
    voice_overage_ok: formData.get("extra_minutes") === "on",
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

/** Adds a number to this shop's do-not-call list. Flo won't call it again. */
export async function blockNumber(raw: string): Promise<{ error?: string }> {
  const shopId = await ownerShop();
  if (!shopId) return { error: "Flow Voice is part of Pro+." };
  const phone = toE164(raw);
  if (!phone) return { error: "Enter the number with its area code." };
  try {
    await optOut(createAdminClient(), { id: shopId, owner: { shop_id: shopId } }, phone, null);
  } catch {
    return { error: "Couldn't save. Try again." };
  }
  revalidatePath("/dashboard/settings/voice");
  return {};
}

/** The owner followed up, or doesn't want this call made. */
export async function closeLead(id: string): Promise<void> {
  const shopId = await ownerShop();
  if (!shopId) return;
  await createAdminClient().from("voice_leads").update({ status: "closed", reason: "Closed by you", next_call_at: null }).eq("id", id).eq("business_id", shopId).in("status", ["waiting", "person"]);
  revalidatePath("/dashboard/settings/voice");
}
