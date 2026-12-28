"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Banknote, CheckCircle2, ChevronLeft, CreditCard, MessageSquare, QrCode, Smartphone, X } from "lucide-react";
import { bookNextVisit, getCheckoutInfo, getCheckoutStatus, getNextVisitSuggestion, startClientCheckout, type CheckoutInfo } from "./checkoutActions";
import { completeAppointment, sendAppointmentReceipt } from "./actions";
import type { NextSuggestion } from "@/lib/checkout/nextVisit";
import { tipFor } from "@/lib/checkout/totals";
import { cancelOnReader, payOnReader } from "@/lib/terminal/webReader";
import { chargeInPerson } from "@/lib/terminal/nativeBridge";
import { canTapToPay } from "@/lib/terminal/tapToPay";
import { HowToTap, seenHowToTap } from "@/components/HowToTap";

type Appt = { id: string; name: string; phone: string; service: string };
type Stage =
  | { at: "choose" }
  | { at: "qr"; qr: string }
  | { at: "link" }
  | { at: "reader"; step: "connecting" | "waiting" | "processing"; label: string }
  | { at: "howto" }
  | { at: "tip"; method: "cash" | "tap" }
  | { at: "paid"; total: number; tip: number; method: string }
  | { at: "next"; s: NextSuggestion };

const money = (n: number) => `C$${n.toFixed(2)}`;
const METHOD_LABEL: Record<string, string> = { qr: "Paid by QR code", link: "Paid by text link", reader: "Paid on the card reader", interac: "Paid by Interac", tap: "Paid by Tap to Pay", cash: "Paid in cash", card: "Paid by card" };

const primary: React.CSSProperties = { width: "100%", minHeight: 48, padding: "13px", borderRadius: 13, border: "none", background: "rgb(109,40,217)", color: "white", fontSize: 14.5, fontWeight: 800, cursor: "pointer" };
const quiet: React.CSSProperties = { width: "100%", minHeight: 44, padding: "11px", borderRadius: 13, border: "1px solid var(--dw1)", background: "var(--dsurface2)", color: "var(--dtext)", fontSize: 13.5, fontWeight: 700, cursor: "pointer" };
const off: React.CSSProperties = { opacity: 0.55, cursor: "default" };

