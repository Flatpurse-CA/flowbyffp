import { Resend } from "resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { logMessage, type MessageLogEntry } from "@/lib/messageLog";
import { unsubscribeUrl } from "@/lib/unsubscribe";

const FROM = process.env.RESEND_FROM_EMAIL ?? "FlatPurse Flow <onboarding@resend.dev>";
// Founder emails (Spec 4B): "George from Flow" on mail.flatpurse.com, replies go to George.
// Must be on a domain verified in Resend (flow.flatpurse.com). mail.flatpurse.com
// was never verified, so every founder email failed until Dec 2026.
const FOUNDER_FROM = `George from Flow <george@${(FROM.match(/@([^>\s]+)/)?.[1]) ?? "flow.flatpurse.com"}>`;
const FOUNDER_REPLY_TO = process.env.RESEND_FOUNDER_REPLY_TO ?? "george@flatpurse.com";

function client(): Resend | null {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  return new Resend(key);
}

// Never throws — callers destructure `{ error }` the same way the Resend SDK
// itself responds, whether the failure is a missing API key or a real send error.
async function send(payload: { to: string; subject: string; html: string; attachments?: { filename: string; content: string; contentType?: string }[]; from?: string; replyTo?: string; log?: { shopId?: string | null; kind?: string; audience?: MessageLogEntry["audience"] } }) {
  const c = client();
  if (!c) {
    return {
      data: null,
      error: { name: "config_error", message: "RESEND_API_KEY is not set, add it to .env.local (or the deployment's env vars) before sending email." },
    };
  }
  const { log, ...msg } = payload;
  const res = await c.emails.send({ ...msg, from: msg.from ?? FROM });
  await logMessage({
    shopId: log?.shopId, channel: "email", audience: log?.audience ?? "system", kind: log?.kind,
    recipient: msg.to, subject: msg.subject, status: res.error ? "failed" : "sent",
    providerId: res.data?.id ?? null, error: res.error?.message ?? null,
  });
  return res;
}

function icsEscape(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/,/g, "\\,").replace(/;/g, "\\;").replace(/\n/g, "\\n");
}

function icsDate(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}

