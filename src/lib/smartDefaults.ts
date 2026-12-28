import type { PlanFeature } from "@/lib/planAccess";
import { MESSAGES, reminder2hText, reviewText } from "@/lib/autopilot/messages";

/**
 * Smart defaults: everything Flow switches on for a new salon. One list feeds
 * onboarding ("Here's what Flow will do for you"), the message preview, the
 * settings toggles and the 30-day "did they keep it" report.
 */
export type DefaultKey =
  | "noshow" | "filler" | "winback" | "rebooking" | "reminder_24h" | "reminder_2h"
  | "deposits" | "pay_qr" | "pay_link" | "interac" | "tips" | "book_next"
  | "daily_brief" | "reviews" | "commission";

/** The shop columns the defaults live in. */
export type DefaultsRow = {
  noshow_recovery_enabled: boolean | null; filler_enabled: boolean | null; winback_enabled: boolean | null; reminders_enabled: boolean | null;
  reminder_24h_enabled: boolean | null; reminder_2h_enabled: boolean | null;
  deposit_mode: string | null; deposit_value: number | string | null; deposit_rule: string | null; deposit_over_minutes: number | null;
  checkout_qr_enabled: boolean | null; checkout_link_enabled: boolean | null; interac_enabled: boolean | null; tips_enabled: boolean | null; tip_presets: number[] | null;
  book_next_enabled: boolean | null; review_request_enabled: boolean | null; review_delay_hours: number | null;
  default_commission_type: string | null; notification_prefs: Record<string, boolean> | null; winback_offer_pct: number | string | null;
};
export const DEFAULTS_COLUMNS = "noshow_recovery_enabled, filler_enabled, winback_enabled, reminders_enabled, reminder_24h_enabled, reminder_2h_enabled, deposit_mode, deposit_value, deposit_rule, deposit_over_minutes, checkout_qr_enabled, checkout_link_enabled, interac_enabled, tips_enabled, tip_presets, book_next_enabled, review_request_enabled, review_delay_hours, default_commission_type, notification_prefs, winback_offer_pct";

export type PreviewContext = { shop: string; service: string; price: number; phone: string | null; link: string; offerPct: number };
export type MessagePreview = { to: "client" | "you"; via: string; when: string; text: string };

export type SmartDefault = {
  key: DefaultKey;
  title: string;
  /** One plain line: what Flow does. */
  line: string;
  /** Where to switch it off later, in the app's own words. */
  where: string;
  href: string;
  group: "Clients who go quiet" | "Before and after a visit" | "Getting paid" | "Running the shop";
  feature?: PlanFeature;
  isOn: (s: DefaultsRow) => boolean;
  patch: (on: boolean, s: DefaultsRow) => Record<string, unknown>;
  /** Set for everything that sends a message on its own. */
  preview?: (c: PreviewContext, s: DefaultsRow) => MessagePreview;
};

const flag = (col: keyof DefaultsRow) => ({
  isOn: (s: DefaultsRow) => s[col] === true,
  patch: (on: boolean) => ({ [col]: on }),
});
const client = "Marcus";
const tab = (t: string) => `/dashboard/settings?tab=${encodeURIComponent(t)}`;

