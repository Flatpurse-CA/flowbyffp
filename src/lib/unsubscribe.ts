import type { SupabaseClient } from "@supabase/supabase-js";
import { signToken, verifyToken } from "@/lib/signedLink";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://flow.flatpurse.com";
const TEN_YEARS = 3650;

/** Link in every marketing email. Signed, so nobody can unsubscribe someone else by editing it. */
export function unsubscribeUrl(shopId: string, email: string): string {
  const id = Buffer.from(`${shopId}|${email.trim().toLowerCase()}`).toString("base64url");
  return `${SITE}/unsubscribe/${signToken(id, TEN_YEARS)}`;
}

export function readUnsubscribeToken(token: string): { shopId: string; email: string } | null {
  const id = verifyToken(token);
  if (!id) return null;
  const [shopId, ...rest] = Buffer.from(id, "base64url").toString().split("|");
  const email = rest.join("|");
  return shopId && email.includes("@") ? { shopId, email } : null;
}

export async function optedOutEmails(admin: SupabaseClient, shopId: string): Promise<Set<string>> {
  const { data } = await admin.from("email_opt_outs").select("email").eq("shop_id", shopId).limit(10000);
  return new Set((data ?? []).map((r) => r.email as string));
}
