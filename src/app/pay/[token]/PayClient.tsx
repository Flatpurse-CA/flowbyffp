"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Lock } from "lucide-react";
import { bookNextFromPay, startPayment } from "./actions";

const ACCENT = "#6d28d9";
const money = (n: number) => `C$${n.toFixed(2)}`;
const row: React.CSSProperties = { display: "flex", justifyContent: "space-between", gap: 16, fontSize: 15, padding: "5px 0" };
const primary: React.CSSProperties = { width: "100%", minHeight: 54, border: "none", borderRadius: 14, background: ACCENT, color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, fontFamily: "inherit" };

export function PayClient(p: {
  token: string; shopName: string; firstName: string; service: string; staff: string | null;
  beforeTax: number; taxLines: { label: string; amount: number }[]; paidBefore: number; due: number;
  tipsOn: boolean; tipPresets: number[]; state: "open" | "checking" | "paid" | "closed"; paidTotal: number; paidTip: number;
  next: { startsAt: string; tz: string } | null; bookUrl: string | null;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState<number | "custom" | "none" | null>(null);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState(false);

  // Back from Stripe before the payment has landed: check again until it does.
  useEffect(() => {
    if (p.state !== "checking") return;
    const t = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(t);
  }, [p.state, router]);

  const pctTip = (pct: number) => Math.round(p.beforeTax * pct) / 100;
  const tip = !p.tipsOn || choice === null || choice === "none" ? 0 : choice === "custom" ? Number(custom) || 0 : pctTip(choice);
  const total = Math.round((p.due + tip) * 100) / 100;

  const pay = async () => {
    setBusy(true); setError(null);
    const r = await startPayment(p.token, tip);
    if (r.url) { window.location.assign(r.url); return; }
    setBusy(false);
    setError(r.error ?? "Something went wrong. Try again.");
  };

  const tile = (on: boolean): React.CSSProperties => ({
    minHeight: 60, borderRadius: 14, border: `2px solid ${on ? ACCENT : "#e4e4e7"}`, background: on ? ACCENT : "#fff", color: on ? "#fff" : "#18181b",
    fontFamily: "inherit", fontSize: 16, fontWeight: 700, cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2,
  });

  return (
    <main style={{ minHeight: "100dvh", background: "#fff", color: "#18181b", fontFamily: "system-ui, -apple-system, sans-serif", padding: "40px 20px 32px", display: "flex", justifyContent: "center" }}>
      <div style={{ width: "100%", maxWidth: 440, display: "flex", flexDirection: "column", gap: 24 }}>
        {p.state === "closed" ? (
          <div>
            <h1 style={{ fontSize: 26, margin: "0 0 8px" }}>This booking is closed</h1>
            <p style={{ margin: 0, color: "#52525b", lineHeight: 1.6 }}>There&apos;s nothing to pay here. Ask {p.shopName} if that doesn&apos;t look right.</p>
          </div>
        ) : p.state === "checking" ? (
          <div role="status">
            <h1 style={{ fontSize: 26, margin: "0 0 8px" }}>Confirming your payment</h1>
            <p style={{ margin: 0, color: "#52525b", lineHeight: 1.6 }}>This takes a few seconds. Please don&apos;t pay again.</p>
          </div>
        ) : p.state === "paid" ? (
          <>
            <div>
              <span style={{ width: 52, height: 52, borderRadius: "50%", background: "#047857", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 18 }}><Check size={26} strokeWidth={3} /></span>
              <h1 style={{ fontSize: 28, margin: "0 0 6px", letterSpacing: "-0.02em" }}>Paid. Thank you, {p.firstName}.</h1>
              <p style={{ margin: 0, color: "#52525b", lineHeight: 1.6 }}>{money(p.paidTotal)} to {p.shopName} for your {p.service}{p.paidTip > 0 ? `, including a ${money(p.paidTip)} tip` : ""}.</p>
            </div>
            {booked ? (
              <p role="status" style={{ margin: 0, fontWeight: 600 }}>Your next visit is booked. See you then.</p>
            ) : p.next ? (
              <div style={{ borderTop: "1px solid #e4e4e7", paddingTop: 24, display: "flex", flexDirection: "column", gap: 14 }}>
                <div>
                  <h2 style={{ fontSize: 19, margin: "0 0 4px" }}>Book your next visit</h2>
                  <p style={{ margin: 0, color: "#52525b" }}>{new Intl.DateTimeFormat("en-CA", { timeZone: p.next.tz, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(p.next.startsAt))}{p.staff ? ` with ${p.staff.split(" ")[0]}` : ""}</p>
                </div>
                <button type="button" disabled={busy} style={{ ...primary, opacity: busy ? 0.6 : 1 }} onClick={async () => {
                  setBusy(true); setError(null);
                  const r = await bookNextFromPay(p.token, p.next!.startsAt);
                  setBusy(false);
                  if (r.error) setError(r.error); else setBooked(true);
                }}>{busy ? "Booking..." : "Book this time"}</button>
                {p.bookUrl && <a href={p.bookUrl} style={{ color: ACCENT, fontWeight: 600, fontSize: 15, textAlign: "center" }}>Pick another time</a>}
              </div>
            ) : null}
            {error && <p role="alert" style={{ margin: 0, color: "#b91c1c", fontSize: 14.5 }}>{error}</p>}
          </>
        ) : (
          <>
            <div>
              <p style={{ margin: "0 0 4px", color: "#52525b", fontSize: 15 }}>{p.shopName}</p>
              <h1 style={{ fontSize: 28, margin: 0, letterSpacing: "-0.02em" }}>Your bill, {p.firstName}</h1>
            </div>
            <div>
              <div style={row}><span>{p.service}{p.staff ? ` with ${p.staff.split(" ")[0]}` : ""}</span><span>{money(p.beforeTax)}</span></div>
              {p.taxLines.map((l) => <div key={l.label} style={{ ...row, color: "#52525b" }}><span>{l.label}</span><span>{money(l.amount)}</span></div>)}
              {p.paidBefore > 0 && <div style={{ ...row, color: "#047857" }}><span>Already paid</span><span>-{money(p.paidBefore)}</span></div>}
              {tip > 0 && <div style={{ ...row, color: "#52525b" }}><span>Tip</span><span>{money(tip)}</span></div>}
              <div style={{ ...row, borderTop: "1px solid #e4e4e7", marginTop: 8, paddingTop: 12, fontSize: 19, fontWeight: 800 }}><span>Total</span><span>{money(total)}</span></div>
            </div>
            {p.tipsOn && (
              <section aria-label="Tip">
                <h2 style={{ fontSize: 17, margin: "0 0 12px" }}>Add a tip</h2>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
                  {p.tipPresets.map((pct) => (
                    <button key={pct} type="button" aria-pressed={choice === pct} onClick={() => setChoice(pct)} style={tile(choice === pct)}>{pct}%<span style={{ fontSize: 13, fontWeight: 500 }}>{money(pctTip(pct))}</span></button>
                  ))}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
                  <button type="button" aria-pressed={choice === "custom"} onClick={() => setChoice("custom")} style={{ ...tile(choice === "custom"), minHeight: 50, fontSize: 15 }}>Custom</button>
                  <button type="button" aria-pressed={choice === "none"} onClick={() => setChoice("none")} style={{ ...tile(choice === "none"), minHeight: 50, fontSize: 15 }}>No tip</button>
                </div>
                {choice === "custom" && (
                  <label style={{ display: "block", marginTop: 12, fontSize: 14, fontWeight: 600 }}>Tip amount in dollars
                    <input autoFocus inputMode="decimal" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="10.00" style={{ width: "100%", boxSizing: "border-box", marginTop: 6, minHeight: 50, border: "2px solid #e4e4e7", borderRadius: 12, padding: "0 14px", fontSize: 17, fontFamily: "inherit", color: "#18181b", background: "#fff" }} />
                  </label>
                )}
              </section>
            )}
            {error && <p role="alert" style={{ margin: 0, color: "#b91c1c", fontSize: 14.5 }}>{error}</p>}
            <div>
              <button type="button" onClick={pay} disabled={busy || (p.tipsOn && choice === null)} style={{ ...primary, background: busy || (p.tipsOn && choice === null) ? "#a1a1aa" : ACCENT, cursor: busy || (p.tipsOn && choice === null) ? "default" : "pointer" }}>
                <Lock size={16} /> {busy ? "Opening..." : p.tipsOn && choice === null ? "Choose a tip to continue" : `Pay ${money(total)}`}
              </button>
              <p style={{ margin: "12px 0 0", color: "#52525b", fontSize: 13, textAlign: "center" }}>Paid securely through Stripe with a card, Apple Pay or Google Pay.</p>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
