"use client";

import { useState, useTransition, useSyncExternalStore } from "react";
import { HowToTap } from "@/components/HowToTap";
import { canTapToPay } from "@/lib/terminal/tapToPay";
import Link from "next/link";
import { DASH_ROWS, SmartDefaultRow } from "@/components/SmartDefaultRow";
import { ReaderSetup } from "@/components/ReaderSetup";
import { SMART_DEFAULTS, defaultsState, type DefaultKey, type DefaultsRow, type MessagePreview } from "@/lib/smartDefaults";
import type { PairedReader } from "./readerActions";
import { DepositFields } from "./DepositFields";
import { saveDeposit, saveReviewDelay, saveTipPresets, setDefault, type DepositInput } from "./defaultsActions";

export type SmartSettingsData = {
  row: DefaultsRow;
  previews: Partial<Record<DefaultKey, MessagePreview>>;
  readers: PairedReader[];
  deposit: DepositInput;
};

const card: React.CSSProperties = { ...DASH_ROWS, background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16, padding: "20px 24px" };
const h3: React.CSSProperties = { color: "var(--dtext)", fontSize: 16, fontWeight: 800, letterSpacing: "-0.01em", margin: 0 };
const sub: React.CSSProperties = { color: "var(--dw6, var(--dw7))", fontSize: 13.5, lineHeight: 1.5, margin: "3px 0 0" };
const save: React.CSSProperties = { minHeight: 44, padding: "0 20px", borderRadius: 11, border: "none", background: "rgb(109,40,217)", color: "white", fontSize: 14, fontWeight: 700, cursor: "pointer" };
const number: React.CSSProperties = { width: 84, height: 44, boxSizing: "border-box", background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 11, padding: "0 12px", color: "var(--dtext)", fontSize: 15 };

const noChange = () => () => {};

/** Switches that save as soon as they are tapped, for a set of automated features. */
export function DefaultToggles({ keys, data, titles }: { keys: DefaultKey[]; data: SmartSettingsData; titles?: Partial<Record<DefaultKey, string>> }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => defaultsState(data.row));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const flip = async (key: DefaultKey, next: boolean) => {
    setOn((s) => ({ ...s, [key]: next }));
    setNotes((n) => ({ ...n, [key]: "" }));
    const r = await setDefault(key, next).catch(() => ({ error: "Couldn't save that. Check your connection." }));
    if (r.error) { setOn((s) => ({ ...s, [key]: !next })); setNotes((n) => ({ ...n, [key]: r.error! })); }
  };
  return (
    <>
      {keys.map((k, i) => {
        const d = SMART_DEFAULTS.find((x) => x.key === k)!;
        return <SmartDefaultRow key={k} title={titles?.[k] ?? d.title} line={d.line} on={on[k]} onChange={(v) => flip(k, v)} note={notes[k]} preview={data.previews[k]} last={i === keys.length - 1} />;
      })}
    </>
  );
}

function Saved({ msg }: { msg: { ok: boolean; text: string } | null }) {
  return msg ? <p role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--dgreen-text)" : "var(--dred-text)", fontSize: 13.5, fontWeight: 650, margin: 0 }}>{msg.text}</p> : null;
}

