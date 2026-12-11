import { clientIdFor, e164, fail, firstNameOf, knownClientName, ok, voiceRoute } from "@/lib/voice/core";

/** lookup_client: find a client by phone. First name only: caller ID can be spoofed. */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body }) => {
    const phone = e164(body.phone);
    if (!phone) return fail(400, "bad_phone", "That phone number didn't come through.");
    const name = await knownClientName(admin, shop.id, phone);
    if (!name) return ok({ found: false });
    return ok({ found: true, client_id: clientIdFor(phone), first_name: firstNameOf(name) });
  });
}