function buildBookingIcs(input: { appointmentId: string; shopName: string; serviceName: string; startsAt: string; durationMinutes: number; location: string }) {
  const start = new Date(input.startsAt);
  const end = new Date(start.getTime() + input.durationMinutes * 60000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//FlatPurse Flow//Booking//EN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${input.appointmentId}@flow.flatpurse.com`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(`${input.serviceName} at ${input.shopName}`)}`,
    ...(input.location ? [`LOCATION:${icsEscape(input.location)}`] : []),
    `DESCRIPTION:${icsEscape(`Booking with ${input.shopName}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n");
}

export async function sendEmail({
  to,
  subject,
  html,
}: {
  to: string;
  subject: string;
  html: string;
}) {
  return send({ to, subject, html });
}

// ─── Editable transactional templates ──────────────────────────────────────
//
// Every email below has its subject/heading/body/CTA button text stored in
// the `email_templates` table (migration 0041) and editable from
// /admin/email-templates. The actual data (dates, addresses, codes, links)
// and every CTA's destination URL stay code-driven — those are either
// security-sensitive (password reset/invite links) or computed per-send, not
// something an admin should be able to retype. `{{token}}` placeholders in
// the stored copy are filled in from `vars` at send time.
//
// DEFAULT_TEMPLATES mirrors the migration's seed data exactly, so a missing
// row (fresh DB, or the table temporarily unreachable) falls back to the same
// copy that shipped originally instead of sending a broken/empty email.

export type EmailTemplateKey =
  | "otp" | "password_reset" | "staff_invite" | "booking_request_received"
  | "welcome" | "password_changed" | "booking_confirmed" | "booking_declined"
  | "booking_cancelled" | "booking_rescheduled" | "appointment_reminder"
  | "no_show" | "review_request" | "new_booking_alert" | "staff_activated"
  | "shop_setup_reminder" | "verify_nudge" | "owner_welcome" | "setup_resume"
  | "booking_page_steps" | "booking_link_live" | "staff_invite_reminder"
  | "verify_nudge_2" | "verify_nudge_3" | "setup_resume_2" | "setup_resume_3"
  | "card_nudge_1" | "card_nudge_2" | "card_nudge_3" | "trial_started"
  | "import_nudge" | "first_booking_nudge" | "subscription_cancelled";

export type EmailTemplateContent = { subject: string; heading: string; body: string; cta_label: string | null };

export const EMAIL_TEMPLATE_INFO: Record<EmailTemplateKey, { label: string; description: string; tokens: string[]; hasCta: boolean }> = {
  otp:                       { label: "Verification code",         description: "Sent during signup with the 6-digit sign-in code.",              tokens: ["firstName", "code"],                              hasCta: false },
  password_reset:            { label: "Forgot / reset password",   description: "Sent when someone requests a password reset link.",              tokens: [],                                                  hasCta: true  },
  staff_invite:              { label: "Staff invite",               description: "Sent to a new team member when the owner invites them.",         tokens: ["shopName"],                                        hasCta: true  },
  booking_request_received:  { label: "Booking request received",  description: "Sent to the client right after they request a booking.",         tokens: ["serviceName", "stylistLine", "shopName"],          hasCta: false },
  welcome:                   { label: "Welcome",                    description: "Sent after signup finishes, to owners and customers alike.",     tokens: ["firstName"],                                       hasCta: false },
  password_changed:          { label: "Password changed",          description: "Sent right after a password change, as a security notice.",      tokens: ["firstName"],                                       hasCta: false },
  booking_confirmed:         { label: "Booking confirmed",         description: "Sent to the client when the shop confirms their booking.",       tokens: ["serviceName", "stylistLine", "shopName"],          hasCta: false },
  booking_declined:          { label: "Booking declined",          description: "Sent when the shop declines a still-pending booking request.",   tokens: ["shopName", "serviceName", "when"],                 hasCta: false },
  booking_cancelled:         { label: "Booking cancelled",         description: "Sent when a confirmed booking is cancelled, by shop or client.", tokens: ["serviceName", "shopName", "when", "cancelledBySuffix"], hasCta: false },
  booking_rescheduled:       { label: "Booking rescheduled",       description: "Sent to the client when the shop moves their appointment.",       tokens: ["serviceName", "stylistLine", "shopName"],          hasCta: false },
  appointment_reminder:      { label: "Appointment reminder",      description: "Sent ~24h before a confirmed appointment.",                       tokens: ["serviceName", "stylistLine", "shopName"],          hasCta: false },
  no_show:                   { label: "No-show notice",            description: "Sent to the client when the shop marks them as a no-show.",       tokens: ["serviceName", "shopName", "when"],                 hasCta: false },
  review_request:            { label: "Review request",            description: "Sent to the client after their appointment is completed.",        tokens: ["shopName"],                                        hasCta: true  },
  new_booking_alert:         { label: "New booking alert",         description: "Sent to the shop owner whenever a client books online.",          tokens: ["clientName", "serviceName", "stylistLine"],        hasCta: true  },
  staff_activated:           { label: "Staff account activated",   description: "Sent to a staff member after they set their password.",           tokens: ["firstName", "shopName"],                           hasCta: false },
  shop_setup_reminder:       { label: "Finish shop setup reminder", description: "Sent from admin to owners who signed up but never created their shop.", tokens: ["firstName"],                                  hasCta: true  },
  verify_nudge:              { label: "E0b: Not verified yet",      description: "From George, 1 hour and 24 hours after signup if the email is still not verified.", tokens: ["firstName", "businessName"], hasCta: true },
  owner_welcome:             { label: "E1: Owner welcome",          description: "From George, right after an owner verifies their email.",          tokens: ["firstName", "businessName"],                        hasCta: true  },
  setup_resume:              { label: "E2: Setup not finished",     description: "From George, 1 hour after verifying if onboarding is unfinished.", tokens: ["firstName", "stepNumber", "totalSteps", "stepName"], hasCta: true },
  booking_page_steps:        { label: "E3a: Day 1, setup not done", description: "From George, day 1 if services or the booking link are missing.", tokens: ["firstName", "businessName", "vertical"],           hasCta: true  },
  booking_link_live:         { label: "E3b: Day 1, setup done",     description: "From George, day 1 once the booking page is live.",                tokens: ["firstName", "bookingUrl"],                          hasCta: true  },
  staff_invite_reminder:     { label: "Staff invite not accepted",  description: "To the owner, 2 days after a staff invite is still not accepted.", tokens: ["staffName", "shopName"],                          hasCta: true  },
  verify_nudge_2:            { label: "E0b-2: Not verified, day 1", description: "From George, 1 day after signup if the email is still not verified.", tokens: ["firstName", "businessName"], hasCta: true },
  verify_nudge_3:            { label: "E0b-3: Not verified, day 3", description: "From George, last reminder 3 days after signup.",                    tokens: ["firstName", "businessName"], hasCta: true },
  setup_resume_2:            { label: "E2-2: Setup not finished, day 2", description: "From George, 2 days after verifying if setup is unfinished.",   tokens: ["firstName", "businessName"], hasCta: true },
  setup_resume_3:            { label: "E2-3: Setup not finished, day 3", description: "From George, last setup reminder 3 days after verifying.",       tokens: ["firstName", "businessName"], hasCta: true },
  card_nudge_1:              { label: "C1: No card, 2 hours",       description: "From George, 2 hours after setup if the trial hasn't started.",    tokens: ["firstName", "businessName"], hasCta: true },
  card_nudge_2:              { label: "C2: No card, day 1",         description: "From George, 1 day after setup if the trial hasn't started.",      tokens: ["firstName", "businessName"], hasCta: true },
  card_nudge_3:              { label: "C3: No card, day 3",         description: "From George, last trial reminder 3 days after setup.",             tokens: ["firstName", "businessName"], hasCta: true },
  trial_started:             { label: "Trial started",              description: "From George, right after the card is added and the trial starts.", tokens: ["firstName", "businessName", "chargeDate", "planName", "bookingUrl"], hasCta: true },
  import_nudge:              { label: "T2: Clients not imported",   description: "From George, trial day 2, for shops switching apps with no clients in Flow.", tokens: ["firstName", "platform"], hasCta: true },
  first_booking_nudge:       { label: "T3: No bookings yet",        description: "From George, trial day 3 if the shop has no bookings yet.",        tokens: ["firstName", "businessName", "bookingUrl"], hasCta: true },
  subscription_cancelled:    { label: "Plan cancelled",             description: "From George, when a shop's subscription ends.",                    tokens: ["firstName", "businessName"], hasCta: false },
};

/** Spec 4B: founder emails are plain-text style from George, so they read like a personal note. */
const FOUNDER_KEYS: EmailTemplateKey[] = [
  "verify_nudge", "verify_nudge_2", "verify_nudge_3", "owner_welcome", "setup_resume", "setup_resume_2", "setup_resume_3",
  "booking_page_steps", "booking_link_live", "card_nudge_1", "card_nudge_2", "card_nudge_3", "trial_started",
  "import_nudge", "first_booking_nudge", "subscription_cancelled",
];
const SIGNATURE = "George\nFounder, FlatPurse Flow";

const DEFAULT_TEMPLATES: Record<EmailTemplateKey, EmailTemplateContent> = {
  otp: {
    subject: "Your Flow code: {{code}}",
    heading: "Hi {{firstName}},",
    body: "Here's your code to finish creating your Flow account:",
    cta_label: null,
  },
  password_reset: {
    subject: "Reset your FlatPurse Flow password",
    heading: "Reset your password",
    body: "We got a request to reset your password. Click below to choose a new one.",
    cta_label: "Reset password",
  },
  staff_invite: {
    subject: "You've been invited to join {{shopName}} on FlatPurse Flow",
    heading: "You're invited to join {{shopName}}",
    body: "Your shop has added you as a team member on FlatPurse Flow. Set your password to get access to your bookings.",
    cta_label: "Set your password",
  },
  booking_request_received: {
    subject: "Booking request received: {{shopName}}",
    heading: "Your booking request is in",
    body: "{{serviceName}}{{stylistLine}} at {{shopName}}.\n\nThe shop will confirm shortly. You can view or cancel this booking anytime from your account.",
    cta_label: null,
  },
  welcome: {
    subject: "Welcome to FlatPurse Flow",
    heading: "Hi {{firstName}}, you're in",
    body: "Your account is set up and ready to go. Glad to have you on FlatPurse Flow.",
    cta_label: null,
  },
  password_changed: {
    subject: "Your FlatPurse Flow password was changed",
    heading: "Hi {{firstName}},",
    body: "Your password was just changed. If this was you, no action is needed.",
    cta_label: null,
  },
  booking_confirmed: {
    subject: "Booking confirmed: {{shopName}}",
    heading: "Your booking is confirmed",
    body: "{{serviceName}}{{stylistLine}} at {{shopName}}.",
    cta_label: null,
  },
  booking_declined: {
    subject: "Your booking request at {{shopName}} was declined",
    heading: "Booking request declined",
    body: "{{shopName}} wasn't able to take your {{serviceName}} request for {{when}}.\n\nYou can pick another time from their booking page.",
    cta_label: null,
  },
  booking_cancelled: {
    subject: "Your appointment at {{shopName}} was cancelled",
    heading: "Appointment cancelled",
    body: "Your {{serviceName}} appointment at {{shopName}} on {{when}} has been cancelled{{cancelledBySuffix}}.\n\nYou can book a new time anytime from their booking page.",
    cta_label: null,
  },
  booking_rescheduled: {
    subject: "Your booking at {{shopName}} was moved",
    heading: "Your booking was rescheduled",
    body: "{{serviceName}}{{stylistLine}} at {{shopName}} has a new time.",
    cta_label: null,
  },
  appointment_reminder: {
    subject: "Reminder: {{serviceName}} tomorrow at {{shopName}}",
    heading: "See you tomorrow",
    body: "Reminder for your {{serviceName}}{{stylistLine}} at {{shopName}}.",
    cta_label: null,
  },
  no_show: {
    subject: "We missed you at {{shopName}}",
    heading: "Sorry we missed you",
    body: "You were booked in for {{serviceName}} at {{shopName}} on {{when}}, but the shop marked it as a no-show.\n\nIf this was a mistake, reach out to the shop directly. Otherwise, feel free to book again anytime.",
    cta_label: null,
  },
  review_request: {
    subject: "How was your visit to {{shopName}}?",
    heading: "How did it go?",
    body: "Thanks for visiting {{shopName}}. Got a minute to leave a review? It helps the shop a lot.",
    cta_label: "Leave a review",
  },
  new_booking_alert: {
    subject: "New booking: {{clientName}}, {{serviceName}}",
    heading: "New booking request",
    body: "{{clientName}} requested {{serviceName}}{{stylistLine}}.",
    cta_label: "View in dashboard",
  },
  staff_activated: {
    subject: "You're all set at {{shopName}}",
    heading: "Hi {{firstName}}, you're in",
    body: "Your account is active. You can now log in and see your bookings at {{shopName}}.",
    cta_label: null,
  },
  shop_setup_reminder: {
    subject: "Your shop on FlatPurse Flow is almost ready",
    heading: "Hi {{firstName}}, let's finish your shop",
    body: "You created a FlatPurse Flow account but haven't set up your shop yet. It only takes a couple of minutes: add your shop details, pick a plan, and your booking page goes live.\n\nLog in with the email and password you signed up with and you'll go straight to setup.",
    cta_label: "Finish setting up",
  },
  verify_nudge: {
    subject: "You're one step from your booking page",
    heading: "Hi {{firstName}},",
    body: "You started setting up Flow for {{businessName}} and stopped just before the end. Everything you entered is saved.\n\nTap below and we'll send you a fresh code. It takes about a minute.",
    cta_label: "Finish signing up",
  },
  verify_nudge_2: {
    subject: "Your Flow account is still waiting",
    heading: "Hi {{firstName}},",
    body: "Your account for {{businessName}} is set up but not confirmed yet, so your booking page can't go live.\n\nIf the code never arrived, check your spam or promotions folder, or tap below and we'll send a new one.\n\nIf something didn't work, just reply. I read every email.",
    cta_label: "Send me a new code",
  },
  verify_nudge_3: {
    subject: "Should I keep your account open?",
    heading: "Hi {{firstName}},",
    body: "This is my last nudge about finishing your Flow signup for {{businessName}}.\n\nIf now isn't the right time, no problem. If you got stuck, reply and tell me where. I'll fix it, or set it up with you over a quick call.\n\nWhen you're ready, you're one tap away.",
    cta_label: "Finish signing up",
  },
  owner_welcome: {
    subject: "Welcome to Flow, {{firstName}}",
    heading: "Hi {{firstName}},",
    body: "I'm George, founder of FlatPurse Flow. Thank you for trusting us with {{businessName}}.\n\nFlow does three things for you:\n- Takes your bookings and payments, day and night.\n- Follows up on no-shows and quiet clients for you.\n- Tells you every morning what's happening in your business.\n\nNext, finish your setup. It takes about 5 minutes, and then your booking page is ready.\n\nReply to this email any time. It comes straight to me.",
    cta_label: "Finish my setup",
  },
  setup_resume: {
    subject: "Pick up where you left off",
    heading: "Hi {{firstName}},",
    body: "You're signed in, but {{businessName}} isn't set up yet. Everything you've entered so far is saved.\n\nThe rest takes about 5 minutes: your services, your hours and your booking link. Then clients can book you any time.",
    cta_label: "Finish my setup",
  },
  booking_page_steps: {
    subject: "Your booking page is 5 minutes away",
    heading: "Hi {{firstName}},",
    body: "Once your setup is done, clients can book {{businessName}} around the clock, even at 11 pm when you're off.\n\nWe've already suggested the most common {{vertical}} services. Keep the ones that fit, set your hours, and you're live.",
    cta_label: "Finish my setup",
  },
  setup_resume_2: {
    subject: "Is something in the way?",
    heading: "Hi {{firstName}},",
    body: "You signed up for Flow two days ago and haven't finished setting up {{businessName}}.\n\nIf you're switching from another app and worried about your client list, don't be. Send it to us and we'll move it over for you.\n\nIf something else is stopping you, reply and tell me. I'll help you get it done.",
    cta_label: "Finish my setup",
  },
  setup_resume_3: {
    subject: "Last note from me",
    heading: "Hi {{firstName}},",
    body: "This is the last reminder I'll send about setting up {{businessName}}.\n\nYour account stays open, so you can finish any time. If you'd like a hand, reply with a time that suits you and I'll walk you through it on a call. It takes about 15 minutes.",
    cta_label: "Finish my setup",
  },
  card_nudge_1: {
    subject: "One step left: start your free trial",
    heading: "Hi {{firstName}},",
    body: "{{businessName}} is set up. Add a card to start your 14-day free trial of Pro+ and switch your booking page on.\n\nNothing is charged today. Your first charge is at the end of the trial, and if you cancel before then you pay nothing.",
    cta_label: "Start my free trial",
  },
  card_nudge_2: {
    subject: "Your booking page is ready to go live",
    heading: "Hi {{firstName}},",
    body: "Everything for {{businessName}} is in place. The only thing left is starting your trial.\n\nFor 14 days you get everything in Pro+, including AutoPilot, which follows up on no-shows and brings quiet clients back. Nothing is charged until day 14.",
    cta_label: "Start my free trial",
  },
  card_nudge_3: {
    subject: "Before I stop reminding you",
    heading: "Hi {{firstName}},",
    body: "This is my last reminder about starting your trial for {{businessName}}.\n\nIf adding a card is what's holding you back, that's fair. We ask for it so your trial runs without a break, and nothing is charged before day 14. You can cancel from Settings in a couple of taps.\n\nIf you have a question first, just reply.",
    cta_label: "Start my free trial",
  },
  trial_started: {
    subject: "Your free trial has started",
    heading: "Hi {{firstName}},",
    body: "Your 14-day trial of Pro+ for {{businessName}} is on, with every feature switched on.\n\nYour first charge is on {{chargeDate}}, on the {{planName}} plan. We'll remind you 3 days before. Cancel any time before then and you pay nothing.\n\nThree things to do this week:\n- Share your booking link: {{bookingUrl}}\n- Bring your clients over, or send us the file and we'll do it\n- Turn on AutoPilot, so no-shows and quiet clients hear from you automatically",
    cta_label: "Open my dashboard",
  },
  booking_link_live: {
    subject: "Your booking link is live. Here's where to put it",
    heading: "Hi {{firstName}},",
    body: "Your booking page: {{bookingUrl}}\n\nPut it in these 3 places today:\n- Your Instagram bio\n- Your Google Business Profile\n- Your text replies to clients (\"Book here any time: {{bookingUrl}}\")",
    cta_label: "Open my booking page",
  },
  import_nudge: {
    subject: "Want us to move your clients over?",
    heading: "Hi {{firstName}},",
    body: "You mentioned you're coming from {{platform}}. Your client list isn't in Flow yet, and AutoPilot needs it to start rebooking people.\n\nTwo ways to do it:\n- Export your list from {{platform}} and upload it. Flow reads it in a few minutes.\n- Or email the file to support@flatpurse.com and we'll bring it in for you.",
    cta_label: "Import my clients",
  },
  first_booking_nudge: {
    subject: "How to get your first online booking",
    heading: "Hi {{firstName}},",
    body: "{{businessName}} doesn't have an online booking yet. That's normal in the first week. Clients just need to see your link.\n\nYour link: {{bookingUrl}}\n\nThe quickest win: next time a client messages you to book, send the link instead of going back and forth. Then add it to your Instagram bio and Google Business Profile.",
    cta_label: "Open my booking page",
  },
  subscription_cancelled: {
    subject: "Your Flow plan has been cancelled",
    heading: "Hi {{firstName}},",
    body: "Your plan for {{businessName}} is cancelled and you won't be charged again. Your data stays safe, so if you come back everything will be where you left it.\n\nCould I ask one thing? What made you leave? Just reply. It helps us decide what to fix next.",
    cta_label: null,
  },
  staff_invite_reminder: {
    subject: "{{staffName}} hasn't joined yet",
    heading: "{{staffName}} hasn't joined {{shopName}} yet",
    body: "You invited {{staffName}} 2 days ago and they haven't set up their account. You can resend the invite from your Team page.",
    cta_label: "Open Team",
  },
};

export async function getEmailTemplate(key: EmailTemplateKey): Promise<EmailTemplateContent> {
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("email_templates").select("subject, heading, body, cta_label").eq("key", key).maybeSingle();
    if (data) return data as EmailTemplateContent;
  } catch {
    // Falls through to the shipped default — e.g. before migration 0041 has been applied.
  }
  return DEFAULT_TEMPLATES[key];
}

