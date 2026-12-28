"use client";

import { useState } from "react";
import type { MessagePreview } from "@/lib/smartDefaults";

/** Colours for the shared rows. Onboarding and the dashboard have separate themes. */
export const DASH_ROWS = { "--sd-text": "var(--dtext)", "--sd-sub": "var(--dw6, var(--dw7))", "--sd-line": "var(--dw08)", "--sd-card": "var(--dsurface2)", "--sd-accent": "rgb(109,40,217)", "--sd-link": "var(--dpurple-text)", "--sd-off": "var(--dw2, var(--dw12))", "--sd-bad": "var(--dred-text)" } as React.CSSProperties;
export const ONBOARDING_ROWS = { "--sd-text": "var(--auth-text)", "--sd-sub": "var(--auth-text-sub)", "--sd-line": "var(--auth-input-border)", "--sd-card": "var(--auth-input-bg)", "--sd-accent": "rgb(107,99,232)", "--sd-link": "rgb(107,99,232)", "--sd-off": "rgb(148,148,160)", "--sd-bad": "rgb(220,38,38)" } as React.CSSProperties;

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      style={{ width: 52, height: 44, padding: 0, background: "none", border: "none", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "flex-end" }}>
      <span style={{ width: 46, height: 28, borderRadius: 14, background: on ? "var(--sd-accent)" : "var(--sd-off)", position: "relative", transition: "background 0.18s" }}>
        <span style={{ position: "absolute", top: 3, left: on ? 21 : 3, width: 22, height: 22, borderRadius: 11, background: "white", transition: "left 0.18s cubic-bezier(0.16,1,0.3,1)" }} />
      </span>
    </button>
  );
}

/** One automated feature: what it does, a switch, and the real message if it sends one. */
export function SmartDefaultRow({ title, line, on, onChange, disabled, note, preview, openPreview = false, last }: {
  title: string; line: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; note?: string | null;
  preview?: MessagePreview | null; openPreview?: boolean; last?: boolean;
}) {
  const [open, setOpen] = useState(openPreview);
  return (
    <div style={{ padding: "13px 0", borderBottom: last ? "none" : "1px solid var(--sd-line)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ color: "var(--sd-text)", fontSize: 15, fontWeight: 650, margin: 0 }}>{title}</p>
          <p style={{ color: "var(--sd-sub)", fontSize: 13.5, lineHeight: 1.45, margin: "2px 0 0" }}>{line}</p>
        </div>
        <Switch on={on} onChange={onChange} label={title} disabled={disabled} />
      </div>
      {note && <p role="alert" style={{ color: "var(--sd-bad)", fontSize: 13, fontWeight: 600, margin: "6px 0 0" }}>{note}</p>}
      {preview && !openPreview && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ background: "none", border: "none", padding: "8px 0 0", color: "var(--sd-link)", fontSize: 13.5, fontWeight: 650, cursor: "pointer", fontFamily: "inherit" }}>
          {open ? "Hide the message" : "See the message"}
        </button>
      )}
      {preview && open && (
        <div style={{ marginTop: 10, opacity: on ? 1 : 0.5 }}>
          <p style={{ margin: 0, padding: "12px 14px", borderRadius: "16px 16px 16px 4px", background: "var(--sd-accent)", color: "#fff", fontSize: 14.5, lineHeight: 1.45, overflowWrap: "anywhere", whiteSpace: "pre-line", maxWidth: 560 }}>{preview.text}</p>
          <p style={{ color: "var(--sd-sub)", fontSize: 13, margin: "7px 0 0" }}>{openPreview ? preview.via : `${preview.via}. ${preview.when}`}.</p>
        </div>
      )}
    </div>
  );
}
