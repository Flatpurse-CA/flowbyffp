import { e164, fail, ok, spokenTime, str, voiceRoute } from "@/lib/voice/core";
import { alertOwner } from "@/lib/voice/bookings";

/** take_message: leave a message for the owner. Shows in Needs your attention and the Daily Brief. */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body, conversationId }) => {
    const message = str(body.message, 1000);
    if (!message) return fail(400, "message_required", "What would they like me to pass on?");
    const urgency = str(body.urgency, 10) === "high" ? "high" : "normal";
    const callerName = str(body.caller_name, 80) || null;
    const phone = e164(body.phone) ?? (str(body.phone, 30) || null);

    const { data, error } = await admin.from("voice_messages").insert({
      shop_id: shop.id, caller_name: callerName, phone, message, urgency, conversation_id: conversationId,
    }).select("id").single();
    if (error || !data) return fail(500, "message_failed", "I couldn't save that message.");

    if (urgency === "high") {
      await alertOwner(admin, shop, `Urgent phone message${callerName ? ` from ${callerName}` : ""}`, [
        `${callerName ?? "A caller"}${phone ? ` (${phone})` : ""} called just now and marked it urgent.`,
        `"${message}"`,
        `Taken ${spokenTime(new Date(), shop.timezone ?? undefined)}.`,
      ]);
    }
    return ok({ message_id: data.id });
  });
}
