"use client";

import { useShopTz } from "@/lib/dashboard/ShopTz";
import { useState, useTransition } from "react";
import { Check, Copy, KeyRound, Phone } from "lucide-react";
import { resolveVoiceMessage, rotateVoiceKey, saveVoiceSettings } from "./actions";

const ACCENT = "rgb(109,40,217)";
const card: React.CSSProperties = { background: "var(--dsurface1)", border: "1px solid var(--dsurface3)", borderRadius: 14, padding: 16, display: "flex", flexDirection: "column", gap: 12 };
const field: React.CSSProperties = { background: "var(--dsurface2, var(--dsurface1))", border: "1px solid var(--dsurface3)", borderRadius: 10, padding: "10px 12px", color: "var(--dtext)", fontSize: 14, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
const h2: React.CSSProperties = { color: "var(--dtext)", fontSize: 16, fontWeight: 800, margin: 0 };
const sub: React.CSSProperties = { color: "var(--dw45)", fontSize: 13, margin: 0, lineHeight: 1.5 };
const btn: React.CSSProperties = { background: ACCENT, color: "#fff", border: "none", borderRadius: 10, padding: "10px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const ghost: React.CSSProperties = { ...btn, background: "transparent", color: "var(--dtext)", border: "1px solid var(--dsurface3)" };

export type VoiceMessage = { id: string; caller_name: string | null; phone: string | null; message: string; urgency: string; created_at: string };
export type VoiceCall = { id: string; caller_phone: string | null; summary: string | null; outcome: string | null; duration_seconds: number | null; created_at: string };

const when = (iso: string, TZ: string) => new Date(iso).toLocaleString("en-CA", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function VoiceClient(props: {
  shopId: string;
  enabled: boolean;
  transferNumber: string;
  transferEnabled: boolean;
  keyHint: string | null;
  numbers: string[];
  messages: VoiceMessage[];
  calls: VoiceCall[];
}) {
  const TZ = useShopTz();
  const [saving, startSave] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [rotating, startRotate] = useTransition();

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1500); } catch { /* visible anyway */ }
  };

  return (
    <div style={{ padding: "24px 16px", display: "flex", flexDirection: "column", gap: 16, width: "100%", boxSizing: "border-box" }}>
      <div>
        <h1 style={{ color: "var(--dtext)", fontSize: 22, fontWeight: 800, margin: 0 }}>Flow Voice</h1>
        <p style={{ ...sub, marginTop: 4 }}>Flo answers your phone, books, moves and cancels appointments, and takes messages. Everything lands in your calendar here.</p>
      </div>

      <form
        style={card}
        action={(fd) => startSave(async () => {
          setSaved(false);
          const r = await saveVoiceSettings(fd);
          setError(r.error ?? null);
          if (!r.error) setSaved(true);
        })}
      >
        <h2 style={h2}>Phone receptionist</h2>
        <label style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--dtext)", fontSize: 14 }}>
          <input type="checkbox" name="voice_enabled" defaultChecked={props.enabled} /> Flo answers calls for my business
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, color: "var(--dw45)", fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5 }}>
          Transfer number
          <input name="transfer_number" defaultValue={props.transferNumber} placeholder="(780) 555-0123" style={field} inputMode="tel" />
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--dtext)", fontSize: 14 }}>
          <input type="checkbox" name="transfer_enabled" defaultChecked={props.transferEnabled} /> Transfer to this number when a caller asks for a person
        </label>
        {error && <p style={{ color: "var(--dred-text)", fontSize: 13, margin: 0 }}>{error}</p>}
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="submit" style={btn} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          {saved && <span style={{ ...sub, display: "flex", alignItems: "center", gap: 6 }}><Check size={14} /> Saved</span>}
        </div>
      </form>

      <div style={card}>
        <h2 style={h2}>Your Flow Voice line</h2>
        {props.numbers.length > 0 ? (
          props.numbers.map((n) => (
            <div key={n} style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--dtext)", fontSize: 15, fontWeight: 600 }}>
              <Phone size={16} /> {n}
            </div>
          ))
        ) : (
          <p style={sub}>No number assigned yet. FlatPurse assigns your Flow Voice number; then forward your salon line to it.</p>
        )}
      </div>

      <div style={card}>
        <h2 style={h2}>Voice API key</h2>
        <p style={sub}>Connects Flo to your business. {props.keyHint ? `Current key ends in ${props.keyHint}.` : "No key yet."} Making a new key stops the old one.</p>
        {newKey && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <p style={{ ...sub, color: "var(--dtext)" }}>Copy it now. It won&apos;t be shown again.</p>
            <div style={{ display: "flex", gap: 8 }}>
              <code style={{ ...field, fontSize: 13, overflowX: "auto", whiteSpace: "nowrap" }}>{newKey}</code>
              <button type="button" style={ghost} onClick={() => copy(newKey, "key")}>{copied === "key" ? <Check size={16} /> : <Copy size={16} />}</button>
            </div>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            style={btn}
            disabled={rotating}
            onClick={() => {
              if (props.keyHint && !confirm("Make a new key? The current one stops working right away.")) return;
              startRotate(async () => {
                const r = await rotateVoiceKey();
                if (r.key) setNewKey(r.key);
                setError(r.error ?? null);
              });
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><KeyRound size={15} /> {props.keyHint ? "Make a new key" : "Create key"}</span>
          </button>
          <button type="button" style={ghost} onClick={() => copy(props.shopId, "id")}>
            {copied === "id" ? "Copied" : "Copy business ID"}
          </button>
        </div>
      </div>

      <div style={card}>
        <h2 style={h2}>Messages</h2>
        {props.messages.length === 0 ? (
          <p style={sub}>No open messages. When Flo takes one, it shows here and in Needs your attention.</p>
        ) : (
          props.messages.map((m) => (
            <div key={m.id} style={{ display: "flex", gap: 12, alignItems: "flex-start", borderTop: "1px solid var(--dsurface3)", paddingTop: 12 }}>
              <div style={{ flex: 1 }}>
                <p style={{ color: "var(--dtext)", fontSize: 14, fontWeight: 700, margin: 0 }}>
                  {m.caller_name ?? "Caller"}{m.phone ? ` · ${m.phone}` : ""}
                  {m.urgency === "high" && <span style={{ marginLeft: 8, background: "rgb(220,38,38)", color: "#fff", fontSize: 11, fontWeight: 800, borderRadius: 6, padding: "2px 6px" }}>URGENT</span>}
                </p>
                <p style={{ color: "var(--dtext)", fontSize: 14, margin: "4px 0" }}>{m.message}</p>
                <p style={{ ...sub, fontSize: 12 }}>{when(m.created_at, TZ)}</p>
              </div>
              <button type="button" style={ghost} onClick={() => resolveVoiceMessage(m.id)}>Done</button>
            </div>
          ))
        )}
      </div>

      <div style={card}>
        <h2 style={h2}>Recent calls</h2>
        {props.calls.length === 0 ? (
          <p style={sub}>No calls yet.</p>
        ) : (
          props.calls.map((c) => (
            <div key={c.id} style={{ borderTop: "1px solid var(--dsurface3)", paddingTop: 12 }}>
              <p style={{ color: "var(--dtext)", fontSize: 14, fontWeight: 700, margin: 0 }}>
                {c.caller_phone ?? "Unknown number"} · {when(c.created_at, TZ)}{c.duration_seconds ? ` · ${Math.max(1, Math.round(c.duration_seconds / 60))} min` : ""}
              </p>
              {c.summary && <p style={{ color: "var(--dtext)", fontSize: 14, margin: "4px 0 0", lineHeight: 1.5 }}>{c.summary}</p>}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
