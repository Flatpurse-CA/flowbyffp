"use client";

import { useEffect, useState } from "react";

// Ported 1:1 from the approved reference (switch-to-flatpurse-flow.georgerocker.chatgpt.site).
// Copy, platforms, steps and FAQs must stay word for word with that page.

const GUIDES: Record<string, [string, string?]> = {
  "Square": ["In Square Dashboard, open Customers › Customer Directory › Import / Export › Export customers. Save the CSV securely."],
  "Fresha": ["Open your client list and choose Options. Export a CSV or Excel file and keep a secure copy.", "https://www.fresha.com/help-center/knowledge-base/clients/58-export-your-client-list"],
  "Booksy": ["Request a copy of your client list with contact details from Booksy Biz support in your region.", "https://support.booksy.com/hc/en-us/articles/16539806017938-How-do-I-obtain-a-copy-of-my-Client-List-from-Booksy"],
  "BookSI": ["Ask BookSI support at info@booksi.si which client and booking records you can export. Keep client details out of the request.", "https://booksi.si/"],
  "Vagaro": ["Open Customer List, clear any filters and export the full list to Excel.", "https://support.vagaro.com/hc/en-us/articles/360006371094-Export-Your-Customer-List"],
  "GlossGenius": ["Ask GlossGenius support for your client contacts and confirm whether the export includes notes and marketing preferences."],
  "Acuity Scheduling": ["Export your clients and appointments separately. Choose a date range that covers your last scheduled visit.", "https://help.acuityscheduling.com/hc/en-us/articles/16676916553485-Exporting-Acuity-Scheduling-appointments-and-clients"],
  "Boulevard": ["Review filters in Clients & Audiences. Select Export current list for a CSV of your client contacts.", "https://support.boulevard.io/en/articles/9077071-clients-audiences"],
  "Jane": ["Ask your clinic administrator which scheduling details you can move. Keep medical charts and treatment notes separate. Confirm privacy requirements before sharing any records."],
  "Mindbody": ["Review the Mailing Lists report for your client list. Check active memberships and unused passes separately.", "https://support.mindbodyonline.com/s/article/The-new-Mindbody-Experience-FAQ?language=en_US"],
  "Phorest": ["Ask Phorest support for your full client list. Check whether client notes, colour formulas and marketing preferences require separate exports."],
  "SQUIRE": ["Ask SQUIRE support for your shop’s client records. Check each barber’s schedule and list any outstanding deposits."],
  "StyleSeat": ["Request your client list from StyleSeat support. Check which clients have future bookings and record any prepayments."],
  "Timely": ["Request a data export from Timely. Check which client details and appointment dates the files cover.", "https://help.gettimely.com/hc/en-gb/articles/20753162121239-How-to-request-and-access-your-Timely-data-export"],
  "Wix Bookings": ["Export your contacts from Wix Contacts as a CSV. Save your booking calendar separately.", "https://support.wix.com/en/article/wix-contacts-exporting-your-contacts"],
  "Other": ["Ask your booking provider for a client export with contact details and marketing preferences. Keep a secure backup."],
};
// The reference dropdown leaves out Vagaro even though it has a quick pick and a guide,
// which breaks that pick there; it is added in alphabetical order so the pick works.
const OPTIONS = ["Acuity Scheduling", "BookSI", "Booksy", "Boulevard", "Fresha", "GlossGenius", "Jane", "Mindbody", "Phorest", "SQUIRE", "Square", "StyleSeat", "Timely", "Vagaro", "Wix Bookings", "Other"];
const PICKS = ["Square", "Fresha", "Booksy", "BookSI", "Vagaro", "GlossGenius"];
const SQUARE_CHANNELS = "https://squareup.com/help/ca/en/article/5355-set-up-online-booking-with-square-appointments";
const ext = { target: "_blank", rel: "noopener" } as const;

function helpHref(name: string) {
  return "mailto:support@flatpurse.com?subject=" + encodeURIComponent("Switching to FlatPurse Flow") + "&body=" +
    encodeURIComponent("Hi Flow team, I’d like help moving from " + (name === "Other" ? "my current booking platform" : name) + " to Flow. Could you confirm which records you can transfer and how to share them securely?");
}

