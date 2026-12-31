import { createHmac, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { alertAdmins } from "@/lib/adminAlerts";

const MAX_AGE_S = 5 * 60;

/** Resend signs `id.timestamp.body`. Unsigned, stale or changed requests are refused, and so is everything when no secret is set. */
export function verifyResend(raw: string, headers: Headers, secret: string | null | undefined): boolean {
  const id = headers.get("svix-id"), ts = headers.get("svix-timestamp"), given = headers.get("svix-signature");
  if (!secret || !id || !ts || !given || !(Math.abs(Date.now() / 1000 - Number(ts)) <= MAX_AGE_S)) return false;
  const want = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${ts}.${raw}`).digest();
  return given.split(" ").some((s) => {
    const [version, sig] = s.split(/,(.*)/);
    const got = Buffer.from(sig ?? "", "base64");
    return version === "v1" && got.length === want.length && timingSafeEqual(got, want);
  });
}

const STATUS: Record<string, string> = {
  "email.delivered": "delivered", "email.delivery_delayed": "delayed", "email.bounced": "bounced",
  "email.complained": "spam", "email.failed": "failed", "email.suppressed": "blocked",
};

export type ResendEvent = {
  type?: string; created_at?: string;
  data?: { email_id?: string; bounce?: { message?: string }; failed?: { reason?: string }; suppressed?: { message?: string } };
};

/** Null for events that say nothing about arrival, such as opens. */
export function deliveryFrom(e: ResendEvent): { id: string; status: string; detail: string | null; at: string | null } | null {
  const status = STATUS[e.type ?? ""], id = e.data?.email_id;
  if (!status || !id) return null;
  return { id, status, detail: e.data?.bounce?.message ?? e.data?.failed?.reason ?? e.data?.suppressed?.message ?? null, at: e.created_at ?? null };
}

type Problem = { created_at: string; kind: string | null; recipient: string; subject: string | null; shop_name: string | null; result: string; reason: string | null };
const WORDS: Record<string, string> = { failed: "Not sent", bounced: "Bounced", blocked: "Blocked", spam: "Marked as spam" };
const LISTED = 25;

/** Once an hour: tells the admins about emails that failed, bounced or were marked as spam. One email covers them all. */
export async function reportEmailProblems(): Promise<number> {
  const { data, error } = await createAdminClient().rpc("claim_email_problems");
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Problem[];
  if (!rows.length) return 0;
  const n = `${rows.length} ${rows.length === 1 ? "email" : "emails"}`;
  await alertAdmins({
    kind: "admin_email_problem",
    subject: `${n} didn't get through`,
    heading: `${n} didn't get through`,
    sections: Object.entries(WORDS).map(([result, title]) => ({
      title,
      lines: rows.slice(0, LISTED).filter((r) => r.result === result)
        .map((r) => `${r.recipient}: ${r.subject ?? r.kind ?? "Email"}${r.shop_name ? ` (${r.shop_name})` : ""}${r.reason ? `. ${r.reason.slice(0, 200)}` : ""}`),
    })).concat(rows.length > LISTED ? [{ title: "More", lines: [`${rows.length - LISTED} more in the Message Log`] }] : []),
    ctaLabel: "Open Message Log", ctaUrl: `${(process.env.NEXT_PUBLIC_SITE_URL || "https://flow.flatpurse.com").replace(/\/$/, "")}/admin/messages`,
  });
  return rows.length;
}
