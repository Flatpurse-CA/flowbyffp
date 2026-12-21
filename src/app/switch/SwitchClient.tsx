"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PLATFORMS } from "@/lib/migrate/platforms";

const HELP = "mailto:support@flatpurse.com?subject=Switching%20to%20FlatPurse%20Flow&body=Hi%20Flow%20team%2C%20I%E2%80%99d%20like%20help%20moving%20to%20Flow.%20Could%20you%20confirm%20which%20records%20you%20can%20transfer%20and%20how%20to%20share%20them%20securely%3F";

type Step = { title: string; body: React.ReactNode };
type Source = { id: string; name: string };

const PILLS: Source[] = [
  { id: "square", name: "Square" },
  { id: "fresha", name: "Fresha" },
  { id: "booksy", name: "Booksy" },
  { id: "vagaro", name: "Vagaro" },
  { id: "glossgenius", name: "GlossGenius" },
];
const ALL: Source[] = [
  ...PILLS,
  ...PLATFORMS.filter(p => !PILLS.some(x => x.id === p.id)).map(p => ({ id: p.id, name: p.name })),
];

function exportStep(id: string, prefix: string): string | null {
  const s = PLATFORMS.find(p => p.id === id)?.steps.find(x => x.startsWith(prefix));
  return s ? s.slice(prefix.length).trim() : null;
}

const setupStep: Step = {
  title: "Set up FlatPurse Flow",
  body: <><Link href="/signup">Create your account</Link>, add services, prices and staff hours, then import your files under Switch to Flow in your dashboard, or ask support to check them first.</>,
};

function stepsFor(src: Source): Step[] {
  if (src.id === "square") {
    return [
      { title: "Save your client records", body: "In Square Dashboard, open Customers › Customer Directory › Import / Export › Export customers. Save the CSV securely." },
      { title: "Check upcoming appointments", body: "Save past visits under Appointments › Settings › History › Export. Separately list all future bookings, recurring visits and deposits." },
      setupStep,
      { title: "Verify your calendar and payments", body: "Compare every upcoming visit with Square. Check prepaid balances, then test a booking, a reminder and checkout." },
      { title: "Switch your booking links", body: <>In Square, turn off online booking under Appointments › Online Booking › <a href="https://squareup.com/help/ca/en/article/5355-set-up-online-booking-with-square-appointments" target="_blank" rel="noreferrer">Channels</a>. Check for last-minute changes, stop duplicate reminders and update your website, Google and social profiles.</> },
      { title: "Cancel your paid Square plan", body: <>In Square Dashboard, open Settings › Account & Settings › Business information › Pricing & Subscriptions. Next to Appointments, choose the free plan or select Cancel Service. Paid features end on the first of the next month. Keep the free account open for payouts and records. <a href="https://squareup.com/help/ca/en/article/8309-manage-square-subscriptions" target="_blank" rel="noreferrer">Square’s guide</a></> },
    ];
  }
  const clients = exportStep(src.id, "Clients");
  const appts = exportStep(src.id, "Appointments:");
  return [
    { title: "Save your client records", body: clients ? `In ${src.name}, open ${clients.replace(/^[^:]*:\s*/, "")}. Save the file securely.` : `Export your client list from ${src.name} as a CSV or Excel file, or ask ${src.name} support for one. Save it securely.` },
    { title: "Check upcoming appointments", body: `${appts ? (/has no self-serve/.test(appts) ? `${appts}.` : `Save your visits: ${appts}.`) : `Ask ${src.name} for an export of your appointments.`} Separately list all future bookings, recurring visits and deposits.` },
    setupStep,
    { title: "Verify your calendar and payments", body: `Compare every upcoming visit with ${src.name}. Check prepaid balances, then test a booking, a reminder and checkout.` },
    { title: "Switch your booking links", body: `In ${src.name}, turn off online booking. Check for last-minute changes, stop duplicate reminders and update your website, Google and social profiles.` },
    { title: `Cancel your paid ${src.name} plan`, body: `Once every visit is checked, cancel or downgrade your ${src.name} subscription from its billing settings. Keep any free account open while you settle payouts and refunds.` },
  ];
}

function faqsFor(name: string, square: boolean) {
  return [
    {
      q: `When should I deactivate ${name}?`,
      a: <>
        <p>Keep your old account open until you’ve checked upcoming visits, saved your records and settled outstanding payments. Review cancellation terms and any remaining subscription charges with your provider.</p>
        {square && <p>Keep Square open while you reconcile payouts, refunds, disputes and unused balances. Cancel paid subscriptions separately. You can keep the free account for your records. Only the owner can <a href="https://squareup.com/help/ca/en/article/3819-deactivate-your-account" target="_blank" rel="noreferrer">deactivate Square</a>, and that decision is permanent.</p>}
      </>,
    },
    { q: "Will my clients need to rebook?", a: <p>Once you’ve verified an appointment in Flow, the client can keep that time. Check recurring visits and deposits individually. Send the new booking link and explain how to change an existing appointment.</p> },
    { q: "What happens to deposits and gift cards?", a: <p>Save a list of outstanding balances and match deposits to the right appointments. Agree on how to honour each balance with the Flow team before switching. Don’t assume balances transfer automatically.</p> },
    { q: "How do I share my client list safely?", a: <p>Ask support for a secure transfer method. Keep client files, card details and passwords out of email. Carry over marketing preferences and opt-outs, and confirm how clients can securely add a payment method if needed.</p> },
    { q: "How much does the switch cost?", a: <p>Migration guidance is free. Ask the team which records they can help transfer before you choose a <Link href="/pricing">Flow plan</Link>.</p> },
  ];
}

