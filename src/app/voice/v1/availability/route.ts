import { NextResponse } from "next/server";
import { str } from "@/lib/voice/core";
import { offerSlots, v1Error, v1Route } from "@/lib/voice/v1";

/** check_availability: two real open times, held for this call. */
export async function POST(req: Request) {
  return v1Route(req, async (ctx) => {
    const { body } = ctx;
    const offer = await offerSlots(ctx, { serviceId: str(body.service_id, 80), staffId: str(body.staff_id, 80), from: body.date_from, to: body.date_to, part: body.part_of_day });
    if ("error" in offer) {
      return v1Error(404, offer.error, offer.error === "staff_not_found" ? "There's no one by that name here." : "That service isn't on the menu.", { options: offer.options });
    }
    return NextResponse.json({ slots: offer.slots });
  });
}
