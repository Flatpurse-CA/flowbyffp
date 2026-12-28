import { NextResponse } from "next/server";
import { e164 } from "@/lib/voice/core";
import { optOut } from "@/lib/voice/outbound";
import { callPhone, v1Error, v1Route } from "@/lib/voice/v1";

/** log_opt_out: blocks the number for this business straight away. */
export async function POST(req: Request) {
  return v1Route(req, async ({ admin, b, body, conversationId }) => {
    const phone = e164(body.phone) ?? (await callPhone(admin, conversationId));
    if (!phone) return v1Error(400, "phone_required", "Which number should we stop calling?");
    await optOut(admin, b, phone, conversationId || null);
    return NextResponse.json({ status: "opted_out" });
  }, true);
}
