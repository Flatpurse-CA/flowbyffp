"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { readUnsubscribeToken } from "@/lib/unsubscribe";

export async function unsubscribe(formData: FormData): Promise<void> {
  const token = String(formData.get("token") ?? "");
  const who = readUnsubscribeToken(token);
  if (!who) redirect("/unsubscribe/invalid");
  const { error } = await createAdminClient().from("email_opt_outs").upsert({ shop_id: who.shopId, email: who.email }, { onConflict: "shop_id,email", ignoreDuplicates: true });
  if (error) throw new Error("Couldn't unsubscribe you. Try again in a minute.");
  redirect(`/unsubscribe/${token}?done=1`);
}
