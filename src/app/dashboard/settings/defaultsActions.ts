"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopContext } from "@/lib/dashboard/shop";
import { shopHasFeature } from "@/lib/dashboard/plan";
import { FEATURE_PLAN_LABEL } from "@/lib/planAccess";
import { logShopAction } from "@/lib/audit";
import { DEFAULTS_COLUMNS, defaultByKey, patchFor, type DefaultKey, type DefaultsRow } from "@/lib/smartDefaults";
import { cleanTipPresets } from "@/lib/checkout/totals";
import { syncReaderTips } from "@/lib/terminal/readers";
import type { DepositRule, FeeMode } from "@/lib/booking/policy";

async function owner() {
  const ctx = await getShopContext();
  return ctx?.role === "owner" ? { shopId: ctx.shopId, admin: createAdminClient() } : null;
}

/** Turns one automated feature on or off. Every change lands in the activity log. */
export async function setDefault(key: DefaultKey, on: boolean): Promise<{ error?: string }> {
  const o = await owner();
  if (!o) return { error: "Only the shop owner can change this" };
  const d = defaultByKey(key);
  if (!d) return { error: "Unknown setting" };
  if (on && d.feature && !(await shopHasFeature(o.shopId, d.feature))) {
    return { error: `${d.title} is on ${FEATURE_PLAN_LABEL[d.feature]}. Upgrade in Settings > Billing to turn it on.` };
  }
  const { data: row } = await o.admin.from("shops").select(DEFAULTS_COLUMNS).eq("id", o.shopId).maybeSingle();
  if (!row) return { error: "Shop not found" };
  const { error } = await o.admin.from("shops").update(patchFor({ [key]: on }, row as unknown as DefaultsRow)).eq("id", o.shopId);
  if (error) return { error: "Couldn't save that. Try again." };
  await logShopAction(on ? "feature_on" : "feature_off", { feature: d.title });
  revalidatePath("/dashboard", "layout");
  return {};
}

export type DepositInput = { who: "smart" | "all" | "full" | "none"; mode: Exclude<FeeMode, "none">; value: number; minutes: number };

export async function saveDeposit(d: DepositInput): Promise<{ error?: string }> {
  const o = await owner();
  if (!o) return { error: "Only the shop owner can change this" };
  if (!["smart", "all", "full", "none"].includes(d.who) || !["fixed", "percent"].includes(d.mode)) return { error: "Pick an option" };
  const taking = d.who === "smart" || d.who === "all";
  const value = Number(d.value), minutes = Math.round(Number(d.minutes));
  if (taking && (!(value > 0) || (d.mode === "percent" && value > 100) || value > 10000)) return { error: d.mode === "percent" ? "Use a deposit between 1% and 100%" : "Check the deposit amount" };
  if (d.who === "smart" && !(minutes >= 0 && minutes <= 600)) return { error: "Use between 0 and 600 minutes" };
  const patch = taking
    ? { deposit_mode: d.mode, deposit_value: value, deposit_rule: d.who as DepositRule, ...(d.who === "smart" ? { deposit_over_minutes: minutes } : {}) }
    : { deposit_mode: "none", full_price_online: d.who === "full" };
  const { error } = await o.admin.from("shops").update(patch).eq("id", o.shopId);
  if (error) return { error: "Couldn't save that. Try again." };
  await logShopAction("deposit_changed", { clients_pay: d.who === "smart" ? "new clients and long services" : d.who === "all" ? "every booking" : d.who === "full" ? "full price when booking" : "nothing until the visit" });
  revalidatePath("/dashboard/settings", "layout");
  return {};
}

export async function saveTipPresets(list: number[]): Promise<{ presets?: number[]; error?: string }> {
  const o = await owner();
  if (!o) return { error: "Only the shop owner can change this" };
  const presets = cleanTipPresets(list);
  if (!presets) return { error: "Use three different percentages from 1 to 50" };
  const { error } = await o.admin.from("shops").update({ tip_presets: presets }).eq("id", o.shopId);
  if (error) return { error: "Couldn't save that. Try again." };
  await logShopAction("tips_changed", { buttons: presets.map((p) => `${p}%`).join(", ") });
  const reader = await syncReaderTips(o.admin, o.shopId);
  revalidatePath("/dashboard/settings");
  return reader.error ? { presets, error: "Saved for QR and text links, but your reader didn't update. Try saving again." } : { presets };
}

export async function saveReviewDelay(hours: number): Promise<{ error?: string }> {
  const o = await owner();
  if (!o) return { error: "Only the shop owner can change this" };
  const h = Math.round(Number(hours));
  if (!(h >= 0 && h <= 72)) return { error: "Pick a time" };
  const { error } = await o.admin.from("shops").update({ review_delay_hours: h }).eq("id", o.shopId);
  revalidatePath("/dashboard/settings");
  return error ? { error: "Couldn't save that. Try again." } : {};
}

/** First login: the owner has seen every message that is on. Until then AutoPilot holds each one for approval. */
export async function confirmMessages(askFirst: boolean): Promise<{ error?: string }> {
  const o = await owner();
  if (!o) return { error: "Only the shop owner can change this" };
  const now = Date.now();
  const { error } = await o.admin.from("shops").update({
    messages_reviewed_at: new Date(now).toISOString(),
    // The AutoPilot page holds each message for a tap until this date.
    autopilot_approval_until: new Date(askFirst ? now + 14 * 86_400_000 : now).toISOString(),
  }).eq("id", o.shopId);
  if (error) return { error: "Couldn't save that. Try again." };
  await logShopAction("messages_reviewed", { sending: askFirst ? "asks first" : "automatic" });
  revalidatePath("/dashboard", "layout");
  return {};
}
