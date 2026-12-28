"use client";

import { useState } from "react";
import Link from "next/link";
import { ReaderSetup } from "@/components/ReaderSetup";
import { ONBOARDING_ROWS } from "@/components/SmartDefaultRow";
import { startStripeOnboarding } from "@/app/dashboard/settings/actions";
import type { PairedReader } from "@/app/dashboard/settings/readerActions";

const solid: React.CSSProperties = { display: "flex", alignItems: "center", justifyContent: "center", width: "100%", minHeight: 54, borderRadius: 14, border: "none", background: "rgb(107,99,232)", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer", textDecoration: "none", fontFamily: "inherit" };

export function ReaderStep({ connected, started, readers, next }: { connected: boolean; started: boolean; readers: PairedReader[]; next: string }) {
  const [tested, setTested] = useState(readers.some((r) => r.tested));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    setBusy(true); setError(null);
    const r = await startStripeOnboarding("reader").catch(() => ({ url: undefined, error: "Couldn't open Stripe. Check your connection." }));
    if (r.url) { window.location.href = r.url; return; }
    setBusy(false); setError(r.error ?? "Couldn't open Stripe. Try again.");
  };

  return (
    <div style={{ ...ONBOARDING_ROWS, width: "100%", maxWidth: 520, margin: "0 auto", boxSizing: "border-box", padding: "8px 20px 48px", display: "flex", flexDirection: "column", gap: 22 }}>
      <div>
        <h1 style={{ color: "var(--auth-text)", fontSize: 30, fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.1, margin: 0 }}>{tested ? "Your reader is ready." : connected ? "Pair and test your card reader" : "Connect Stripe first"}</h1>
        <p style={{ color: "var(--auth-text-sub)", fontSize: 15, lineHeight: 1.5, margin: "8px 0 0" }}>
          {tested ? "Pick it at checkout and clients can tap, insert or use Interac."
            : connected ? "Turn the reader on and put it on the same Wi-Fi as this device."
            : started ? "Stripe still needs a few details, or is checking the ones you sent. Your reader pairs once that's done."
            : "Stripe pays the money into your bank. It takes about 5 minutes and brings you back here."}
        </p>
      </div>
      {connected && <ReaderSetup initial={readers} onTested={() => setTested(true)} />}
      {error && <p role="alert" style={{ color: "rgb(220,38,38)", fontSize: 14, fontWeight: 600, margin: 0 }}>{error}</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {!connected && <button type="button" onClick={connect} disabled={busy} style={{ ...solid, opacity: busy ? 0.6 : 1 }}>{busy ? "Opening Stripe..." : started ? "Continue with Stripe" : "Connect Stripe"}</button>}
        {tested ? <Link href={next} style={solid}>Continue</Link>
          : <Link href={next} style={{ color: "var(--auth-text-sub)", fontSize: 15, fontWeight: 650, padding: "10px 0", textAlign: "center", textDecoration: "none" }}>I&apos;ll do this later</Link>}
      </div>
    </div>
  );
}