export function PaymentsSettings({ data, connected }: { data: SmartSettingsData; connected: boolean }) {
  const tapReady = useSyncExternalStore(noChange, canTapToPay, () => false);
  const [howTo, setHowTo] = useState(false);
  const [deposit, setDeposit] = useState(data.deposit);
  const [tips, setTips] = useState<(number | "")[]>(data.row.tip_presets ?? [15, 18, 20]);
  const [depositMsg, setDepositMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tipMsg, setTipMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <div style={card}>
        <h3 style={h3}>When clients book</h3>
        <p style={{ ...sub, marginBottom: 14 }}>{connected ? "What clients pay online to hold their spot." : "Starts once Stripe is connected."}</p>
        <DepositFields value={deposit} onChange={(d) => { setDeposit(d); setDepositMsg(null); }} />
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 16, flexWrap: "wrap" }}>
          <button type="button" disabled={pending} style={{ ...save, opacity: pending ? 0.6 : 1 }} onClick={() => start(async () => { const r = await saveDeposit(deposit); setDepositMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: "Saved" }); })}>Save</button>
          <Saved msg={depositMsg} />
          <Link href="/dashboard/settings/policy" style={{ color: "var(--dpurple-text)", fontSize: 13.5, fontWeight: 650, marginLeft: "auto" }}>Cancellation and no-show fees</Link>
        </div>
      </div>

      <div style={card}>
        <h3 style={h3}>Payments at the chair</h3>
        <p style={sub}>QR code and text link: 2.9% + 30¢. Card reader: 2.7% + 5¢, or 15¢ for Interac. You pay these to Stripe. Flow adds nothing.</p>
        <DefaultToggles keys={["pay_qr", "pay_link", "interac"]} data={data} />
        <div style={{ borderTop: "1px solid var(--dw08)", paddingTop: 13 }}>
          {!tapReady ? <p style={{ ...sub, margin: 0 }}>Tap to Pay on iPhone and Android coming soon.</p>
            : howTo ? <HowToTap onDone={() => setHowTo(false)} done="Close" />
            : <button type="button" onClick={() => setHowTo(true)} style={{ background: "none", border: "none", padding: 0, minHeight: 44, color: "var(--dpurple-text)", fontSize: 14, fontWeight: 650, cursor: "pointer", fontFamily: "inherit" }}>How to tap: Tap to Pay on this phone</button>}
        </div>
      </div>

      <div style={card}>
        <h3 style={h3}>Tips</h3>
        <DefaultToggles keys={["tips"]} data={data} titles={{ tips: "Ask for a tip" }} />
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
          {tips.map((t, i) => (
            <label key={i} style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--dtext)", fontSize: 15 }}>
              <input type="number" inputMode="numeric" min={1} max={50} aria-label={`Tip button ${i + 1}`} value={t} onChange={(e) => { setTips((l) => l.map((x, j) => (j === i ? (e.target.value === "" ? "" : Number(e.target.value)) : x))); setTipMsg(null); }} style={number} />%
            </label>
          ))}
          <button type="button" disabled={pending} style={{ ...save, opacity: pending ? 0.6 : 1 }} onClick={() => start(async () => { const r = await saveTipPresets(tips.map(Number)); if (r.presets) setTips(r.presets); setTipMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: "Saved" }); })}>Save</button>
          <Saved msg={tipMsg} />
        </div>
        <p style={{ ...sub, marginTop: 10 }}>Clients can always type their own amount. Shown on the QR code and text link page and on your card reader.</p>
      </div>

      <div style={card}>
        <h3 style={h3}>Card reader</h3>
        {connected ? <><p style={{ ...sub, marginBottom: 14 }}>Optional. Take tap, chip and Interac at the counter.</p><ReaderSetup initial={data.readers} /></> : <p style={sub}>Connect Stripe above, then pair your reader here.</p>}
      </div>
    </>
  );
}

export function BookingsSettings({ data }: { data: SmartSettingsData }) {
  return (
    <>
      <div style={card}>
        <h3 style={h3}>At checkout</h3>
        <DefaultToggles keys={["book_next"]} data={data} />
        <p style={{ ...sub, paddingTop: 2 }}>The date comes from how often that client usually visits. First-time clients get 4 weeks out. You can change it before booking.</p>
      </div>
      <div style={{ ...card, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 240px" }}>
          <h3 style={h3}>Booking policy</h3>
          <p style={sub}>Deposits, free cancellation window, late-cancel and no-show fees.</p>
        </div>
        <Link href="/dashboard/settings/policy" style={{ ...save, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Edit policy</Link>
      </div>
    </>
  );
}

export function ClientMessages({ data }: { data: SmartSettingsData }) {
  const [delay, setDelay] = useState(data.row.review_delay_hours ?? 2);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div style={card}>
      <h3 style={h3}>Messages to clients</h3>
      <DefaultToggles keys={["reminder_24h", "reminder_2h", "reviews"]} data={data} />
      <label style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", color: "var(--dtext)", fontSize: 14.5 }}>
        Ask for a review
        <select value={delay} onChange={async (e) => { const h = Number(e.target.value); const before = delay; setDelay(h); const r = await saveReviewDelay(h).catch(() => ({ error: "Couldn't save that. Try again." })); if (r.error) setDelay(before); setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: "Saved" }); }} style={{ ...number, width: "auto" }}>
          {[1, 2, 4, 24, 48].map((h) => <option key={h} value={h}>{h === 1 ? "1 hour" : `${h} hours`}</option>)}
        </select>
        after each visit
        <Saved msg={msg} />
      </label>
    </div>
  );
}

export function ActivityLink() {
  return (
    <div style={{ ...card, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 240px" }}>
        <h3 style={h3}>What Flow has done</h3>
        <p style={sub}>Every message, reminder and booking Flow handled for you, with the time and the result.</p>
      </div>
      <Link href="/dashboard/settings/activity" style={{ ...save, display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Open activity</Link>
    </div>
  );
}
