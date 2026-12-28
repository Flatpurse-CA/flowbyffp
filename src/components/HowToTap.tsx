"use client";

import { Capacitor } from "@capacitor/core";

const SEEN = "flow-how-to-tap-seen";
export const seenHowToTap = () => { try { return localStorage.getItem(SEEN) === "1"; } catch { return false; } };

/**
 * Apple reviews this screen before it approves Tap to Pay, and Stripe asks for the
 * same teaching on Android. Shown before the first tap payment and from Settings.
 */
export function HowToTap({ onDone, done = "Got it" }: { onDone: () => void; done?: string }) {
  const iphone = Capacitor.getPlatform() !== "android";
  const steps = [
    { t: "Check the amount", d: "Pick the tip with your client, then press Charge." },
    { t: "Hold out your phone", d: iphone ? "Your client holds their card or phone flat against the top of your iPhone, near the contactless symbol." : "Your client holds their card or phone flat against the spot the screen points to, usually the back of your phone." },
    { t: "Keep it still until it says done", d: "It takes a second or two. Cards, Apple Pay, Google Pay and Interac all work the same way." },
    { t: "If it asks for a PIN", d: "Hand the phone to your client to type it. Some Canadian cards have to be inserted, which a phone can't do. Take those by QR code, text link or card reader." },
  ];
  return (
    <div>
      <ol style={{ listStyle: "none", margin: "0 0 20px", padding: 0, display: "flex", flexDirection: "column", gap: 16 }}>
        {steps.map((s, i) => (
          <li key={s.t} style={{ display: "flex", gap: 13 }}>
            <span aria-hidden style={{ width: 28, height: 28, borderRadius: 14, flexShrink: 0, background: "rgb(109,40,217)", color: "white", fontSize: 14, fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center" }}>{i + 1}</span>
            <span>
              <span style={{ display: "block", color: "var(--dtext)", fontSize: 15, fontWeight: 700, lineHeight: "28px" }}>{s.t}</span>
              <span style={{ display: "block", color: "var(--dw6, var(--dw7))", fontSize: 13.5, lineHeight: 1.5 }}>{s.d}</span>
            </span>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => { try { localStorage.setItem(SEEN, "1"); } catch { /* storage blocked */ } onDone(); }} style={{ width: "100%", minHeight: 48, borderRadius: 13, border: "none", background: "rgb(109,40,217)", color: "white", fontSize: 14.5, fontWeight: 800, cursor: "pointer", fontFamily: "inherit" }}>{done}</button>
    </div>
  );
}
