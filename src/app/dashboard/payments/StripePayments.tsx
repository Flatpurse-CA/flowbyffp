"use client";

import { useEffect, useRef, useState } from "react";
import { loadConnectAndInitialize, type StripeConnectInstance } from "@stripe/connect-js";
import { ConnectComponentsProvider, ConnectPayments } from "@stripe/react-connect-js";
import { useTheme } from "@/lib/theme-context";
import { paymentsSession } from "./refundActions";

const KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;

/** Reads the dashboard's own colours so Stripe's list matches light and dark. */
function look(el: HTMLElement) {
  const probe = document.createElement("span");
  el.appendChild(probe);
  const read = (v: string) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; };
  const variables = { colorPrimary: "rgb(109,40,217)", colorBackground: read("--dsurface1"), colorText: read("--dtext"), colorBorder: read("--dsurface3"), borderRadius: "10px", fontFamily: getComputedStyle(el).fontFamily };
  probe.remove();
  return { overlays: "dialog" as const, variables };
}

/** Stripe's embedded payments list: every card payment, with refunds, disputes and evidence. */
export function StripePayments() {
  const box = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const [instance, setInstance] = useState<StripeConnectInstance | null>(null);
  const [error, setError] = useState<string | null>(KEY ? null : "Card payments can't load right now.");
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!KEY || !box.current) return;
    let off = false;
    const el = box.current;
    // Ask once first, so a problem shows as a plain message instead of an empty box.
    paymentsSession().then((first) => {
      if (off) return;
      if (!first.clientSecret) { setError(first.error ?? "Couldn't load your card payments."); return; }
      let ready: string | undefined = first.clientSecret;
      setInstance(loadConnectAndInitialize({
        publishableKey: KEY,
        appearance: look(el),
        fetchClientSecret: async () => {
          const s = ready ?? (await paymentsSession()).clientSecret;
          ready = undefined;
          if (!s) throw new Error("No session");
          return s;
        },
      }));
    }).catch(() => { if (!off) setError("Couldn't load your card payments. Check your connection."); });
    return () => { off = true; };
  }, [attempt]);

  useEffect(() => {
    if (instance && box.current) instance.update({ appearance: look(box.current) });
  }, [theme, instance]);

  return (
    <section ref={box} style={{ background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16, padding: "18px 20px" }}>
      <h2 style={{ color: "var(--dtext)", fontSize: 16, fontWeight: 800, letterSpacing: "-0.01em", margin: 0 }}>Card payments and disputes</h2>
      <p style={{ color: "var(--dw6, var(--dw7))", fontSize: 13.5, lineHeight: 1.5, margin: "3px 0 14px" }}>Open a payment to refund it or answer a dispute. This list comes straight from Stripe.</p>
      {error ? (
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <p role="alert" style={{ color: "var(--dred-text)", fontSize: 14, fontWeight: 600, margin: 0 }}>{error}</p>
          {KEY && <button type="button" onClick={() => { setError(null); setAttempt((n) => n + 1); }} style={{ minHeight: 40, padding: "0 16px", borderRadius: 10, border: "1px solid var(--dw1)", background: "var(--dsurface2)", color: "var(--dtext)", fontSize: 14, fontWeight: 650, cursor: "pointer" }}>Try again</button>}
        </div>
      ) : (
        <>
          {!ready && <p role="status" style={{ color: "var(--dw6, var(--dw7))", fontSize: 14, margin: 0 }}>Loading your card payments...</p>}
          {instance && (
            <ConnectComponentsProvider connectInstance={instance}>
              <ConnectPayments onLoaderStart={() => setReady(true)} onLoadError={() => setError("Couldn't load your card payments. Try again in a minute.")} />
            </ConnectComponentsProvider>
          )}
        </>
      )}
    </section>
  );
}
