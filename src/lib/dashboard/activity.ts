import type { SupabaseClient } from "@supabase/supabase-js";
import type { DefaultKey } from "@/lib/smartDefaults";

export type ActivityItem = { id: string; at: string; key: DefaultKey | "birthday" | "frontdesk" | "settings"; title: string; detail: string; bad?: boolean };

const FLOW_KEY: Record<string, ActivityItem["key"]> = { noshow: "noshow", filler: "filler", winback: "winback", reminders: "rebooking", birthday: "birthday", frontdesk: "frontdesk" };
const FLOW_TITLE: Record<string, string> = { noshow: "No-Show Recovery", filler: "Last-Minute Slot Filler", winback: "30-Day Win-Back", reminders: "Rebooking reminder", birthday: "Birthday offer", frontdesk: "AI Front Desk" };
const OUTCOME: Record<string, string> = { pending: "Waiting for your OK", sent: "Sent", booked: "They booked", escalated: "Passed to you", failed: "Couldn't be delivered", skipped: "You skipped it", disabled: "Not sent, the feature was off" };
const PAID_BY: Record<string, { key: DefaultKey; title: string }> = { qr: { key: "pay_qr", title: "Paid by QR code" }, link: { key: "pay_link", title: "Paid by text link" }, interac: { key: "interac", title: "Paid with Interac" }, reader: { key: "tips", title: "Paid on the card reader" } };
const money = (n: number) => `$${n.toFixed(2)}`;

