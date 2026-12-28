"use client";

import { useState } from "react";
import Link from "next/link";

// ---- Settings: change prices here only ----
// FOUNDERS_OPEN comes from the live founders_program spot count (page.tsx).
const ANNUAL_OPEN = true; // set to false to hide the Annually button
const SIGNUP = "/signup";
// C$ per location, per month, before tax. The Annual prices are the monthly
// equivalent; the yearly charge is 12 x that.
const PLANS = {
  starter: { founders: 29, list: 39, foundersAnnual: 24, listAnnual: 32 },
  pro: { founders: 66, list: 89, foundersAnnual: 55, listAnnual: 74 },
  proplus: { founders: 139, list: 189, foundersAnnual: 115, listAnnual: 157 },
};
// -------------------------------------------

type Id = keyof typeof PLANS;
const IDS = Object.keys(PLANS) as Id[];
const money = (n: number) => "C$" + n.toLocaleString("en-CA");

const CARDS: { id: Id; cls: string; name: string; tagline: string; cta: string; textMuted: string; subMuted: string }[] = [
  { id: "starter", cls: "c1", name: "Starter", tagline: "Look professional from day one.", cta: "Start with Starter", textMuted: "#bcb8c9", subMuted: "#a5a1b3" },
  { id: "pro", cls: "c2", name: "Pro", tagline: "Stop answering messages with foils in your hand.", cta: "Start with Pro", textMuted: "#d2cbe6", subMuted: "#bdb3d6" },
  { id: "proplus", cls: "c3", name: "Pro+", tagline: "Fill the gaps without chasing anyone.", cta: "Start with Pro+", textMuted: "#bcb8c9", subMuted: "#a5a1b3" },
];

type Row = [string, string, string, string];
const Y = "✓", N = "–";
const PRODUCTS: Row[] = [
  ["Team members", "Up to 2", "Up to 6", "Unlimited"],
  ["Online booking and calendar", Y, Y, Y],
  ["Client profiles and history", Y, Y, Y],
  ["Deposits, tips and payments", Y, Y, Y],
  ["Payment by QR code, text link or card reader", Y, Y, Y],
  ["Tap to Pay on iPhone and Android", "Coming soon", "Coming soon", "Coming soon"],
  ["Canadian sales tax", Y, Y, Y],
  ["Daily Brief", N, Y, Y],
  ["Automatic client segments", N, Y, Y],
  ["Flow Coach", N, N, Y],
  ["Business Health Score", N, N, Y],
  ["Revenue forecasting", N, N, Y],
];
const AUTOPILOT: Row[] = [
  ["AI Front Desk on Instagram and WhatsApp", N, Y, Y],
  ["No-Show Recovery", N, Y, Y],
  ["Last-Minute Slot Filler", N, N, Y],
  ["30-Day Win-Back", N, N, Y],
  ["Rebooking Reminders", N, N, Y],
  ["Birthday and Occasion Offers", N, N, Y],
];
const SERVICES: Row[] = [
  ["Commission", "0%", "0%", "0%"],
  ["QR code, text link or deposit", "2.9% + 30¢", "2.9% + 30¢", "2.9% + 30¢"],
  ["Credit card on a card reader", "2.7% + 5¢", "2.7% + 5¢", "2.7% + 5¢"],
  ["Interac on a card reader", "15¢", "15¢", "15¢"],
  ["Client list import", Y, Y, Y],
];

const FAQ: [string, string][] = [
  ["Will I be charged today?", "No. You add a card, choose a plan and get 14 days of Pro+ free. Cancel before day 14 and you pay nothing."],
  ["How does the guarantee work?", "It covers your first 60 paid days on Pro+. Keep all six AutoPilot flows on. If the bookings they bring in add up to less than one month’s fee, your next month is free."],
  ["Can I keep my client list?", "Yes. Send us an export from your current app and we’ll bring it into Flow for you."],
  ["Which plan includes AutoPilot?", "Pro+ includes all six flows. Pro includes two: AI Front Desk, which answers booking messages on Instagram and WhatsApp, and No-Show Recovery, which messages clients who miss a visit so they can rebook."],
  ["Can I take Tap to Pay on my phone?", "Not yet. Tap to Pay on iPhone and Android is coming soon. It will take credit cards and Interac debit with no card reader to buy."],
  ["What if my team grows?", "Starter covers 2 people and Pro covers 6. Move to Pro+ when you need more, and there’s no limit at that location."],
  ["Am I locked into a contract?", "No. Change or cancel your plan any time. If you cancel, you keep access until the end of your billing period."],
  ["Can I get a refund on an annual plan?", "Yes, within 14 days of the annual charge. After that there’s no refund, but you keep access until the end of your paid year."],
];