export function getDefaultEmailTemplate(key: EmailTemplateKey): EmailTemplateContent {
  return DEFAULT_TEMPLATES[key];
}

function fillText(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Stored template bodies are plain text (escaped on render, never raw HTML) —
// a blank line starts a new paragraph, matching how the copy reads in the
// admin's plain textarea.
function paragraphsHtml(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => `<p style="color: #444; font-size: 14px; line-height: 1.6; margin: 0 0 12px;">${escapeHtml(p)}</p>`)
    .join("");
}

function ctaHtml(label: string | null | undefined, url: string | undefined): string {
  if (!label || !url) return "";
  return `
    <p style="margin: 28px 0;">
      <a href="${url}" style="background: #6d28d9; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 14px;">
        ${escapeHtml(label)}
      </a>
    </p>`;
}

function renderShell(input: { heading: string; bodyHtml: string; extraHtml?: string; ctaHtml?: string; footerHtml?: string }) {
  return `
    <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
      <h1 style="font-size: 20px;">${escapeHtml(input.heading)}</h1>
      ${input.bodyHtml}
      ${input.extraHtml ?? ""}
      ${input.ctaHtml ?? ""}
      ${input.footerHtml ?? ""}
    </div>
  `;
}

function renderFounder(heading: string, body: string, ctaLabel: string | null, ctaUrl?: string) {
  const p = (t: string) => `<p style="color: #222; font-size: 15px; line-height: 1.6; margin: 0 0 14px; white-space: pre-line;">${escapeHtml(t)}</p>`;
  const paras = [heading, ...body.split(/\n\s*\n/)].map(s => s.trim()).filter(Boolean).map(p).join("");
  const cta = ctaLabel && ctaUrl ? `<p style="margin: 0 0 14px;"><a href="${ctaUrl}" style="color: #6d28d9; font-weight: 600;">${escapeHtml(ctaLabel)}</a></p>` : "";
  return `<div style="font-family: -apple-system, Helvetica, Arial, sans-serif; max-width: 520px;">${paras}${cta}${p(SIGNATURE)}</div>`;
}

