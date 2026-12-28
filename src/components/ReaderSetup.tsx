"use client";

import { useState } from "react";
import { CheckCircle2, CreditCard } from "lucide-react";
import { finishReaderTest, pairReader, startReaderTest, unpairReader, type PairedReader } from "@/app/dashboard/settings/readerActions";
import { cancelOnReader, payOnReader } from "@/lib/terminal/webReader";

const field: React.CSSProperties = { width: "100%", boxSizing: "border-box", height: 48, padding: "0 14px", borderRadius: 12, background: "var(--sd-card)", border: "1px solid var(--sd-line)", color: "var(--sd-text)", fontSize: 16, fontFamily: "inherit" };
const solid: React.CSSProperties = { minHeight: 46, padding: "0 20px", borderRadius: 12, border: "none", background: "var(--sd-accent)", color: "#fff", fontSize: 14.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const plain: React.CSSProperties = { ...solid, background: "var(--sd-card)", color: "var(--sd-text)", border: "1px solid var(--sd-line)" };
const labelText: React.CSSProperties = { display: "block", color: "var(--sd-text)", fontSize: 13.5, fontWeight: 650, marginBottom: 6 };
const small: React.CSSProperties = { color: "var(--sd-sub)", fontSize: 13.5, lineHeight: 1.5, margin: 0 };

/** Pairs a Stripe reader, runs a $1 test payment on it and refunds it. */
export function ReaderSetup({ initial, onTested }: { initial: PairedReader[]; onTested?: () => void }) {
  const [readers, setReaders] = useState(initial);
  const [code, setCode] = useState("");
  const [name, setName] = useState("Front desk");
  const [adding, setAdding] = useState(initial.length === 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (what: string, fn: () => Promise<string | undefined | void>) => {
    setBusy(what); setError(null);
    try { const e = await fn(); if (e) setError(e); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Try again."); }
    setBusy(null); setStep(null);
  };

  const pair = () => run("pair", async () => {
    const r = await pairReader(code, name);
    if (r.error || !r.reader) return r.error ?? "Couldn't pair the reader";
    setReaders((l) => [...l, r.reader!]); setCode(""); setAdding(false);
  });

  const test = (r: PairedReader) => run(`test-${r.id}`, async () => {
    setStep("Starting the test...");
    const s = await startReaderTest(r.id);
    if (s.error || !s.clientSecret) return s.error ?? "Couldn't start the test";
    const pi = await payOnReader({ stripeReaderId: r.stripeId, clientSecret: s.clientSecret, tipOn: false, onStep: (x) => setStep(x === "connecting" ? "Connecting to the reader..." : x === "waiting" ? "Tap or insert a credit card on the reader" : "Finishing up...") });
    const done = await finishReaderTest(r.id, pi);
    if (done.error) return done.error;
    setReaders((l) => l.map((x) => (x.id === r.id ? { ...x, tested: true } : x)));
    onTested?.();
  });

  const remove = (r: PairedReader) => run(`remove-${r.id}`, async () => {
    const x = await unpairReader(r.id);
    if (x.error) return x.error;
    setRemoving(null);
    setReaders((l) => { const left = l.filter((y) => y.id !== r.id); if (!left.length) setAdding(true); return left; });
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {readers.map((r) => (
        <div key={r.id} style={{ background: "var(--sd-card)", border: "1px solid var(--sd-line)", borderRadius: 14, padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <CreditCard size={20} color="var(--sd-link)" style={{ flexShrink: 0 }} />
            <div style={{ flex: "1 1 160px" }}>
              <p style={{ color: "var(--sd-text)", fontSize: 15, fontWeight: 650, margin: 0 }}>{r.label}</p>
              <p style={{ ...small, display: "flex", alignItems: "center", gap: 6 }}>{r.tested ? <><CheckCircle2 size={15} color="rgb(22,163,74)" /> Tested and ready</> : "Paired. Run a test payment before you use it."}</p>
            </div>
            {removing === r.id ? (
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" disabled={Boolean(busy)} onClick={() => remove(r)} style={{ ...solid, background: "rgb(185,28,28)" }}>{busy === `remove-${r.id}` ? "Removing..." : "Remove reader"}</button>
                <button type="button" onClick={() => setRemoving(null)} style={plain}>Keep</button>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" disabled={Boolean(busy)} onClick={() => test(r)} style={{ ...(r.tested ? plain : solid), opacity: busy ? 0.6 : 1 }}>{r.tested ? "Test again" : "Test with $1"}</button>
                <button type="button" disabled={Boolean(busy)} onClick={() => setRemoving(r.id)} style={plain}>Remove</button>
              </div>
            )}
          </div>
          {busy === `test-${r.id}` && step && (
            <div role="status" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 12 }}>
              <p style={{ color: "var(--sd-text)", fontSize: 14.5, fontWeight: 650, margin: 0 }}>{step}</p>
              <button type="button" onClick={() => cancelOnReader()} style={{ ...plain, minHeight: 40 }}>Cancel</button>
            </div>
          )}
          {!r.tested && busy !== `test-${r.id}` && <p style={{ ...small, marginTop: 10 }}>The $1 is refunded right away. Use a credit card, not Interac. This device and the reader need the same Wi-Fi.</p>}
        </div>
      ))}

      {adding ? (
        <form onSubmit={(e) => { e.preventDefault(); void pair(); }} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <p style={small}>Works with the BBPOS WisePOS E and the Stripe Reader S700. On the reader, swipe right from the left edge, tap Settings, enter 07139, then tap Generate pairing code.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
            <label><span style={labelText}>Code on the reader</span><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="quick-brown-fox" autoCapitalize="none" autoCorrect="off" spellCheck={false} style={field} /></label>
            <label><span style={labelText}>Name it</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} style={field} /></label>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" disabled={!code.trim() || Boolean(busy)} style={{ ...solid, opacity: !code.trim() || busy ? 0.55 : 1 }}>{busy === "pair" ? "Pairing..." : "Pair this reader"}</button>
            {readers.length > 0 && <button type="button" onClick={() => setAdding(false)} style={plain}>Cancel</button>}
          </div>
        </form>
      ) : (
        <div><button type="button" onClick={() => setAdding(true)} style={plain}>Pair another reader</button></div>
      )}
      {error && <p role="alert" style={{ color: "var(--sd-bad)", fontSize: 14, fontWeight: 600, margin: 0 }}>{error}</p>}
    </div>
  );
}