function steps(name: string): [string, React.ReactNode][] {
  const sq = name === "Square";
  const source = name === "Other" ? "your current platform" : name;
  const [text, link] = GUIDES[name];
  return [
    ["Save your client records", <>{text}{link && <> <a href={link} {...ext}>{name} {name === "BookSI" ? "support" : "guide"}</a></>}</>],
    ["Check upcoming appointments", sq
      ? "Save past visits under Appointments › Settings › History › Export. Separately list all future bookings, recurring visits and deposits."
      : `Save the calendar from ${source}, including recurring visits, staff assignments and deposits. Request past visit records separately.`],
    ["Set up FlatPurse Flow", <><a href="/signup" {...ext}>Create your account</a>, add services, prices and staff hours, then confirm with support which records can be imported.</>],
    ["Verify your calendar and payments", `Compare every upcoming visit with ${source}. Check prepaid balances, then test a booking, a reminder and checkout.`],
    ["Switch your booking links", <>{sq
      ? <>In Square, turn off online booking under Appointments › Online Booking › <a href={SQUARE_CHANNELS} {...ext}>Channels</a>.</>
      : `Pause new bookings on ${source}.`} Check for last-minute changes, stop duplicate reminders and update your website, Google and social profiles.</>],
  ];
}

function FolderArt() {
  return (
    <svg className="art" viewBox="0 0 560 460" role="img" aria-label="A Flow folder holding client, service and booking records">
      <defs>
        <linearGradient id="sw-back" x2=".4" y2="1"><stop stopColor="#b289ff" /><stop offset="1" stopColor="#5520c8" /></linearGradient>
        <linearGradient id="sw-front" x2=".35" y2="1"><stop stopColor="#ac7bff" /><stop offset=".55" stopColor="#8039fa" /><stop offset="1" stopColor="#6020d7" /></linearGradient>
        <filter id="sw-s" x="-50%" y="-50%" width="200%" height="220%"><feDropShadow dx="0" dy="10" stdDeviation="11" floodColor="#3b0e8a" floodOpacity=".19" /></filter>
        <filter id="sw-w"><feFlood floodColor="white" /><feComposite in2="SourceAlpha" operator="in" /></filter>
        <path id="sw-star" d="M0 -17Q2 -2 15 0Q2 2 0 17Q-2 2 -15 0Q-2 -2 0 -17" />
      </defs>
      <ellipse cx="289" cy="237" rx="278" ry="148" transform="rotate(-28 289 237)" fill="none" stroke="white" strokeWidth="2" strokeDasharray="6 8" />
      <use href="#sw-star" x="71" y="128" fill="#9f63ff" />
      <use href="#sw-star" x="487" y="95" fill="#793add" />
      <use href="#sw-star" x="108" y="397" fill="white" />
      <g transform="rotate(-6 280 240)" filter="url(#sw-s)">
        <path fill="url(#sw-back)" d="M99 360V141Q99 118 123 118H224Q237 118 246 131L259 147H446Q468 147 468 171V360Z" />
        <g transform="rotate(14 300 223)" filter="url(#sw-s)">
          <rect x="185" y="48" width="259" height="220" rx="20" fill="#fff" />
          <g stroke="#6e33d3" strokeWidth="3" fill="none" strokeLinecap="round"><rect x="207" y="70" width="25" height="24" rx="5" /><path d="M208 79h23m-18 -13v8m13 -8v8" /></g>
          <text x="245" y="90" fontSize="19" fontWeight="650">Appointments</text>
          <path stroke="#ece5fb" strokeWidth="9" strokeLinecap="round" d="M211 115H409M211 136H380" />
        </g>
        <g transform="rotate(-5 240 170)" filter="url(#sw-s)">
          <rect x="127" y="102" width="270" height="182" rx="18" fill="#f7f4ff" />
          <path d="M150 125h24m-24 8h18m-18 8h24" stroke="#7f36df" strokeWidth="3" strokeLinecap="round" />
          <text x="190" y="141" fontSize="20" fontWeight="650">Services</text>
        </g>
        <g filter="url(#sw-s)">
          <rect x="147" y="162" width="293" height="148" rx="18" fill="white" />
          <g stroke="#722ee3" strokeWidth="3" fill="none"><circle cx="183" cy="187" r="7" /><path d="M171 207q1-10 12-10t12 10" /></g>
          <text x="210" y="202" fontSize="20" fontWeight="650">Clients</text>
          <path d="M175 226h174m-174 22h202" stroke="#eee8fa" strokeWidth="10" strokeLinecap="round" />
        </g>
        <path d="M101 364L83 232Q80 209 104 209H217Q230 209 240 222L253 239Q261 248 275 248H465Q484 248 481 270L465 379Q462 403 437 403H135Q105 403 101 364Z" fill="url(#sw-front)" stroke="#caa6ff" strokeWidth="2" />
        <image href="/switch-mark.svg" x="240" y="294" width="87" height="55" filter="url(#sw-w)" />
      </g>
      <g filter="url(#sw-s)">
        <circle cx="450" cy="341" r="49" fill="white" />
        <circle cx="450" cy="341" r="37" fill="#cdf6e5" />
        <path d="M433 340l12 12 22-24" stroke="#107c60" strokeWidth="7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

export function SwitchClient() {
  const [name, setName] = useState("Square");
  const [done, setDone] = useState<boolean[]>([]);
  const key = "flow-switch-" + name;

  useEffect(() => {
    try { setDone(JSON.parse(localStorage.getItem(key) || "[]") || []); } catch { setDone([]); }
  }, [key]);

  const save = (v: boolean[]) => {
    setDone(v);
    try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ }
  };

  const pick = (p: string) => {
    setName(p);
    if (window.innerWidth <= 760) document.getElementById("sw-heading")?.scrollIntoView({ block: "center" });
  };

  const sq = name === "Square";
  const n = done.filter(Boolean).length;
  const help = helpHref(name);

  return (
    <>
      <div className="sw-hero">
        <div className="sw-wrap sw-grid">
          <div>
            <div className="eyebrow">Free migration support</div>
            <h1>Switch to Flow.<br /><em>Keep your<br />bookings.</em></h1>
            <p>Bring your clients, services and upcoming appointments to FlatPurse Flow. We’ll help you check every booking before you switch.</p>
            <div className="actions">
              <a className="btn" href="#plan">Plan my switch</a>
              <a className="textlink" href={help}>Get migration help</a>
            </div>
            <small>Keep your current account open until you’re ready.</small>
          </div>
          <FolderArt />
        </div>
      </div>

      <section className="sw-wrap sw-section" id="plan">
        <div>
          <div className="eyebrow">Switching guide</div>
          <h2>Where are you<br />switching from?</h2>
          <p>Choose your platform to see how to prepare your records. We’ll confirm what can be transferred before you move.</p>
          <div className="picks" role="group" aria-label="Quick platform selection">
            {PICKS.map(p => (
              <button key={p} type="button" aria-pressed={p === name} onClick={() => pick(p)}>{p}</button>
            ))}
          </div>
          <label htmlFor="provider">All booking platforms</label>
          <div className="select">
            <select id="provider" value={name} onChange={e => setName(e.target.value)}>
              {OPTIONS.map(o => <option key={o}>{o}</option>)}
            </select>
          </div>
          <p>Need help with your records?</p>
          <a className="textlink" id="help" href={help}>Email the Flow team</a>
        </div>

        <div className="panel">
          <div className="row">
            <h3 id="sw-heading">{name === "Other" ? "Switching checklist" : `${name} checklist`}</h3>
            <small aria-live="polite">{n === 5 ? "Complete" : `${n} of 5 done`}</small>
          </div>
          <progress aria-label="Checklist progress" max={5} value={n} />
          <div>
            {steps(name).map(([title, desc], i) => (
              <label className="item" key={title}>
                <input
                  type="checkbox"
                  checked={!!done[i]}
                  onChange={e => { const v = [...done]; v[i] = e.target.checked; save(v); }}
                />
                <span><b>{title}</b><small>{desc}</small></span>
              </label>
            ))}
          </div>
          <div className="row">
            <button type="button" onClick={() => window.print()}>Print checklist</button>
            <button type="button" onClick={() => save([])}>Reset progress</button>
          </div>
        </div>
      </section>

      <div className="sw-faq" id="faq">
        <section className="sw-wrap sw-section">
          <div>
            <div className="eyebrow">FAQs</div>
            <h2>Before you switch</h2>
          </div>
          <div className="sw-questions">
            <details>
              <summary>{sq ? "When should I deactivate Square?" : "When should I close my old account?"}</summary>
              {sq
                ? <p>Keep Square open while you reconcile payouts, refunds, disputes and unused balances. Cancel paid subscriptions separately. You can keep the free account for your records. Only the owner can <a href="https://squareup.com/help/ca/en/article/3819-deactivate-your-account">deactivate Square</a>, and that decision is permanent.</p>
                : <p>Keep your old account open until you’ve checked upcoming visits, saved your records and settled outstanding payments. Review cancellation terms and any remaining subscription charges with your provider.</p>}
            </details>
            <details>
              <summary>Will my clients need to rebook?</summary>
              <p>Once you’ve verified an appointment in Flow, the client can keep that time. Check recurring visits and deposits individually. Send the new booking link and explain how to change an existing appointment.</p>
            </details>
            <details>
              <summary>What happens to deposits and gift cards?</summary>
              <p>Save a list of outstanding balances and match deposits to the right appointments. Agree on how to honour each balance with the Flow team before switching. Don’t assume balances transfer automatically.</p>
            </details>
            <details>
              <summary>How do I share my client list safely?</summary>
              <p>Ask support for a secure transfer method. Keep client files, card details and passwords out of email. Carry over marketing preferences and opt-outs, and confirm how clients can securely add a payment method if needed.</p>
            </details>
            <details>
              <summary>How much does the switch cost?</summary>
              <p>Migration guidance is free. Ask the team which records they can help transfer before you choose a <a href="/pricing">Flow plan</a>.</p>
            </details>
          </div>
        </section>
      </div>
    </>
  );
}