async function renderTemplate(key: EmailTemplateKey, vars: Record<string, string>, opts: { ctaUrl?: string; extraHtml?: string; footerHtml?: string } = {}) {
  const t = await getEmailTemplate(key);
  if (FOUNDER_KEYS.includes(key)) {
    const label = t.cta_label?.trim() || DEFAULT_TEMPLATES[key].cta_label;
    return { subject: fillText(t.subject, vars), html: renderFounder(fillText(t.heading, vars), fillText(t.body, vars), label, opts.ctaUrl) };
  }
  const subject = fillText(t.subject, vars);
  const heading = fillText(t.heading, vars);
  const bodyHtml = paragraphsHtml(fillText(t.body, vars));
  const ctaLabel = t.cta_label?.trim() || DEFAULT_TEMPLATES[key].cta_label;
  const html = renderShell({
    heading,
    bodyHtml,
    extraHtml: opts.extraHtml,
    ctaHtml: ctaHtml(ctaLabel, opts.ctaUrl),
    footerHtml: opts.footerHtml,
  });
  return { subject, html };
}

function apptDataBlock(input: {
  when: string; address: string; mapsUrl: string | null; appointmentId?: string; shopPhone?: string | null;
}): string {
  return `
    <p style="font-size: 16px; font-weight: 700; margin: 20px 0 4px;">${input.when}</p>
    ${input.address ? `<p style="color: #666; font-size: 13px; margin: 0 0 20px;">${input.mapsUrl ? `<a href="${input.mapsUrl}" style="color: #6d28d9; text-decoration: none;">${input.address}</a>` : input.address}</p>` : ""}
    ${input.appointmentId ? `<p style="color: #999; font-size: 12px; margin-top: 24px;">Booking ID: ${input.appointmentId}</p>` : ""}
    ${input.shopPhone ? `<p style="color: #999; font-size: 12px; margin: 4px 0 0;">${input.shopPhone}</p>` : ""}
  `;
}

