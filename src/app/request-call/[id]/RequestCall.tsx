"use client";

import { useState, useTransition } from "react";
import { requestCall } from "./actions";

const page: React.CSSProperties = { minHeight: "100vh", background: "#faf9fb", color: "#111", fontFamily: "system-ui, sans-serif", display: "flex", justifyContent: "center", padding: "40px 16px" };
const label: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, fontSize: 14.5, fontWeight: 600 };
const field: React.CSSProperties = { background: "#fff", color: "#111", border: "1px solid #8a8690", borderRadius: 12, padding: "13px 14px", fontSize: 16, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
const sub: React.CSSProperties = { color: "#555", fontSize: 14.5, margin: 0, lineHeight: 1.5 };

/** "Call me" form. The AI-call box starts unticked and is optional: without it, a person calls instead. */
export function RequestCall(p: { id: string; name: string; agent: string; consent: string }) {
  const [msg, setMsg] = useState<{ done?: string; error?: string }>({});
  const [pending, start] = useTransition();
  return (
    <main style={page}>
      <div style={{ width: "100%", maxWidth: 420, display: "flex", flexDirection: "column", gap: 14 }}>
        <p style={{ ...sub, fontWeight: 700, color: "rgb(109,40,217)" }}>{p.name}</p>
        <h1 style={{ fontSize: 23, margin: 0 }}>{msg.done ? "Request sent" : "Get a call back"}</h1>
        {msg.done ? <p role="status" style={{ ...sub, color: "#111", fontSize: 17 }}>{msg.done}</p> : (
          // onSubmit, not action: React clears an action form after an error, and the box would untick itself.
          <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); fd.set("tz", Intl.DateTimeFormat().resolvedOptions().timeZone); start(async () => setMsg(await requestCall(p.id, fd))); }} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <label style={label}>Your name<input name="name" autoComplete="name" required maxLength={80} style={field} /></label>
            <label style={label}>Mobile number<input name="phone" type="tel" autoComplete="tel" required style={field} /></label>
            <label style={label}>What is it about?<input name="interest" required maxLength={120} style={field} /></label>
            <input type="hidden" name="consent_text" value={p.consent} />
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 14, lineHeight: 1.5 }}>
              <input type="checkbox" name="consent" style={{ width: 20, height: 20, margin: "1px 0 0", flexShrink: 0, accentColor: "rgb(109,40,217)" }} />
              <span>{p.consent}</span>
            </label>
            <p style={sub}>With the box ticked, {p.agent}, our AI assistant, calls you. Without it, a person will.</p>
            {msg.error && <p role="alert" style={{ ...sub, color: "rgb(185,28,28)", fontWeight: 600 }}>{msg.error}</p>}
            <button type="submit" disabled={pending} style={{ background: "rgb(109,40,217)", color: "#fff", border: "none", borderRadius: 12, padding: "14px 16px", fontSize: 16, fontWeight: 700, cursor: "pointer" }}>{pending ? "Sending..." : "Request a call"}</button>
          </form>
        )}
      </div>
    </main>
  );
}