/** What every automated feature did, newest first. Built from records Flow already keeps. */
export async function loadActivity(admin: SupabaseClient, shopId: string, only?: string): Promise<ActivityItem[]> {
  const LIMIT = 80;
  const appts = (cols: string) => admin.from("appointments").select(cols).eq("shop_id", shopId);
  const want = (...keys: string[]) => !only || keys.includes(only);
  const none = Promise.resolve({ data: [] as unknown[] });
  type A = { id: string; client_name: string; service_name: string; starts_at: string; created_at: string; completed_at: string | null; reminder_sent_at: string | null; reminder_2h_sent_at: string | null; review_requested_at: string | null; payment_method: string | null; paid_amount: number | null; tip_amount: number | null; deposit_amount: number | null };
  const base = "id, client_name, service_name, starts_at, created_at";
  const flow = Object.entries(FLOW_KEY).find(([, k]) => k === only)?.[0];
  let events = admin.from("autopilot_events").select("id, flow_key, event_text, client_name, outcome, amount, created_at").eq("shop_id", shopId).order("created_at", { ascending: false }).limit(LIMIT);
  if (flow) events = events.eq("flow_key", flow);

  const [ev, day, two, reviews, next, paid, deposits, brief, settings] = await Promise.all([
    !only || flow ? events : none,
    want("reminder_24h") ? appts(`${base}, reminder_sent_at`).not("reminder_sent_at", "is", null).order("reminder_sent_at", { ascending: false }).limit(LIMIT) : none,
    want("reminder_2h") ? appts(`${base}, reminder_2h_sent_at`).not("reminder_2h_sent_at", "is", null).order("reminder_2h_sent_at", { ascending: false }).limit(LIMIT) : none,
    want("reviews") ? appts(`${base}, review_requested_at`).not("review_requested_at", "is", null).order("review_requested_at", { ascending: false }).limit(LIMIT) : none,
    want("book_next") ? appts(base).not("booked_from_id", "is", null).order("created_at", { ascending: false }).limit(LIMIT) : none,
    want("pay_qr", "pay_link", "interac", "tips") ? appts(`${base}, completed_at, payment_method, paid_amount, tip_amount`).in("payment_method", Object.keys(PAID_BY)).not("completed_at", "is", null).order("completed_at", { ascending: false }).limit(LIMIT) : none,
    want("deposits") ? appts(`${base}, deposit_amount`).not("deposit_payment_intent", "is", null).order("created_at", { ascending: false }).limit(LIMIT) : none,
    want("daily_brief") ? admin.from("message_log").select("id, status, created_at").eq("shop_id", shopId).eq("kind", "daily_brief").order("created_at", { ascending: false }).limit(LIMIT) : none,
    want("settings", "commission") ? admin.from("shop_audit_log").select("id, action, detail, created_at").eq("shop_id", shopId).in("action", ["feature_on", "feature_off", "deposit_changed", "tips_changed", "messages_reviewed"]).order("created_at", { ascending: false }).limit(LIMIT) : none,
  ]);
  const rows = (r: { data: unknown }) => (r.data ?? []) as A[];
  const visit = (a: A) => `${a.client_name}, ${a.service_name}`;

  const out: ActivityItem[] = [
    ...((ev.data ?? []) as { id: string; flow_key: string; event_text: string; client_name: string | null; outcome: string | null; amount: number | null; created_at: string }[]).map((e): ActivityItem => ({
      id: `e${e.id}`, at: e.created_at, key: FLOW_KEY[e.flow_key] ?? "settings", title: FLOW_TITLE[e.flow_key] ?? "AutoPilot",
      detail: [e.event_text, OUTCOME[e.outcome ?? ""] ?? "", Number(e.amount) > 0 ? `Recovered ${money(Number(e.amount))}` : ""].filter(Boolean).join(". "), bad: e.outcome === "failed",
    })),
    ...rows(day).map((a): ActivityItem => ({ id: `d${a.id}`, at: a.reminder_sent_at!, key: "reminder_24h", title: "Reminder the day before", detail: visit(a) })),
    ...rows(two).map((a): ActivityItem => ({ id: `t${a.id}`, at: a.reminder_2h_sent_at!, key: "reminder_2h", title: "Reminder 2 hours before", detail: visit(a) })),
    ...rows(reviews).map((a): ActivityItem => ({ id: `r${a.id}`, at: a.review_requested_at!, key: "reviews", title: "Review request", detail: visit(a) })),
    ...rows(next).map((a): ActivityItem => ({ id: `n${a.id}`, at: a.created_at, key: "book_next", title: "Next visit booked at checkout", detail: visit(a) })),
    ...rows(paid).flatMap((a): ActivityItem[] => {
      const by = PAID_BY[a.payment_method ?? ""], tip = Number(a.tip_amount ?? 0);
      if (!by || (only && only !== by.key && !(only === "tips" && tip > 0))) return [];
      return [{ id: `p${a.id}`, at: a.completed_at!, key: only === "tips" ? "tips" : by.key, title: by.title, detail: `${visit(a)}. ${money(Number(a.paid_amount ?? 0))}${tip > 0 ? `, ${money(tip)} of it tip` : ""}` }];
    }),
    ...rows(deposits).map((a): ActivityItem => ({ id: `s${a.id}`, at: a.created_at, key: "deposits", title: "Deposit taken", detail: `${visit(a)}. ${money(Number(a.deposit_amount ?? 0))}` })),
    ...((brief.data ?? []) as { id: number; status: string; created_at: string }[]).map((m): ActivityItem => ({ id: `b${m.id}`, at: m.created_at, key: "daily_brief", title: "Daily Brief", detail: m.status === "sent" ? "Emailed to you" : "Couldn't be delivered", bad: m.status !== "sent" })),
    ...((settings.data ?? []) as { id: number; action: string; detail: Record<string, unknown>; created_at: string }[])
      .filter((s) => only !== "commission" || s.detail?.feature === "Staff commission")
      .map((s): ActivityItem => ({
        id: `x${s.id}`, at: s.created_at, key: "settings",
        title: s.action === "feature_on" ? `${s.detail?.feature} turned on` : s.action === "feature_off" ? `${s.detail?.feature} turned off` : s.action === "deposit_changed" ? "Deposit setting changed" : s.action === "tips_changed" ? "Tip buttons changed" : "You checked your automatic messages",
        detail: s.action === "deposit_changed" ? `Clients pay: ${s.detail?.clients_pay}` : s.action === "tips_changed" ? String(s.detail?.buttons ?? "") : "",
      })),
  ];
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200);
}