export const SMART_DEFAULTS: SmartDefault[] = [
  {
    key: "noshow", group: "Clients who go quiet", title: "No-Show Recovery", feature: "noshow_recovery",
    line: "Messages a client an hour after a missed visit so they can rebook.",
    where: "Settings, AutoPilot", href: tab("AutoPilot"), ...flag("noshow_recovery_enabled"),
    preview: (c) => ({ to: "client", via: "Text and email", when: "1 hour after the missed visit", text: `${MESSAGES.noshow({ name: client, shop: c.shop, service: c.service }).text} ${c.link}` }),
  },
  {
    key: "filler", group: "Clients who go quiet", title: "Last-Minute Slot Filler", feature: "autopilot",
    line: "Offers a cancelled spot to clients who are due a visit.",
    where: "Settings, AutoPilot", href: tab("AutoPilot"), ...flag("filler_enabled"),
    preview: (c) => ({ to: "client", via: "Text and email", when: "When a spot in the next 48 hours opens up", text: `${MESSAGES.filler({ name: client, shop: c.shop, service: c.service, when: "Fri 2:30 p.m." }).text} ${c.link}` }),
  },
  {
    key: "winback", group: "Clients who go quiet", title: "30-Day Win-Back", feature: "autopilot",
    line: "Invites back clients who haven't visited in 30 days.",
    where: "Settings, AutoPilot", href: tab("AutoPilot"), ...flag("winback_enabled"),
    preview: (c) => ({ to: "client", via: "Text and email", when: "30 days after their last visit", text: `${MESSAGES.winback({ name: client, shop: c.shop, pct: c.offerPct }).text} ${c.link}` }),
  },
  {
    key: "rebooking", group: "Clients who go quiet", title: "Rebooking reminders", feature: "autopilot",
    line: "Nudges regulars when they're due, based on how often they come.",
    where: "Settings, AutoPilot", href: tab("AutoPilot"), ...flag("reminders_enabled"),
    preview: (c) => ({ to: "client", via: "Text and email", when: "When a regular is due their next visit", text: `${MESSAGES.rebooking({ name: client, shop: c.shop, days: 28 }).text} ${c.link}` }),
  },
  {
    key: "reminder_24h", group: "Before and after a visit", title: "Reminder the day before",
    line: "Emails clients 24 hours before their appointment.",
    where: "Settings, Notifications", href: tab("Notifications"), ...flag("reminder_24h_enabled"),
    preview: (c) => ({ to: "client", via: "Email", when: "24 hours before the visit", text: `Reminder for your ${c.service} at ${c.shop}, with the time and your address.` }),
  },
  {
    key: "reminder_2h", group: "Before and after a visit", title: "Reminder 2 hours before",
    line: "Texts clients 2 hours before their appointment.",
    where: "Settings, Notifications", href: tab("Notifications"), ...flag("reminder_2h_enabled"),
    preview: (c) => ({ to: "client", via: "Text", when: "2 hours before the visit", text: reminder2hText({ name: client, shop: c.shop, service: c.service, time: "2:30 p.m.", phone: c.phone }) }),
  },
  {
    key: "reviews", group: "Before and after a visit", title: "Review requests",
    line: "Asks for a review 2 hours after each completed visit.",
    where: "Settings, Notifications", href: tab("Notifications"), ...flag("review_request_enabled"),
    preview: (c, s) => ({ to: "client", via: "Email, or text if there's no email", when: `${s.review_delay_hours ?? 2} hours after a completed visit`, text: reviewText({ name: client, shop: c.shop, url: c.link }) }),
  },
  {
    key: "deposits", group: "Getting paid", title: "Deposits",
    line: "Takes a deposit from new clients and for services over an hour.",
    where: "Settings, Payments", href: tab("Payments"),
    isOn: (s) => s.deposit_mode !== "none",
    // Off means no deposit and nothing to pay until the visit.
    patch: (on, s) => on
      ? { deposit_mode: s.deposit_mode && s.deposit_mode !== "none" ? s.deposit_mode : "percent", deposit_value: Number(s.deposit_value) > 0 ? Number(s.deposit_value) : 20, deposit_rule: s.deposit_mode === "none" ? "smart" : s.deposit_rule ?? "smart" }
      : { deposit_mode: "none", full_price_online: false },
  },
  {
    key: "pay_qr", group: "Getting paid", title: "Pay by QR code",
    line: "Clients scan a code at the chair and pay on their phone.",
    where: "Settings, Payments", href: tab("Payments"), ...flag("checkout_qr_enabled"),
  },
  {
    key: "pay_link", group: "Getting paid", title: "Pay by text link",
    line: "Texts the bill so clients can pay without waiting.",
    where: "Settings, Payments", href: tab("Payments"), ...flag("checkout_link_enabled"),
  },
  {
    key: "interac", group: "Getting paid", title: "Interac on your card reader",
    line: "Takes debit for 15¢ a payment on a card reader.",
    where: "Settings, Payments", href: tab("Payments"), ...flag("interac_enabled"),
  },
  {
    key: "tips", group: "Getting paid", title: "Tip prompt",
    line: "Clients pick 15%, 18%, 20% or their own tip.",
    where: "Settings, Payments", href: tab("Payments"), ...flag("tips_enabled"),
  },
  {
    key: "book_next", group: "Running the shop", title: "Book the next visit",
    line: "Offers the next visit at every checkout, on the date that client usually returns.",
    where: "Settings, Bookings", href: tab("Bookings"), ...flag("book_next_enabled"),
  },
  {
    key: "daily_brief", group: "Running the shop", title: "Daily Brief", feature: "daily_brief",
    line: "Emails you the day's plan at 7 every morning.",
    where: "Settings, Notifications", href: tab("Notifications"),
    isOn: (s) => (s.notification_prefs ?? {}).daily_brief !== false,
    patch: (on, s) => ({ notification_prefs: { ...(s.notification_prefs ?? {}), daily_brief: on } }),
    preview: (c) => ({ to: "you", via: "Email", when: "Every day at 7 a.m.", text: `Good morning. Today at ${c.shop}: your bookings, who needs a follow-up and what AutoPilot brought back.` }),
  },
  {
    key: "commission", group: "Running the shop", title: "Staff commission",
    line: "Sets new team members to a flat rate per service. You fill in the amount.",
    where: "Team, Staff profile", href: "/dashboard/team",
    isOn: (s) => s.default_commission_type === "flat",
    patch: (on) => ({ default_commission_type: on ? "flat" : "percent" }),
  },
];

export const defaultByKey = (k: string) => SMART_DEFAULTS.find((d) => d.key === k);
export const DEFAULT_GROUPS = [...new Set(SMART_DEFAULTS.map((d) => d.group))];

/** Every default with its state in one shop, safe to store as JSON. */
export const defaultsState = (s: DefaultsRow) => Object.fromEntries(SMART_DEFAULTS.map((d) => [d.key, d.isOn(s)])) as Record<DefaultKey, boolean>;

/** Columns to write for a set of choices. Later patches see the earlier ones, so shared columns merge. */
export function patchFor(choices: Partial<Record<DefaultKey, boolean>>, s: DefaultsRow): Record<string, unknown> {
  let row = { ...s } as DefaultsRow;
  const out: Record<string, unknown> = {};
  for (const d of SMART_DEFAULTS) {
    const on = choices[d.key];
    if (on === undefined) continue;
    const p = d.patch(on, row);
    Object.assign(out, p);
    row = { ...row, ...p } as DefaultsRow;
  }
  return out;
}

/** Only the columns above, for handing to a client component. */
export const pickDefaults = (s: DefaultsRow) => Object.fromEntries(DEFAULTS_COLUMNS.split(", ").map((c) => [c, s[c as keyof DefaultsRow] ?? null])) as unknown as DefaultsRow;