// tz is the shop's IANA zone (shops.timezone); Edmonton only as a fallback.
function formatApptWhen(startsAt: string, tz?: string | null) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz || "America/Edmonton", weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(startsAt));
}

function formatShopAddress(input: { streetAddress?: string | null; city?: string | null; province?: string | null }) {
  const address = [input.streetAddress, input.city, input.province].filter(Boolean).join(", ");
  const mapsUrl = address ? `https://maps.google.com/?q=${encodeURIComponent(address)}` : null;
  return { address, mapsUrl };
}

const stylistLine = (name: string | null) => name ? ` with ${name}` : "";

export async function sendPasswordResetEmail(to: string, input: { resetUrl: string }) {
  const { subject, html } = await renderTemplate("password_reset", {}, {
    ctaUrl: input.resetUrl,
    footerHtml: `<p style="color: #999; font-size: 12px;">If you didn't request this, you can ignore this email.</p>`,
  });
  return send({ to, subject, html });
}

export async function sendStaffInviteEmail(to: string, input: { shopName: string; inviteUrl: string }) {
  const { subject, html } = await renderTemplate("staff_invite", { shopName: input.shopName }, {
    ctaUrl: input.inviteUrl,
    footerHtml: `<p style="color: #999; font-size: 12px;">If you weren't expecting this, you can ignore this email.</p>`,
  });
  return send({ to, subject, html });
}

export async function sendBookingConfirmationEmail(to: string, input: { tz?: string | null;
  appointmentId: string; shopName: string; serviceName: string; startsAt: string; durationMinutes: number; stylistName: string | null;
  streetAddress?: string | null; city?: string | null; province?: string | null; shopPhone?: string | null; manageUrl?: string;
}) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { address, mapsUrl } = formatShopAddress(input);

  const ics = buildBookingIcs({
    appointmentId: input.appointmentId, shopName: input.shopName, serviceName: input.serviceName,
    startsAt: input.startsAt, durationMinutes: input.durationMinutes, location: address,
  });

  const { subject, html } = await renderTemplate("booking_request_received", {
    serviceName: input.serviceName, stylistLine: stylistLine(input.stylistName), shopName: input.shopName,
  }, {
    extraHtml: apptDataBlock({ when, address, mapsUrl, appointmentId: input.appointmentId, shopPhone: input.shopPhone ? `${input.shopName}: ${input.shopPhone}` : null })
      + (input.manageUrl ? `<p><a href="${escapeHtml(input.manageUrl)}">Change or cancel your booking</a></p>` : ""),
  });

  return send({ to, subject, html, attachments: [{ filename: "booking.ics", content: Buffer.from(ics).toString("base64"), contentType: "text/calendar" }] });
}

