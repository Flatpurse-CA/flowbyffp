/**
 * The exact words Flow sends to clients. The engine sends these and the
 * "here's every message that's on" preview shows them, so they can't drift apart.
 */
const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

export const MESSAGES = {
  noshow: (v: { name: string; shop: string; service: string }) => ({
    subject: `We missed you at ${v.shop}`,
    text: `Hi ${firstName(v.name)}, we missed you at ${v.shop} today. Want to pick another time for your ${v.service}? Book here:`,
    cta: "Rebook now",
  }),
  noshowFollowUp: (v: { name: string; shop: string; service: string }) => ({
    subject: `Still want to rebook at ${v.shop}?`,
    text: `Hi ${firstName(v.name)}, just checking in. ${v.shop} still has times open for your ${v.service}:`,
    cta: "Pick a time",
  }),
  filler: (v: { name: string; shop: string; service: string; when: string }) => ({
    subject: `A spot just opened at ${v.shop}`,
    text: `Hi ${firstName(v.name)}, a ${v.service} spot just opened at ${v.shop} for ${v.when.replace(/\.$/, "")}. First to book gets it:`,
    cta: "Grab this spot",
  }),
  rebooking: (v: { name: string; shop: string; days: number }) => ({
    subject: `Time for your next visit at ${v.shop}?`,
    text: `Hi ${firstName(v.name)}, it's been about ${v.days} days since your last visit to ${v.shop}. Ready to book your next one?`,
    cta: "Book my next visit",
  }),
  winback: (v: { name: string; shop: string; pct: number }) => ({
    subject: `We miss you at ${v.shop}`,
    text: v.pct > 0
      ? `Hi ${firstName(v.name)}, it's been a while since we saw you at ${v.shop}. Come back in the next 14 days and get ${v.pct}% off your visit, applied automatically:`
      : `Hi ${firstName(v.name)}, it's been a while since we saw you at ${v.shop}. We'd love to have you back. Book a time that works for you:`,
    cta: "Book a visit",
  }),
  birthday: (v: { name: string; shop: string; pct: number }) => ({
    subject: `Happy early birthday from ${v.shop}`,
    text: v.pct > 0
      ? `Happy early birthday, ${firstName(v.name)}! Enjoy ${v.pct}% off at ${v.shop} this month, applied automatically when you book:`
      : `Happy early birthday, ${firstName(v.name)}! Everyone at ${v.shop} hopes it's a great one. Treat yourself to a visit:`,
    cta: "Book a treat",
  }),
};

export const reminder2hText = (v: { name: string; shop: string; service: string; time: string; phone: string | null }) =>
  `Hi ${firstName(v.name)}, see you at ${v.time} today at ${v.shop} for your ${v.service}.${v.phone ? ` Need to change it? Call ${v.phone}.` : ""}`;

export const reviewText = (v: { name: string; shop: string; url: string }) =>
  `Hi ${firstName(v.name)}, thanks for visiting ${v.shop}. Got a minute to leave a review? ${v.url}\nReply STOP to opt out.`;
