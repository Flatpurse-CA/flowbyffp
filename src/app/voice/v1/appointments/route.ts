import { bookSlot, v1Route } from "@/lib/voice/v1";

/** book_appointment: re-checks the slot, then books it. The same call and slot can only ever book once. */
export async function POST(req: Request) {
  return v1Route(req, bookSlot);
}