export async function sendOtpEmail(email: string, code: string, firstName: string) {
  // The code itself is always rendered the same prominent way — not admin-editable
  // copy — so it's passed as extraHtml, same slot the booking emails use for their data block.
  const { subject, html } = await renderTemplate("otp", { firstName, code }, {
    extraHtml: `<p style="font-size: 32px; font-weight: 700; letter-spacing: 4px;">${escapeHtml(code)}</p>`,
    footerHtml: `<p style="color: #666; font-size: 14px;">This code expires shortly. If you didn't request this, you can ignore this email.</p>`,
  });
  return send({ to: email, subject, html });
}

export async function sendWelcomeEmail(to: string, input: { firstName: string }) {
  const { subject, html } = await renderTemplate("welcome", { firstName: input.firstName });
  return send({ to, subject, html });
}

export async function sendPasswordChangedEmail(to: string, input: { firstName?: string } = {}) {
  const { subject, html } = await renderTemplate("password_changed", { firstName: input.firstName ?? "there" }, {
    footerHtml: `<p style="color: #999; font-size: 12px;">If you didn't make this change, contact us right away.</p>`,
  });
  return send({ to, subject, html });
}

export async function sendBookingConfirmedEmail(to: string, input: { tz?: string | null;
  appointmentId: string; shopName: string; serviceName: string; startsAt: string; durationMinutes: number; stylistName: string | null;
  streetAddress?: string | null; city?: string | null; province?: string | null; shopPhone?: string | null;
}) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { address, mapsUrl } = formatShopAddress(input);

  const ics = buildBookingIcs({
    appointmentId: input.appointmentId, shopName: input.shopName, serviceName: input.serviceName,
    startsAt: input.startsAt, durationMinutes: input.durationMinutes, location: address,
  });

  const { subject, html } = await renderTemplate("booking_confirmed", {
    serviceName: input.serviceName, stylistLine: stylistLine(input.stylistName), shopName: input.shopName,
  }, {
    extraHtml: apptDataBlock({ when, address, mapsUrl, appointmentId: input.appointmentId, shopPhone: input.shopPhone ? `${input.shopName}: ${input.shopPhone}` : null }),
  });

  return send({ to, subject, html, attachments: [{ filename: "booking.ics", content: Buffer.from(ics).toString("base64"), contentType: "text/calendar" }] });
}

export async function sendBookingDeclinedEmail(to: string, input: { tz?: string | null; shopName: string; serviceName: string; startsAt: string }) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { subject, html } = await renderTemplate("booking_declined", { shopName: input.shopName, serviceName: input.serviceName, when });
  return send({ to, subject, html });
}

export async function sendBookingCancelledEmail(to: string, input: { tz?: string | null; shopName: string; serviceName: string; startsAt: string; cancelledBy: "shop" | "you" }) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { subject, html } = await renderTemplate("booking_cancelled", {
    serviceName: input.serviceName, shopName: input.shopName, when,
    cancelledBySuffix: input.cancelledBy === "shop" ? " by the shop" : "",
  });
  return send({ to, subject, html });
}

export async function sendBookingRescheduledEmail(to: string, input: { tz?: string | null;
  appointmentId: string; shopName: string; serviceName: string; startsAt: string; durationMinutes: number; stylistName: string | null;
  streetAddress?: string | null; city?: string | null; province?: string | null; shopPhone?: string | null;
}) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { address, mapsUrl } = formatShopAddress(input);

  const ics = buildBookingIcs({
    appointmentId: input.appointmentId, shopName: input.shopName, serviceName: input.serviceName,
    startsAt: input.startsAt, durationMinutes: input.durationMinutes, location: address,
  });

  const { subject, html } = await renderTemplate("booking_rescheduled", {
    serviceName: input.serviceName, stylistLine: stylistLine(input.stylistName), shopName: input.shopName,
  }, {
    extraHtml: apptDataBlock({ when, address, mapsUrl, appointmentId: input.appointmentId, shopPhone: input.shopPhone ? `${input.shopName}: ${input.shopPhone}` : null }),
  });

  return send({ to, subject, html, attachments: [{ filename: "booking.ics", content: Buffer.from(ics).toString("base64"), contentType: "text/calendar" }] });
}

export async function sendAppointmentReminderEmail(to: string, input: { tz?: string | null;
  shopName: string; serviceName: string; startsAt: string; stylistName: string | null;
  streetAddress?: string | null; city?: string | null; province?: string | null; shopPhone?: string | null;
}) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { address, mapsUrl } = formatShopAddress(input);

  const { subject, html } = await renderTemplate("appointment_reminder", {
    serviceName: input.serviceName, stylistLine: stylistLine(input.stylistName), shopName: input.shopName,
  }, {
    extraHtml: apptDataBlock({ when, address, mapsUrl, shopPhone: input.shopPhone ? `${input.shopName}: ${input.shopPhone}` : null }),
  });

  return send({ to, subject, html });
}

export async function sendNoShowEmail(to: string, input: { tz?: string | null; shopName: string; serviceName: string; startsAt: string }) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { subject, html } = await renderTemplate("no_show", { serviceName: input.serviceName, shopName: input.shopName, when });
  return send({ to, subject, html });
}

