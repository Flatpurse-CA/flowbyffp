import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { deliveryFrom, verifyResend, type ResendEvent } from "@/lib/emailDelivery";

export const dynamic = "force-dynamic";

let secret: string | null = null;

/** Resend reports here when an email arrives, bounces, is blocked or is marked as spam. */
export async function POST(req: Request) {
  const raw = await req.text();
  const admin = createAdminClient();
  if (!secret) secret = ((await admin.rpc("resend_webhook_secret")).data as string | null) ?? null;
  if (!verifyResend(raw, req.headers, secret)) {
    secret = null; // read it again next time, in case it was changed
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }
  let event: ResendEvent;
  try { event = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad_request" }, { status: 400 }); }
  const d = deliveryFrom(event);
  if (d) {
    const { error } = await admin.rpc("record_email_delivery", { p_id: d.id, p_status: d.status, p_detail: d.detail, p_at: d.at });
    // Resend tries again after an error.
    if (error) { console.error("email delivery not saved", error.message); return NextResponse.json({ error: "save_failed" }, { status: 500 }); }
  }
  return NextResponse.json({ received: true });
}