function Table({ title, rows, last }: { title: string; rows: Row[]; last?: boolean }) {
  return (
    <table className={last ? "t last" : "t"}>
      <thead>
        <tr>
          <th scope="col" style={{ width: "28%" }}>{title}</th>
          <th scope="col" style={{ width: "24%" }}>Starter</th>
          <th scope="col" style={{ width: "24%" }}>Pro</th>
          <th scope="col" style={{ width: "24%" }}>Pro+</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, ...cells]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            {cells.map((c, i) => (
              <td key={i} className={c === Y ? "y" : c === N ? "n" : undefined}>{c}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PricingSection({ foundersOpen }: { foundersOpen: boolean }) {
  const [team, setTeam] = useState<Id | null>(null);
  const [billing, setBilling] = useState<"monthly" | "annual">("monthly");
  const annual = billing === "annual";
  const active = team ?? "pro";

  return (
    <div id="plans" className={`fp-pricing s${IDS.indexOf(active) + 1}`} style={{ boxSizing: "border-box", width: "100%", background: "#050507", color: "#f4f2fa", fontFamily: "Inter, system-ui, sans-serif", padding: "72px 24px" }}>
      <div style={{ maxWidth: 1160, margin: "0 auto" }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 24, justifyContent: "space-between", alignItems: "flex-end", marginBottom: 40 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
            <p id="team-q" style={{ margin: 0, fontSize: 16, lineHeight: 1.4, fontWeight: 600 }}>How many people are on your team?</p>
            <div className="seg" role="group" aria-labelledby="team-q">
              {([["starter", "1–2"], ["pro", "3–6"], ["proplus", "7+"]] as [Id, string][]).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={team === id} onClick={() => setTeam(team === id ? null : id)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="seg" role="group" aria-label="Billing" hidden={!ANNUAL_OPEN}>
            <button type="button" aria-pressed={billing === "monthly"} onClick={() => setBilling("monthly")}>Monthly</button>
            <button type="button" aria-pressed={billing === "annual"} onClick={() => setBilling("annual")}>Annually, 2 months free</button>
          </div>
        </div>

        <div className="head">
          <div className="intro" style={{ boxSizing: "border-box", padding: "24px 28px 32px 0", display: "flex", flexDirection: "column", gap: 16 }}>
            <h2 style={{ margin: 0, fontSize: 34, lineHeight: 1.15, letterSpacing: "-0.03em", fontWeight: 700 }}>One flat price.<br />Zero commission.</h2>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55, color: "#bcb8c9" }}>Pick the plan that fits your team today. Change it whenever you like.</p>
            <p hidden={!foundersOpen} style={{ margin: 0, fontSize: 16, lineHeight: 1.55, color: "#bcb8c9" }}>The first 40 shops get Founders pricing, locked in for as long as they stay subscribed.</p>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55, color: "#bcb8c9" }}>Every plan starts with 14 free days of Pro+.</p>
          </div>

          {CARDS.map((c) => {
            const p = PLANS[c.id];
            const list = annual ? p.listAnnual : p.list;
            const now = foundersOpen ? (annual ? p.foundersAnnual : p.founders) : list;
            const billed = annual ? `${money(now * 12)} billed yearly` : foundersOpen ? "list price" : "billed monthly";
            return (
              <div key={c.id} className={`card ${c.cls}`} style={{ boxSizing: "border-box", padding: 24, display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ height: 26, display: "flex" }}>
                  <span hidden={c.id !== active} style={{ background: "#c4b0ff", color: "#1a0d3b", borderRadius: 999, padding: "0 12px", fontSize: 13, lineHeight: "26px", fontWeight: 600 }}>{team ? "Fits your team" : "Recommended"}</span>
                </div>
                <h3 style={{ margin: 0, fontSize: 22, lineHeight: 1.2, fontWeight: 600 }}>{c.name}</h3>
                <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: c.textMuted, minHeight: 68 }}>{c.tagline}</p>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                  <span style={{ fontSize: 44, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.03em" }}>{money(now)}</span>
                  <span style={{ fontSize: 15, color: c.textMuted }}>/mo</span>
                </div>
                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: c.subMuted }}>
                  per location<br />
                  {foundersOpen && <><s>{money(annual ? list * 12 : list)}</s>{" "}</>}
                  <span>{billed}</span>
                </p>
                <a className="cta" href={`${SIGNUP}?plan=${c.id}&billing=${billing}`} style={{ marginTop: 8, boxSizing: "border-box", minHeight: 48, padding: "12px 16px", borderRadius: 10, color: "#ffffff", fontSize: 15, fontWeight: 600, textDecoration: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>{c.cta}</a>
              </div>
            );
          })}
        </div>

        <div className="box" style={{ overflowX: "auto" }} tabIndex={0} role="region" aria-label="Plan comparison">
          <div>
            <Table title="Products" rows={PRODUCTS} />
            <Table title="AutoPilot" rows={AUTOPILOT} />
            <Table title="Services" rows={SERVICES} last />
          </div>
        </div>

        <p style={{ margin: "24px 0 0", fontSize: 14, lineHeight: 1.6, color: "#a5a1b3", maxWidth: 880 }}>Prices are in Canadian dollars, per location, before tax. Annual plans are billed once a year, up front. A card is required to start the trial; cancel before day 14 and you pay nothing. Card rates are Stripe’s for Canadian cards and are paid to Stripe. Cards issued outside Canada cost more.</p>

        <div style={{ marginTop: 48, boxSizing: "border-box", padding: 32, borderRadius: 16, background: "#14121b", display: "flex", flexWrap: "wrap", gap: 24, alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ flex: "1 1 320px", display: "flex", flexDirection: "column", gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 24, lineHeight: 1.25, fontWeight: 600, letterSpacing: "-0.01em" }}>Running three or more locations?</h3>
            <p style={{ margin: 0, fontSize: 16, lineHeight: 1.55, color: "#bcb8c9" }}>Run every location from one place. Enterprise gives you unlimited staff across every location and a custom price.</p>
          </div>
          <a href="mailto:sales@flatpurse.com?subject=Enterprise%20plan" style={{ boxSizing: "border-box", minHeight: 48, padding: "12px 28px", borderRadius: 10, background: "#ffffff", color: "#14121b", fontSize: 15, fontWeight: 600, textDecoration: "none", display: "flex", alignItems: "center", justifyContent: "center" }}>Talk to us</a>
        </div>
      </div>
    </div>
  );
}

const TRIAL = "/signup?plan=proplus&billing=monthly";

export default function PricingClient({ foundersOpen }: { foundersOpen: boolean }) {
  return (
    <div className="fpp">
      {/* Top of page */}
      <section className="fpp-sec" style={{ paddingTop: 140 }}>
        <div className="fpp-wrap">
          {foundersOpen && <p className="fpp-eyebrow">Founders Beta: 40 spots, at least 25% off</p>}
          <h1 className="fpp-h1">Empty chairs cost more than Flow does.</h1>
          <p className="fpp-lead">We move your shop over in 48 hours. Then AutoPilot goes after the no-shows, last-minute gaps and clients who stopped coming. If it doesn’t earn back your monthly fee in 60 days, your next month is free.</p>
          <div className="fpp-btns">
            <a className="fpp-btn primary" href={TRIAL}>Start my 14-day free trial</a>
            <Link className="fpp-btn ghost" href="/demo">Talk to George</Link>
          </div>
          <p className="fpp-small">14 days of Pro+ free. Card required. Cancel before day 14 and pay nothing. Guarantee applies to Pro+.</p>
        </div>
      </section>

      {/* Plan cards */}
      <PricingSection foundersOpen={foundersOpen} />

      {/* Guarantee */}
      <section className="fpp-sec">
        <div className="fpp-wrap">
          <div className="fpp-panel">
            <h2 className="fpp-h2">AutoPilot pays for itself, or your next month is free.</h2>
            <p className="fpp-p">Turn on all six AutoPilot flows for your first 60 paid days on Pro+. Your dashboard shows every booking they bring in. If those bookings add up to less than one month’s fee, we cover your next month.</p>
            <p className="fpp-math"><strong>The math:</strong> At C$139 a month and C$50 a visit, that’s three recovered bookings.</p>
            <p className="fpp-p"><Link className="fpp-link" href="/pricing/guarantee">Read the guarantee terms</Link></p>
          </div>
        </div>
      </section>

      {/* Switching */}
      <section className="fpp-sec">
        <div className="fpp-wrap">
          <h2 className="fpp-h2">Moved in within 48 hours. We do the moving.</h2>
          <p className="fpp-p">Changing software is a pain, so we take it off your plate. George, the founder, sets you up himself.</p>
          <ol className="fpp-steps">
            <li><h3>Send us your list.</h3><p>Export your clients from your current app. We’ll show you how.</p></li>
            <li><h3>We set up your shop.</h3><p>Clients, services, staff and hours go in within 48 hours.</p></li>
            <li><h3>You check it and go live.</h3><p>We walk through it together, then you share your booking link.</p></li>
          </ol>
          <div className="fpp-btns"><Link className="fpp-btn primary" href="/switch">Switch my shop</Link></div>
          <p className="fpp-small">The 48 hours starts when we have your client list, services, staff and hours.</p>
        </div>
      </section>

      {/* Founders pricing */}
      {foundersOpen && (
        <section className="fpp-sec">
          <div className="fpp-wrap">
            <div className="fpp-panel" style={{ background: "#1c1235", border: "1px solid #7d4dff" }}>
              <h2 className="fpp-h2">Your Founders price stays put.</h2>
              <p className="fpp-p">The first 40 shops get at least 25% off, locked in for as long as they stay subscribed. You also get a direct line to George, and what you ask for helps shape what we build next.</p>
              <div className="fpp-btns"><a className="fpp-btn primary" href="#plans">Claim my Founders spot</a></div>
              <p className="fpp-small">No code needed. If you cancel, the Founders price ends for good.</p>
            </div>
          </div>
        </section>
      )}

      {/* Card fees */}
      <section className="fpp-sec">
        <div className="fpp-wrap">
          <h2 className="fpp-h2">We never take a cut of your chair.</h2>
          <p className="fpp-p">Flow charges 0% commission on bookings and new clients. Card fees are Stripe’s standard rates, the same on every plan, and they go to Stripe.</p>
          <table className="fpp-fees">
            <thead><tr><th scope="col">Payment</th><th scope="col">Rate for Canadian cards</th></tr></thead>
            <tbody>
              <tr><th scope="row">QR code, text link or deposit</th><td>2.9% + 30¢</td></tr>
              <tr><th scope="row">Credit card on a card reader</th><td>2.7% + 5¢</td></tr>
              <tr><th scope="row">Interac on a card reader</th><td>15¢</td></tr>
              <tr><th scope="row">Tap to Pay, coming soon</th><td>2.7% + 20¢, Interac 30¢</td></tr>
            </tbody>
          </table>
          <p className="fpp-small">Take payment at the chair by QR code, text link or card reader. Tap to Pay on iPhone and Android coming soon. Cards issued outside Canada cost more.</p>
        </div>
      </section>

      {/* FAQ */}
      <section className="fpp-sec">
        <div className="fpp-wrap">
          <h2 className="fpp-h2">FAQ</h2>
          <div className="fpp-faq">
            {FAQ.map(([q, a]) => (
              <details key={q}><summary>{q}</summary><p>{a}</p></details>
            ))}
          </div>
        </div>
      </section>

      {/* Closing */}
      <section className="fpp-sec fpp-close">
        <div className="fpp-wrap">
          <h2 className="fpp-h2">You do the work in the chair. Let Flow fill it.</h2>
          <p className="fpp-p">Try everything in Pro+ free for 14 days. We’ll move your shop over for you.</p>
          <div className="fpp-btns"><a className="fpp-btn primary" href={TRIAL}>Start my 14-day free trial</a></div>
          <p className="fpp-small">Built in Edmonton for Canadian shops.</p>
        </div>
      </section>
    </div>
  );
}