/** Rings up a visit: the client pays by QR code, text link, card reader or cash, then books again. */
export function CheckoutSheet({ appt, stripeTerminalLocationId, onClose, onCompleted }: { appt: Appt; stripeTerminalLocationId?: string | null; onClose: () => void; onCompleted: () => void }) {
  const [info, setInfo] = useState<CheckoutInfo | null>(null);
  const [stage, setStage] = useState<Stage>({ at: "choose" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState(Boolean(appt.phone));
  const [tipPct, setTipPct] = useState<number | "custom">(0);
  const [customTip, setCustomTip] = useState("");
  const settled = useRef(false);
  const first = appt.name.split(" ")[0];

  useEffect(() => {
    let live = true;
    getCheckoutInfo(appt.id).then((r) => {
      if (!live) return;
      if (r.info) setInfo(r.info); else setError(r.error ?? "Couldn't load this bill");
    }).catch(() => live && setError("Couldn't load this bill. Check your connection."));
    return () => { live = false; };
  }, [appt.id]);

  const paid = useCallback((total: number, tip: number, method: string) => {
    if (settled.current) return;
    settled.current = true;
    setError(null);
    setStage({ at: "paid", total, tip, method });
    // A receipt that fails to send must not look like a failed payment.
    if (receipt && appt.phone) sendAppointmentReceipt({ clientPhone: appt.phone, clientName: appt.name, serviceName: appt.service, amount: total, appointmentId: appt.id }).catch(() => {});
  }, [receipt, appt]);

  const check = useCallback(async () => {
    const r = await getCheckoutStatus(appt.id).catch(() => null);
    if (r?.paid) paid(r.total ?? 0, r.tip ?? 0, r.method ?? "card");
    return Boolean(r?.paid);
  }, [appt.id, paid]);

  // While the client pays on their own phone, ask every 3 seconds if it went through.
  const waiting = stage.at === "qr" || stage.at === "link";
  useEffect(() => {
    if (!waiting) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => { if (stop || await check() || stop) return; timer = setTimeout(tick, 3000); };
    timer = setTimeout(tick, 3000);
    return () => { stop = true; clearTimeout(timer); };
  }, [waiting, check]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Try again."); }
    setBusy(false);
  };

  const sendToPhone = (channel: "qr" | "link") => run(async () => {
    const r = await startClientCheckout(appt.id, channel);
    if (r.error) { setError(r.error); return; }
    setStage(channel === "qr" ? { at: "qr", qr: r.qr! } : { at: "link" });
  });

  const reader = (r: CheckoutInfo["readers"][number]) => run(async () => {
    setStage({ at: "reader", step: "connecting", label: r.label });
    try {
      const res = await fetch("/api/terminal/create-payment-intent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appointmentId: appt.id, channel: "reader" }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error ?? "Couldn't start the payment");
      await payOnReader({ stripeReaderId: r.stripeId, clientSecret: d.clientSecret, tipOn: d.tipsOn, tipBaseCents: d.tipBaseCents, onStep: (step) => setStage({ at: "reader", step, label: r.label }) });
      if (!await check()) throw new Error("The card was charged but this screen didn't update. Close it and open the booking again before charging twice.");
    } catch (e) {
      // It may have gone through even if this screen lost the connection.
      if (await check()) return;
      setStage({ at: "choose" });
      throw e;
    }
  });

  const tip = tipPct === "custom" ? parseFloat(customTip) || 0 : info ? tipFor(tipPct, info.beforeTax) : 0;
  const total = Math.round(((info?.due ?? 0) + tip) * 100) / 100;

  const closeByHand = (method: "cash" | "tap") => run(async () => {
    if (method === "tap") {
      if (!stripeTerminalLocationId) throw new Error("Set up Tap to Pay in Settings > Payments first");
      await chargeInPerson({ appointmentId: appt.id, tip, locationId: stripeTerminalLocationId });
      if (!await check()) throw new Error("The card was charged but this screen didn't update. Close it and open the booking again before charging twice.");
      return;
    }
    const r = await completeAppointment(appt.id, { tipAmount: tip, paymentMethod: "cash" });
    if (r.error) throw new Error(r.error);
    paid((info?.paid ?? 0) + total, tip, "cash");
  });

  const toNext = () => run(async () => {
    const s = info?.bookNext ? await getNextVisitSuggestion(appt.id) : null;
    if (s) setStage({ at: "next", s }); else onCompleted();
  });

  const busyWithCard = stage.at === "reader" && stage.step === "processing";
  const done = stage.at === "paid" || stage.at === "next";
  const close = () => { if (stage.at === "reader") cancelOnReader(); if (done) onCompleted(); else onClose(); };
  const back = () => { setError(null); if (stage.at === "reader") cancelOnReader(); setStage({ at: "choose" }); };

  return createPortal(
    <div className="apt-modal-overlay" style={{ position: "fixed", inset: 0, zIndex: 320, background: "var(--dscrim-l, rgba(0,0,0,0.75))", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center" }} onClick={busy || waiting || done ? undefined : close}>
      <div role="dialog" aria-modal="true" aria-label={`Checkout for ${appt.name}`} className="apt-sheet apt-sheet-scroll" style={{ background: "var(--dm1)", border: "1px solid var(--dw1)", borderRadius: 22, width: "100%", maxWidth: 440, padding: "24px 24px 22px", margin: 20, boxShadow: "var(--dshadow-l, 0 24px 80px rgba(0,0,0,0.7))" }} onClick={(e) => e.stopPropagation()}>
        <div className="apt-sheet-grabber" />

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 18 }}>
          {!done && stage.at !== "choose" && !busyWithCard && (
            <button type="button" onClick={back} aria-label="Back to ways to pay" style={{ background: "var(--dsurface3)", border: "none", borderRadius: 10, width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "var(--dtext)", flexShrink: 0 }}><ChevronLeft size={18} /></button>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ color: "var(--dtext)", fontSize: 18, fontWeight: 800, margin: 0, letterSpacing: "-0.02em" }}>{stage.at === "next" ? "Book the next visit" : stage.at === "paid" ? "Paid" : "Checkout"}</h2>
            <p style={{ color: "var(--dw5)", fontSize: 13, margin: "2px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{appt.name}, {appt.service}</p>
          </div>
          {!busyWithCard && <button type="button" onClick={close} aria-label="Close" style={{ background: "var(--dsurface3)", border: "none", borderRadius: 10, width: 36, height: 36, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "var(--dtext)", flexShrink: 0 }}><X size={16} /></button>}
        </div>

        {stage.at === "choose" && !info && !error && <p style={{ color: "var(--dw5)", fontSize: 13.5, margin: "18px 0" }}>Loading the bill...</p>}

        {stage.at === "choose" && info && (
          <>
            <Bill info={info} />
            {info.due === 0 && (
              <button type="button" disabled={busy} onClick={() => closeByHand("cash")} style={{ ...primary, marginBottom: 14, ...(busy ? off : {}) }}>Already paid, close this visit</button>
            )}
            <p style={{ color: "var(--dtext)", fontSize: 13, fontWeight: 700, margin: "0 0 8px" }}>{info.due === 0 ? "Or take a tip" : "How is the client paying?"}</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {info.qr && <Way icon={QrCode} title="QR code" sub="They scan it and pay on their phone" disabled={busy} onClick={() => sendToPhone("qr")} />}
              {info.link && <Way icon={MessageSquare} title="Text a link" sub={appt.phone ? `Sent to ${appt.phone}` : "Add a phone number to this client first"} disabled={busy || !appt.phone} onClick={() => sendToPhone("link")} />}
              {info.readers.map((r) => <Way key={r.id} icon={CreditCard} title={info.readers.length > 1 ? `Card reader: ${r.label}` : "Card reader"} sub="Tap, chip or Interac on your reader" disabled={busy} onClick={() => reader(r)} />)}
              {canTapToPay() && stripeTerminalLocationId && <Way icon={Smartphone} title="Tap to Pay" sub="They tap their card on this phone" disabled={busy} onClick={() => setStage(seenHowToTap() ? { at: "tip", method: "tap" } : { at: "howto" })} />}
              {info.due > 0 && <Way icon={Banknote} title="Cash" sub="You've collected it by hand" disabled={busy} onClick={() => setStage({ at: "tip", method: "cash" })} />}
            </div>
            {!info.qr && !info.link && !info.readers.length && (
              <p style={{ color: "var(--dw5)", fontSize: 12.5, margin: "12px 0 0" }}>To take cards, connect Stripe in <Link href="/dashboard/settings?tab=Payments" style={{ color: "var(--dpurple-text)", fontWeight: 700 }}>Settings, Payments</Link>.</p>
            )}
            {appt.phone && (
              <label style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 14, cursor: "pointer", color: "var(--dtext)", fontSize: 13 }}>
                <input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} style={{ width: 18, height: 18, accentColor: "rgb(109,40,217)" }} />
                Text a receipt when it&apos;s paid
              </label>
            )}
          </>
        )}

        {stage.at === "qr" && (
          <div style={{ textAlign: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={stage.qr} alt="QR code that opens this bill" width={240} height={240} style={{ borderRadius: 16, background: "white", padding: 8, maxWidth: "100%" }} />
            <p style={{ color: "var(--dtext)", fontSize: 15, fontWeight: 700, margin: "14px 0 4px" }}>Ask {first} to scan this</p>
            <p style={{ color: "var(--dw5)", fontSize: 13, margin: 0 }}>{info?.tipsOn ? "They pick a tip and pay on their phone." : "They pay on their phone."} This screen updates when it&apos;s done.</p>
          </div>
        )}

        {stage.at === "link" && (
          <div>
            <p style={{ color: "var(--dtext)", fontSize: 15, fontWeight: 700, margin: "0 0 4px" }}>Link sent to {appt.phone}</p>
            <p style={{ color: "var(--dw5)", fontSize: 13, margin: "0 0 16px" }}>{info?.tipsOn ? `${first} picks a tip and pays on their phone.` : `${first} pays on their phone.`} This screen updates when it&apos;s done. You can also close it: the visit is marked paid by itself.</p>
            <button type="button" onClick={onClose} style={quiet}>Close for now</button>
          </div>
        )}

        {stage.at === "reader" && (
          <div style={{ textAlign: "center", padding: "14px 0 4px" }}>
            <div style={{ width: 60, height: 60, borderRadius: 18, background: "rgb(109,40,217)", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: 14 }}><CreditCard size={26} color="white" /></div>
            <p style={{ color: "var(--dtext)", fontSize: 15, fontWeight: 700, margin: "0 0 4px" }}>
              {stage.step === "connecting" ? `Connecting to ${stage.label}...` : stage.step === "waiting" ? "Hand the reader to the client" : "Finishing the payment..."}
            </p>
            <p style={{ color: "var(--dw5)", fontSize: 13, margin: "0 0 16px" }}>
              {stage.step === "waiting" ? (info?.tipsOn ? "They pick a tip, then tap, insert or swipe." : "They tap, insert or swipe their card.") : stage.step === "processing" ? "Keep this screen open." : "This device and the reader need to be on the same Wi-Fi."}
            </p>
            {stage.step !== "processing" && <button type="button" onClick={back} style={quiet}>Pay another way</button>}
          </div>
        )}

        {stage.at === "howto" && <HowToTap onDone={() => setStage({ at: "tip", method: "tap" })} />}

        {stage.at === "tip" && info && (
          <>
            {info.tipsOn && (
              <div style={{ marginBottom: 16 }}>
                <p style={{ color: "var(--dtext)", fontSize: 13, fontWeight: 700, margin: "0 0 8px" }}>Tip</p>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 6 }}>
                  {[0, ...info.tipPresets, "custom" as const].map((p) => (
                    <button key={p} type="button" aria-pressed={tipPct === p} onClick={() => setTipPct(p)} style={{ minHeight: 44, borderRadius: 11, cursor: "pointer", fontSize: 13, fontWeight: 700, border: `1px solid ${tipPct === p ? "rgb(109,40,217)" : "var(--dw1)"}`, background: tipPct === p ? "rgb(109,40,217)" : "var(--dsurface2)", color: tipPct === p ? "white" : "var(--dtext)" }}>
                      {p === 0 ? "None" : p === "custom" ? "Other" : `${p}%`}
                    </button>
                  ))}
                </div>
                {tipPct === "custom" && <input inputMode="decimal" autoFocus aria-label="Tip amount in dollars" value={customTip} onChange={(e) => setCustomTip(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Tip in dollars" style={{ width: "100%", marginTop: 8, background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 11, padding: "12px 13px", color: "var(--dtext)", fontSize: 16, boxSizing: "border-box" }} />}
              </div>
            )}
            <Bill info={info} tip={tip} total={total} />
            <button type="button" disabled={busy} onClick={() => closeByHand(stage.method)} style={{ ...primary, ...(busy ? off : {}) }}>{busy ? "Saving..." : stage.method === "cash" ? `${money(total)} received in cash` : `Charge ${money(total)}`}</button>
          </>
        )}

        {stage.at === "paid" && (
          <div style={{ textAlign: "center" }}>
            <CheckCircle2 size={52} color="var(--dgreen-text)" strokeWidth={1.8} />
            <p style={{ color: "var(--dtext)", fontSize: 26, fontWeight: 800, margin: "10px 0 2px", letterSpacing: "-0.03em" }}>{money(stage.total)}</p>
            <p style={{ color: "var(--dw5)", fontSize: 13.5, margin: "0 0 20px" }}>{METHOD_LABEL[stage.method] ?? "Paid"}{stage.tip > 0 ? `, including a ${money(stage.tip)} tip` : ""}</p>
            <button type="button" disabled={busy} onClick={toNext} style={{ ...primary, ...(busy ? off : {}) }}>{busy ? "Finding a time..." : info?.bookNext === false ? "Done" : `Book ${first}'s next visit`}</button>
            {info?.bookNext !== false && <button type="button" onClick={onCompleted} style={{ ...quiet, marginTop: 8 }}>Done</button>}
          </div>
        )}

        {stage.at === "next" && <NextVisit id={appt.id} first={first} initial={stage.s} onDone={onCompleted} />}

        {error && <p role="alert" style={{ color: "var(--dred-text)", fontSize: 13, fontWeight: 600, margin: "14px 0 0" }}>{error}</p>}
      </div>
    </div>,
    document.body,
  );
}

function Way({ icon: Icon, title, sub, onClick, disabled }: { icon: typeof QrCode; title: string; sub: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={{ display: "flex", alignItems: "center", gap: 13, width: "100%", minHeight: 60, padding: "10px 14px", borderRadius: 14, border: "1px solid var(--dw1)", background: "var(--dsurface2)", textAlign: "left", cursor: "pointer", ...(disabled ? off : {}) }}>
      <Icon size={20} color="var(--dpurple-text)" strokeWidth={1.9} style={{ flexShrink: 0 }} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", color: "var(--dtext)", fontSize: 14.5, fontWeight: 700 }}>{title}</span>
        <span style={{ display: "block", color: "var(--dw5)", fontSize: 12.5, marginTop: 1 }}>{sub}</span>
      </span>
    </button>
  );
}

function Bill({ info, tip, total }: { info: CheckoutInfo; tip?: number; total?: number }) {
  const row = (label: string, value: string) => (
    <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "var(--dw6, var(--dw7))", fontSize: 13 }}><span>{label}</span><span style={{ fontVariantNumeric: "tabular-nums" }}>{value}</span></div>
  );
  return (
    <div style={{ background: "var(--dsurface2)", border: "1px solid var(--dw08)", borderRadius: 14, padding: "14px 16px", marginBottom: 16, display: "flex", flexDirection: "column", gap: 8 }}>
      {row("Service", money(info.beforeTax))}
      {info.taxLines.map((l) => row(`${l.label} (${l.rate}%)`, money(l.amount)))}
      {info.paid > 0 && row("Already paid", `-${money(info.paid)}`)}
      {tip !== undefined && tip > 0 && row("Tip", money(tip))}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, borderTop: "1px solid var(--dw08)", paddingTop: 9, marginTop: 1 }}>
        <span style={{ color: "var(--dtext)", fontSize: 14, fontWeight: 700 }}>{total === undefined && info.tipsOn && info.due > 0 ? "Due before tip" : "Due"}</span>
        <span style={{ color: "var(--dtext)", fontSize: 19, fontWeight: 800, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" }}>{money(total ?? info.due)}</span>
      </div>
    </div>
  );
}

function NextVisit({ id, first, initial, onDone }: { id: string; first: string; initial: NextSuggestion; onDone: () => void }) {
  const [s, setS] = useState(initial);
  const [pick, setPick] = useState(initial.pick);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const time = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: s.tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: s.tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(iso));

  if (s.bookedFor) {
    return (
      <>
        <p style={{ color: "var(--dtext)", fontSize: 15, fontWeight: 700, margin: "0 0 4px" }}>{first} is already booked</p>
        <p style={{ color: "var(--dw5)", fontSize: 13.5, margin: "0 0 18px" }}>{day(s.bookedFor)} at {time(s.bookedFor)}</p>
        <button type="button" onClick={onDone} style={primary}>Done</button>
      </>
    );
  }

  const changeDate = async (date: string) => {
    if (!date) return;
    setBusy(true); setError(null);
    try {
      const n = await getNextVisitSuggestion(id, date);
      if (n) { setS(n); setPick(n.pick); }
    } catch { setError("Couldn't load times for that day. Try again."); }
    setBusy(false);
  };
  const book = async () => {
    if (!pick) return;
    setBusy(true); setError(null);
    try {
      const r = await bookNextVisit(id, pick);
      if (!r.error) { onDone(); return; }
      setError(r.error);
    } catch { setError("Couldn't book that time. Try again."); }
    setBusy(false);
  };

  return (
    <>
      <p style={{ color: "var(--dw5)", fontSize: 13.5, margin: "0 0 14px" }}>
        {s.fromHistory ? `${first} usually comes every ${s.cycleDays / 7} ${s.cycleDays === 7 ? "week" : "weeks"}, so we picked that date.` : `First visit, so we picked ${s.cycleDays / 7} weeks from now.`}
      </p>
      <label style={{ display: "block", color: "var(--dtext)", fontSize: 13, fontWeight: 700 }}>
        Date
        <input type="date" value={s.date} disabled={busy} onChange={(e) => changeDate(e.target.value)} style={{ display: "block", width: "100%", marginTop: 6, background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 11, padding: "12px 13px", color: "var(--dtext)", fontSize: 16, boxSizing: "border-box", colorScheme: "light dark" }} />
      </label>
      <div style={{ margin: "14px 0 18px" }}>
        {s.slots.length ? (
          <div role="group" aria-label="Times" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(92px,1fr))", gap: 6, maxHeight: 200, overflowY: "auto" }}>
            {s.slots.map((t) => <button key={t} type="button" aria-pressed={pick === t} onClick={() => setPick(t)} style={{ minHeight: 44, borderRadius: 11, cursor: "pointer", fontSize: 13, fontWeight: 700, border: `1px solid ${pick === t ? "rgb(109,40,217)" : "var(--dw1)"}`, background: pick === t ? "rgb(109,40,217)" : "var(--dsurface2)", color: pick === t ? "white" : "var(--dtext)" }}>{time(t)}</button>)}
          </div>
        ) : <p style={{ color: "var(--dw5)", fontSize: 13.5, margin: 0 }}>No open times that day. Pick another date.</p>}
      </div>
      <button type="button" disabled={busy || !pick} onClick={book} style={{ ...primary, ...(busy || !pick ? off : {}) }}>{pick ? `Book ${day(pick)} at ${time(pick)}` : "Pick a time"}</button>
      <button type="button" onClick={onDone} style={{ ...quiet, marginTop: 8 }}>Not now</button>
      {error && <p role="alert" style={{ color: "var(--dred-text)", fontSize: 13, fontWeight: 600, margin: "12px 0 0" }}>{error}</p>}
    </>
  );
}
