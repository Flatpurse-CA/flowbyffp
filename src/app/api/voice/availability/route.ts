import { VOICE_TZ } from "@/lib/voice/core";
import { fail, fuzzyPick, ok, str, voiceRoute } from "@/lib/voice/core";
import { findAndHoldSlots, type StaffRow } from "@/lib/voice/slots";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** check_availability: open slots for a service, optional staff and day range. Each slot is held 5 minutes. */
export async function POST(req: Request) {
  return voiceRoute(req, async ({ admin, shop, body, conversationId }) => {
    const serviceName = str(body.service_name, 80);
    if (!serviceName) return fail(400, "service_required", "Which service would they like?");

    const { data: services } = await admin.from("services").select("id, name, duration_minutes, price").eq("shop_id", shop.id).eq("active", true).order("name");
    const list = services ?? [];
    const service = fuzzyPick(serviceName, list, (s) => s.name as string);
    if (!service) {
      return fail(404, "service_not_found", "That service isn't on the menu.", { options: list.map((s) => s.name as string).slice(0, 20) });
    }

    const { data: staffRows } = await admin.from("staff").select("id, full_name").eq("shop_id", shop.id).eq("active", true).order("full_name");
    const allStaff = (staffRows ?? []) as StaffRow[];
    let staff: StaffRow | null = null;
    const staffName = str(body.staff_name, 60);
    if (staffName && !/^(any|anyone|whoever|no preference)$/i.test(staffName)) {
      staff = fuzzyPick(staffName, allStaff, (s) => s.full_name);
      if (!staff) return fail(404, "staff_not_found", "There's no one by that name here.", { options: allStaff.map((s) => s.full_name).slice(0, 20) });
    }

    const tod = str(body.time_of_day, 12).toLowerCase();
    const slots = await findAndHoldSlots(admin, {
      shopId: shop.id,
      service: { id: service.id as string, minutes: service.duration_minutes as number },
      staff,
      allStaff,
      dateFrom: DATE.test(str(body.date_from, 10)) ? str(body.date_from, 10) : null,
      dateTo: DATE.test(str(body.date_to, 10)) ? str(body.date_to, 10) : null,
      timeOfDay: ["morning", "afternoon", "evening"].includes(tod) ? tod : null,
      conversationId,
      tz: shop.timezone ?? VOICE_TZ,
    });

    return ok({
      service: { id: service.id, name: service.name, minutes: service.duration_minutes, price: Number(service.price) },
      slots,
    });
  });
}