const KEY = "flow-switch-progress";

export function SwitchClient() {
  const [src, setSrc] = useState<Source>(PILLS[0]);
  const [done, setDone] = useState<Record<string, number[]>>({});
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read saved progress once after hydration
      if (saved && typeof saved === "object") setDone(saved);
    } catch { /* no saved progress */ }
  }, []);

  const steps = stepsFor(src);
  const ticked = done[src.id] ?? [];
  const save = (next: Record<string, number[]>) => {
    setDone(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  };
  const toggle = (i: number) => save({ ...done, [src.id]: ticked.includes(i) ? ticked.filter(x => x !== i) : [...ticked, i] });
  const pct = Math.round((ticked.length / steps.length) * 100);

  return (
    <>
      <section className="sw-hero">
        <div className="sw-in sw-hero-grid">
          <div>
            <p className="sw-eyebrow">Free migration support</p>
            <h1 className="sw-h1">Switch to Flow. <em>Keep your bookings.</em></h1>
            <p className="sw-lead">Bring your clients, services and upcoming appointments to FlatPurse Flow. We’ll help you check every booking before you switch.</p>
            <div className="sw-ctas">
              <a href="#plan" className="sw-btn">Plan my switch</a>
              <a href={HELP} className="sw-link">Get migration help</a>
            </div>
            <p className="sw-small">Keep your current account open until you’re ready.</p>
          </div>
          <div className="sw-art" aria-hidden="true">
            <span className="sw-ring" />
            <span className="sw-spark s1">✦</span><span className="sw-spark s2">✦</span><span className="sw-spark s3">✦</span>
            <span className="sw-card c1"><Cal /> Appointments</span>
            <span className="sw-card c2"><Lines /> Services</span>
            <span className="sw-card c3"><User /> Clients</span>
            <span className="sw-folder"><span className="sw-tab" /><Mark /></span>
            <span className="sw-check"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
          </div>
        </div>
      </section>

      <section className="sw-guide" id="plan">
        <div className="sw-in sw-guide-grid">
          <div className="sw-guide-left">
            <p className="sw-eyebrow">Switching guide</p>
            <h2 className="sw-h2">Where are you switching from?</h2>
            <p className="sw-text">Choose your platform to see how to prepare your records. We’ll confirm what can be transferred before you move.</p>
            <div className="sw-pills">
              {PILLS.map(p => (
                <button key={p.id} type="button" className={`sw-pill${src.id === p.id ? " on" : ""}`} aria-pressed={src.id === p.id} onClick={() => setSrc(p)}>{p.name}</button>
              ))}
            </div>
            <label className="sw-label" htmlFor="sw-all">All booking platforms</label>
            <select id="sw-all" className="sw-select" value={src.id} onChange={e => setSrc(ALL.find(p => p.id === e.target.value) ?? PILLS[0])}>
              {ALL.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <p className="sw-text sw-help">Need help with your records?</p>
            <a href={HELP} className="sw-link">Email the Flow team</a>
          </div>

          <div className="sw-panel">
            <div className="sw-panel-head">
              <h3>{src.name} checklist</h3>
              <span>{ticked.length} of {steps.length} done</span>
            </div>
            <div className="sw-bar"><span style={{ width: `${pct}%` }} /></div>
            <ol className="sw-steps">
              {steps.map((s, i) => (
                <li key={i}>
                  <input type="checkbox" id={`sw-s${i}`} checked={ticked.includes(i)} onChange={() => toggle(i)} />
                  <div>
                    <label htmlFor={`sw-s${i}`}>{s.title}</label>
                    <p>{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <div className="sw-panel-foot">
              <button type="button" onClick={() => window.print()}>Print checklist</button>
              <button type="button" onClick={() => save({ ...done, [src.id]: [] })}>Reset progress</button>
            </div>
          </div>
        </div>
      </section>

      <section className="sw-faq">
        <div className="sw-in sw-guide-grid">
          <div>
            <p className="sw-eyebrow">FAQs</p>
            <h2 className="sw-h2">Before you switch</h2>
          </div>
          <div className="sw-faq-list">
            {faqsFor(src.name, src.id === "square").map((f, i) => (
              <div key={i} className={`sw-q${open === i ? " open" : ""}`}>
                <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                  {f.q}<span aria-hidden="true">{open === i ? "−" : "+"}</span>
                </button>
                {open === i && <div className="sw-a">{f.a}</div>}
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function Cal() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#712AE2" strokeWidth="2"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></svg>;
}
function Lines() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#712AE2" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h12M4 17h8" /></svg>;
}
function User() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#712AE2" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>;
}
function Mark() {
  return <svg viewBox="0 0 64 40" width="78" height="48" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round"><path d="M22 8h34M8 20h40M22 32h34M22 8c-8 0-8 24 0 24" /></svg>;
}
