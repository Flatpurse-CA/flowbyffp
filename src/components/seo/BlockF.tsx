import Link from "next/link";

// "Everything in Flow" (AEO Page Pack block F), near the bottom of every
// vertical x city page. Lists only what the live app does.
const FEATURES: { t: string; b: string }[] = [
  { t: "Bookings", b: "online booking page, calendar, staff and room assignment, real-time availability." },
  { t: "Clients", b: "full client history and lifetime value, plus automatic segments on Pro and up: New, Loyal, VIP, Overdue, Churn Risk." },
  { t: "Team", b: "staff profiles, availability, invitations, performance and automatic commission." },
  { t: "Payments at the chair", b: "clients pay by QR code or text link on their own phone, or tap their card on an optional Stripe card reader. Tap to Pay on iPhone and Android is coming soon." },
  { t: "Canadian sales tax", b: "GST, HST, PST, RST and QST for all 13 provinces and territories, applied on the final bill." },
  { t: "No-Show Recovery", b: "a friendly rebook message goes out 1 hour after a missed appointment." },
  { t: "AI Front Desk", b: "answers client questions and books appointments while you work." },
  { t: "Daily Brief", b: "each morning, today's bookings, yesterday's revenue, AutoPilot activity and what needs your attention." },
  { t: "AutoPilot", b: "fills last-minute gaps, wins back clients who haven't returned in 30 days, sends rebooking reminders and birthday offers, and shows the revenue it recovered." },
  { t: "Flow Coach", b: "AI coaching on what to change to grow revenue." },
  { t: "Business Health Score", b: "one number that tracks how your business is doing, with what's moving it." },
  { t: "Revenue forecasting", b: "see next month's revenue before it happens." },
];

export default function BlockF() {
  return (
    <section aria-labelledby="everything-in-flow">
      <h2 id="everything-in-flow">Everything in Flow</h2>
      <ul className="seo-features">
        {FEATURES.map(f => <li key={f.t}><strong>{f.t}:</strong> {f.b}</li>)}
      </ul>
      <p>AI Front Desk, No-Show Recovery and the Daily Brief come with Pro. AutoPilot, Flow Coach, the Business Health Score and revenue forecasting come with Pro+. <Link href="/pricing">See plans</Link>.</p>
    </section>
  );
}
