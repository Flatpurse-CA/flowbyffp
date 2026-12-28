"use client";

import { useState, useTransition } from "react";
import { OnTop } from "@/components/OnTop";
import { DASH_ROWS, SmartDefaultRow } from "@/components/SmartDefaultRow";
import type { DefaultKey, MessagePreview } from "@/lib/smartDefaults";
import { confirmMessages, setDefault } from "./settings/defaultsActions";

export type ReviewItem = { key: DefaultKey; title: string; preview: MessagePreview };

/** First login: every message Flow sends on its own, word for word, each with its own switch. */
export function MessagesReview({ items }: { items: ReviewItem[] }) {
  const [on, setOn] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((i) => [i.key, true])));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [askFirst, setAskFirst] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  if (hidden) return null;

  const flip = async (key: DefaultKey, next: boolean) => {
    setOn((s) => ({ ...s, [key]: next }));
    setNotes((n) => ({ ...n, [key]: "" }));
    const r = await setDefault(key, next).catch(() => ({ error: "Couldn't save that. Check your connection." }));
    if (r.error) { setOn((s) => ({ ...s, [key]: !next })); setNotes((n) => ({ ...n, [key]: r.error! })); }
  };
  const count = Object.values(on).filter(Boolean).length;
  const group = (to: "client" | "you", title: string) => {
    const list = items.filter((i) => i.preview.to === to);
    if (!list.length) return null;
    return (
      <section>
        <h3 style={{ color: "var(--dtext)", fontSize: 17, fontWeight: 800, letterSpacing: "-0.02em", margin: "0 0 2px" }}>{title}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", columnGap: 40 }}>
          {list.map((i) => <SmartDefaultRow key={i.key} title={i.title} line={i.preview.when} on={on[i.key]} onChange={(v) => flip(i.key, v)} note={notes[i.key]} preview={i.preview} openPreview />)}
        </div>
      </section>
    );
  };

  return (
    <OnTop>
    <div role="dialog" aria-modal="true" aria-label="Messages Flow sends for you" style={{ ...DASH_ROWS, position: "fixed", inset: 0, zIndex: 390, background: "var(--dring)", overflowY: "auto" }}>
      <div style={{ padding: "calc(env(safe-area-inset-top, 0px) + 32px) clamp(16px, 4vw, 56px) 28px", display: "flex", flexDirection: "column", gap: 28 }}>
        <div>
          <h2 style={{ color: "var(--dtext)", fontSize: "clamp(26px, 5vw, 34px)", fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.12, margin: 0 }}>Here&apos;s every message Flow will send for you</h2>
          <p style={{ color: "var(--dw6, var(--dw7))", fontSize: 15, lineHeight: 1.5, margin: "8px 0 0", maxWidth: 640 }}>These are the real words. Turn off anything you don&apos;t want. Clients can opt out of every offer, and no texts go out between 9 p.m. and 8 a.m.</p>
        </div>
        {group("client", "To your clients")}
        {group("you", "To you")}
      </div>
      <div style={{ position: "sticky", bottom: 0, background: "var(--dring)", borderTop: "1px solid var(--dw1)", padding: "14px clamp(16px, 4vw, 56px) calc(env(safe-area-inset-bottom, 0px) + 16px)", display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, flex: "1 1 280px", color: "var(--dtext)", fontSize: 14.5, cursor: "pointer" }}>
          <input type="checkbox" checked={askFirst} onChange={(e) => setAskFirst(e.target.checked)} style={{ width: 20, height: 20, accentColor: "rgb(109,40,217)" }} />
          Ask me before each AutoPilot message for the first 14 days
        </label>
        {error && <p role="alert" style={{ color: "var(--dred-text)", fontSize: 14, fontWeight: 600, margin: 0 }}>{error}</p>}
        <button type="button" disabled={pending} onClick={() => start(async () => { const r = await confirmMessages(askFirst); if (r.error) setError(r.error); else setHidden(true); })}
          style={{ minHeight: 52, padding: "0 28px", borderRadius: 14, border: "none", background: "rgb(109,40,217)", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer", opacity: pending ? 0.6 : 1 }}>
          {pending ? "Saving..." : count === 0 ? "Keep them all off" : count === items.length ? "Looks good, keep them on" : `Keep ${count} on`}
        </button>
      </div>
    </div>
    </OnTop>
  );
}
