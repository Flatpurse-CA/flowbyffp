// Sends through Resend and writes it to message_log, like src/lib/resend.ts does,
// so every email shows in the admin Message Log with its delivery result.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { Resend } from "npm:resend";

export async function sendLogged(
  supabase: SupabaseClient, resend: Resend,
  msg: { from: string; to: string; subject: string; html: string },
  log: { shopId?: string | null; kind: string; audience: "client" | "owner" | "system" },
) {
  const res = await resend.emails.send(msg);
  try {
    await supabase.from("message_log").insert({
      shop_id: log.shopId ?? null, channel: "email", audience: log.audience, kind: log.kind,
      recipient: msg.to.slice(0, 254), subject: msg.subject.slice(0, 300), status: res.error ? "failed" : "sent",
      provider_id: res.data?.id ?? null, error: res.error?.message?.slice(0, 500) ?? null,
    });
  } catch { /* logging must never block a send */ }
  return res;
}