/** AutoPilot outreach: plain message from the shop with one booking button. */
export async function sendAutopilotEmail(to: string, input: { shopId: string; shopName: string; subject: string; text: string; ctaLabel: string; ctaUrl: string }) {
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px 20px;color:#18181b">
  <p style="font-size:13px;font-weight:600;color:#6d28d9;margin:0 0 18px">${escapeHtml(input.shopName)}</p>
  <p style="font-size:16px;line-height:1.6;margin:0 0 24px">${escapeHtml(input.text)}</p>
  <a href="${escapeHtml(input.ctaUrl)}" style="display:inline-block;background:#6d28d9;color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:10px">${escapeHtml(input.ctaLabel)}</a>
  <p style="font-size:12px;color:#71717a;margin:28px 0 0">Sent by ${escapeHtml(input.shopName)} with FlatPurse Flow. <a href="${unsubscribeUrl(input.shopId, to)}" style="color:#71717a">Unsubscribe</a></p>
</div>`;
  return send({ to, subject: input.subject, html });
}

export async function sendReviewRequestEmail(to: string, input: { shopId: string; shopName: string; reviewUrl: string }) {
  const { subject, html } = await renderTemplate("review_request", { shopName: input.shopName }, {
    ctaUrl: input.reviewUrl,
    footerHtml: `<p style="color: #777; font-size: 12px; margin: 24px 0 0;">Sent by ${escapeHtml(input.shopName)} with FlatPurse Flow. <a href="${unsubscribeUrl(input.shopId, to)}" style="color: #777;">Unsubscribe</a></p>`,
  });
  return send({ to, subject, html, log: { shopId: input.shopId, kind: "review_request", audience: "client" } });
}

export async function sendNewBookingAlertEmail(to: string, input: { tz?: string | null;
  clientName: string; serviceName: string; startsAt: string; stylistName: string | null; dashboardUrl: string;
}) {
  const when = formatApptWhen(input.startsAt, input.tz);
  const { subject, html } = await renderTemplate("new_booking_alert", {
    clientName: input.clientName, serviceName: input.serviceName, stylistLine: stylistLine(input.stylistName),
  }, {
    ctaUrl: input.dashboardUrl,
    extraHtml: `<p style="font-size: 16px; font-weight: 700; margin: 20px 0;">${when}</p>`,
  });
  return send({ to, subject, html });
}

export async function sendStaffActivatedEmail(to: string, input: { shopName: string; firstName: string }) {
  const { subject, html } = await renderTemplate("staff_activated", { firstName: input.firstName, shopName: input.shopName });
  return send({ to, subject, html });
}

// ─── Admin preview / test-send ──────────────────────────────────────────────
//
// Renders a template with realistic made-up data so /admin/email-templates
// can show a live preview and fire a real test send — using whatever copy is
// currently saved (or the default, if unedited), same rendering path as the
// real send functions above. CTA links are dummy URLs (no real reset token,
// invite, etc. exists for a preview), clearly fake but structurally correct.

const SAMPLE_WHEN = formatApptWhen(new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString());
const SAMPLE_ADDRESS_BLOCK = { address: "123 Main St, Edmonton, AB", mapsUrl: "https://maps.google.com/?q=123+Main+St", shopPhone: "Luxe Hair Studio: (780) 555-0142" };

async function buildPreview(key: EmailTemplateKey): Promise<{ subject: string; html: string }> {
  switch (key) {
    case "otp":
      return renderTemplate(key, { firstName: "Jordan", code: "482913" }, {
        extraHtml: `<p style="font-size: 32px; font-weight: 700; letter-spacing: 4px;">482913</p>`,
        footerHtml: `<p style="color: #666; font-size: 14px;">This code expires shortly. If you didn't request this, you can ignore this email.</p>`,
      });
    case "password_reset":
      return renderTemplate(key, {}, {
        ctaUrl: "https://flow.flatpurse.com/reset-password?token=sample",
        footerHtml: `<p style="color: #999; font-size: 12px;">If you didn't request this, you can ignore this email.</p>`,
      });
    case "staff_invite":
      return renderTemplate(key, { shopName: "Luxe Hair Studio" }, {
        ctaUrl: "https://flow.flatpurse.com/staff/set-password?token=sample",
        footerHtml: `<p style="color: #999; font-size: 12px;">If you weren't expecting this, you can ignore this email.</p>`,
      });
    case "booking_request_received":
    case "booking_confirmed":
    case "booking_rescheduled":
      return renderTemplate(key, { serviceName: "Signature Cut", stylistLine: " with Jordan", shopName: "Luxe Hair Studio" }, {
        extraHtml: apptDataBlock({ when: SAMPLE_WHEN, appointmentId: "sample-appt-id", ...SAMPLE_ADDRESS_BLOCK }),
      });
    case "welcome":
      return renderTemplate(key, { firstName: "Jordan" });
    case "verify_nudge":
    case "owner_welcome":
    case "setup_resume":
    case "booking_page_steps":
    case "booking_link_live":
    case "staff_invite_reminder":
    case "verify_nudge_2":
    case "verify_nudge_3":
    case "setup_resume_2":
    case "setup_resume_3":
    case "card_nudge_1":
    case "card_nudge_2":
    case "card_nudge_3":
    case "trial_started":
    case "import_nudge":
    case "first_booking_nudge":
    case "subscription_cancelled":
      return renderTemplate(key, { firstName: "Jordan", businessName: "Luxe Hair Studio", stepNumber: "2", totalSteps: "4", stepName: "Add your services", vertical: "hair salon", bookingUrl: "https://flow.flatpurse.com/book/luxe", staffName: "Sam", shopName: "Luxe Hair Studio", chargeDate: "January 5, 2027", planName: "Pro", platform: "Square" }, { ctaUrl: "https://flow.flatpurse.com/dashboard" });
    case "password_changed":
      return renderTemplate(key, { firstName: "Jordan" }, {
        footerHtml: `<p style="color: #999; font-size: 12px;">If you didn't make this change, contact us right away.</p>`,
      });
    case "booking_declined":
      return renderTemplate(key, { shopName: "Luxe Hair Studio", serviceName: "Signature Cut", when: SAMPLE_WHEN });
    case "booking_cancelled":
      return renderTemplate(key, { serviceName: "Signature Cut", shopName: "Luxe Hair Studio", when: SAMPLE_WHEN, cancelledBySuffix: " by the shop" });
    case "appointment_reminder":
      return renderTemplate(key, { serviceName: "Signature Cut", stylistLine: " with Jordan", shopName: "Luxe Hair Studio" }, {
        extraHtml: apptDataBlock({ when: SAMPLE_WHEN, ...SAMPLE_ADDRESS_BLOCK }),
      });
    case "no_show":
      return renderTemplate(key, { serviceName: "Signature Cut", shopName: "Luxe Hair Studio", when: SAMPLE_WHEN });
    case "review_request":
      return renderTemplate(key, { shopName: "Luxe Hair Studio" }, { ctaUrl: "https://flow.flatpurse.com/book/luxe-hair-studio" });
    case "new_booking_alert":
      return renderTemplate(key, { clientName: "Alex Morgan", serviceName: "Signature Cut", stylistLine: " with Jordan" }, {
        ctaUrl: "https://flow.flatpurse.com/dashboard/appointments",
        extraHtml: `<p style="font-size: 16px; font-weight: 700; margin: 20px 0;">${SAMPLE_WHEN}</p>`,
      });
    case "staff_activated":
      return renderTemplate(key, { firstName: "Jordan", shopName: "Luxe Hair Studio" });
    case "shop_setup_reminder":
      return renderTemplate(key, { firstName: "Jordan" }, { ctaUrl: "https://flow.flatpurse.com/login" });
  }
}

export async function previewEmailTemplate(key: EmailTemplateKey): Promise<{ subject: string; html: string }> {
  return buildPreview(key);
}

export async function sendTestEmailTemplate(key: EmailTemplateKey, to: string) {
  const { subject, html } = await buildPreview(key);
  return send({ to, subject: `[TEST] ${subject}`, html });
}

export async function sendBillingEmail(to: string, input: { subject: string; heading: string; body: string; ctaLabel?: string; ctaUrl?: string }) {
  const html = renderShell({ heading: input.heading, bodyHtml: paragraphsHtml(input.body), ctaHtml: ctaHtml(input.ctaLabel, input.ctaUrl) });
  return send({ to, subject: input.subject, html });
}

export async function sendShopSetupReminderEmail(to: string, input: { firstName: string; loginUrl: string }) {
  const { subject, html } = await renderTemplate("shop_setup_reminder", { firstName: input.firstName }, {
    ctaUrl: input.loginUrl,
    footerHtml: `<p style="color: #999; font-size: 12px; margin-top: 24px;">You're getting this because you created a FlatPurse Flow account. We'll send at most three reminders. If you'd rather not get them, just reply to this email and we'll stop.</p>`,
  });
  return send({ to, subject, html });
}

// ─── Lifecycle emails E0b-E3 + staff invite reminder ────────────────────────
export async function sendLifecycleEmail(to: string, key: EmailTemplateKey, vars: Record<string, string>, ctaUrl?: string) {
  const { subject, html } = await renderTemplate(key, vars, { ctaUrl });
  const founder = FOUNDER_KEYS.includes(key);
  return send({ to, subject, html, ...(founder ? { from: FOUNDER_FROM, replyTo: FOUNDER_REPLY_TO } : {}), log: { kind: key, audience: "owner" } });
}

/** Daily Brief / recaps: a heading plus only the sections that have something to say. */
export async function sendDigestEmail(to: string, input: {
  shopId: string; kind: string; subject: string; heading: string; intro?: string;
  sections: { title: string; lines: string[] }[]; ctaLabel: string; ctaUrl: string;
}) {
  const sec = input.sections.filter((x) => x.lines.length).map((x) => `
    <h2 style="font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #6d28d9; margin: 22px 0 8px;">${escapeHtml(x.title)}</h2>
    ${x.lines.map((l) => `<p style="color: #333; font-size: 14px; line-height: 1.5; margin: 0 0 6px;">${escapeHtml(l)}</p>`).join("")}`).join("");
  const html = renderShell({ heading: input.heading, bodyHtml: (input.intro ? paragraphsHtml(input.intro) : "") + sec, ctaHtml: ctaHtml(input.ctaLabel, input.ctaUrl) });
  return send({ to, subject: input.subject, html, log: { shopId: input.shopId, kind: input.kind, audience: "owner" } });
}

// ─── Admin alerts (to the Flow team) ─────────────────────────────────────────
/** Internal notice to the Flow team: a heading, a few labelled facts, optional sections and a link. */
export async function sendAdminAlert(to: string[], input: {
  kind: string; subject: string; heading: string; rows?: [string, string][];
  sections?: { title: string; lines: string[] }[]; ctaLabel?: string; ctaUrl?: string;
}) {
  const rows = (input.rows ?? []).filter(([, v]) => v).map(([k, v]) =>
    `<tr><td style="padding: 6px 12px 6px 0; color: #777; font-size: 13px; vertical-align: top; white-space: nowrap;">${escapeHtml(k)}</td><td style="padding: 6px 0; color: #111; font-size: 14px;">${escapeHtml(v)}</td></tr>`).join("");
  const sec = (input.sections ?? []).filter((x) => x.lines.length).map((x) => `
    <h2 style="font-size: 13px; text-transform: uppercase; letter-spacing: 0.05em; color: #6d28d9; margin: 22px 0 8px;">${escapeHtml(x.title)}</h2>
    ${x.lines.map((l) => `<p style="color: #333; font-size: 14px; line-height: 1.5; margin: 0 0 6px;">${escapeHtml(l)}</p>`).join("")}`).join("");
  const html = renderShell({
    heading: input.heading,
    bodyHtml: (rows ? `<table style="border-collapse: collapse; margin: 8px 0 4px;">${rows}</table>` : "") + sec,
    ctaHtml: ctaHtml(input.ctaLabel, input.ctaUrl),
  });
  const results = await Promise.all(to.map((addr) => send({ to: addr, subject: input.subject, html, log: { kind: input.kind, audience: "system" } })));
  return { error: results.find((r) => r.error)?.error ?? null };
}
