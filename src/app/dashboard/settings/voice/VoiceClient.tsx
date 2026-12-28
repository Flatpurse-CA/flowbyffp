"use client";

import { useShopTz } from "@/lib/dashboard/ShopTz";
import { useState, useTransition } from "react";
import { Check, Copy, KeyRound, Phone } from "lucide-react";
import { blockNumber, closeLead, resolveVoiceMessage, rotateVoiceKey, saveVoiceSettings } from "./actions";

const ACCENT = "rgb(109,40,217)";
const card: React.CSSProperties = { background: "var(--dsurface1)", border: "1px solid var(--dsurface3)", borderRadius: 14, padding: 16, display: "flex", flexDirection: "column", gap: 12 };
const field: React.CSSProperties = { background: "var(--dsurface2, var(--dsurface1))", border: "1px solid var(--dsurface3)", borderRadius: 10, padding: "10px 12px", color: "var(--dtext)", fontSize: 14, fontWeight: 500, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
const h2: React.CSSProperties = { color: "var(--dtext)", fontSize: 16, fontWeight: 800, margin: 0 };
const sub: React.CSSProperties = { color: "var(--dw45)", fontSize: 13, margin: 0, lineHeight: 1.5 };
const btn: React.CSSProperties = { background: ACCENT, color: "#fff", border: "none", borderRadius: 10, padding: "10px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" };
const ghost: React.CSSProperties = { ...btn, background: "transparent", color: "var(--dtext)", border: "1px solid var(--dsurface3)" };

export type VoiceMessage = { id: string; caller_name: string | null; phone: string | null; message: string; urgency: string; created_at: string };
export type VoiceCall = { id: string; caller_phone: string | null; summary: string | null; outcome: string | null; duration_seconds: number | null; created_at: string; direction: string | null; service: string | null; booked_for: string | null; objections: string | null };
export type VoiceLead = { id: string; name: string; phone_e164: string; service_interest: string; source: string; status: string; reason: string | null; next_call_at: string | null };

const OUTCOME: Record<string, string> = { booked: "Booked", no_answer: "No answer", call_later: "Call later", not_a_fit: "Not a fit", opted_out: "Asked not to be called", needs_person: "Needs you" };
const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 380px), 1fr))", gap: 16, alignItems: "stretch" };
const row: React.CSSProperties = { display: "flex", gap: 12, alignItems: "flex-start", borderTop: "1px solid var(--dsurface3)", paddingTop: 12 };
const strong: React.CSSProperties = { color: "var(--dtext)", fontSize: 14, fontWeight: 700, margin: 0 };
const cap: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, color: "var(--dtext)", fontSize: 14, fontWeight: 600 };

function Tick({ name, on, title, note }: { name: string; on: boolean; title: string; note?: string }) {
  return (
    <label style={{ display: "flex", alignItems: "flex-start", gap: 10, color: "var(--dtext)", fontSize: 14, lineHeight: 1.5 }}>
      <input type="checkbox" name={name} defaultChecked={on} style={{ width: 18, height: 18, margin: "1px 0 0", flexShrink: 0, accentColor: ACCENT }} />
      <span>{title}{note && <span style={{ ...sub, display: "block" }}>{note}</span>}</span>
    </label>
  );
}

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
  testing: boolean;
  callbacks: boolean;
  winback: boolean;
  extraMinutes: boolean;
  policies: string;
  formPath: string | null;
  minutes: { used: number; included: number };
  leads: VoiceLead[];
  blocked: { phone_e164: string; keep_until: string }[];
}) {
  const TZ = useShopTz();
  const [saving, startSave] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [rotating, startRotate] = useTransition();
  const [block, setBlock] = useState("");
  const [blockError, setBlockError] = useState<string | null>(null);
  const [blocking, startBlock] = useTransition();

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(null), 1500); } catch { /* visible anyway */ }
  };

  return (
    <div style={{ padding: "24px 16px", display: "flex", flexDirection: "column", gap: 16, width: "100%", boxSizing: "border-box" }}>
      <div>
        <h1 style={{ color: "var(--dtext)", fontSize: 22, fontWeight: 800, margin: 0 }}>Flow Voice</h1>
        <p style={{ ...sub, marginTop: 4 }}>Flo answers your phone, books, moves and cancels appointments, and takes messages. Everything lands in your calendar here.</p>
      </div>

      {props.testing && (
        <p style={{ ...card, color: "var(--dtext)", fontSize: 14, lineHeight: 1.5, margin: 0 }}>Flo isn&apos;t answering yet. FlatPurse is finishing its test calls. You can set everything up now.</p>
      )}

      <form
        style={{ display: "flex", flexDirection: "column", gap: 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startSave(async () => {
            setSaved(false);
            const r = await saveVoiceSettings(fd);
            setError(r.error ?? null);
            if (!r.error) setSaved(true);
          });
        }}
      >
        <div style={grid}>
          <div style={card}>
            <h2 style={h2}>Answering calls</h2>
            <Tick name="voice_enabled" on={props.enabled} title="Flo answers calls for my business" />
            <label style={cap}>Transfer number<input name="transfer_number" defaultValue={props.transferNumber} style={field} inputMode="tel" /></label>
            <Tick name="transfer_enabled" on={props.transferEnabled} title="Transfer to this number when a caller asks for a person" />
            <label style={cap}>What Flo should know
              <textarea name="policies" defaultValue={props.policies} rows={4} maxLength={1500} style={{ ...field, resize: "vertical", lineHeight: 1.5 }} />
            </label>
            <p style={sub}>Parking, late arrivals, kids, patch tests. Flo already knows your hours, services, prices, team and cancellation window.</p>
          </div>
          <div style={card}>
            <h2 style={h2}>Calls Flo makes</h2>
            <Tick name="callbacks" on={props.callbacks} title="Call new leads back" note="People who ask for a call on your form and agree to AI calls." />
            <Tick name="winback" on={props.winback} title="Win back quiet clients" note="Clients who agreed to AI calls and haven't been in for 30 days. Up to 10 a day." />
            <p style={sub}>Flo only calls people who agreed, from 9:00 am to 9:30 pm on weekdays and 10:00 am to 6:00 pm on weekends, their time. If nobody answers, Flo tries twice more, then stops.</p>
            {props.formPath && props.callbacks && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <p style={strong}>Your call-back form</p>
                <div style={{ display: "flex", gap: 8 }}>
                  <a href={props.formPath} target="_blank" rel="noreferrer" style={{ ...field, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: "none" }}>flow.flatpurse.com{props.formPath}</a>
                  <button type="button" style={ghost} aria-label="Copy form link" onClick={() => copy(`https://flow.flatpurse.com${props.formPath}`, "form")}>{copied === "form" ? <Check size={16} /> : <Copy size={16} />}</button>
                </div>
              </div>
            )}
          </div>
          <div style={card}>
            <h2 style={h2}>Minutes this month</h2>
            <p style={{ color: "var(--dtext)", fontSize: 24, fontWeight: 800, margin: 0 }}>{props.minutes.used} <span style={{ ...sub, fontWeight: 500 }}>of {props.minutes.included} included</span></p>
            <div role="progressbar" aria-label="Minutes used" aria-valuemin={0} aria-valuemax={props.minutes.included} aria-valuenow={Math.min(props.minutes.used, props.minutes.included)} style={{ height: 8, borderRadius: 4, background: "var(--dsurface3)", overflow: "hidden" }}>
              <div style={{ width: `${Math.min(100, (props.minutes.used / props.minutes.included) * 100)}%`, height: "100%", background: ACCENT }} />
            </div>
            <Tick name="extra_minutes" on={props.extraMinutes} title="Keep going after that, at C$0.35 a minute" note="Billed to your card at the start of the next month. When this is off, Flo stops answering until the 1st." />
          </div>
        </div>
        {error && <p role="alert" style={{ color: "var(--dred-text)", fontSize: 13, margin: 0 }}>{error}</p>}
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="submit" style={btn} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          {saved && <span role="status" style={{ ...sub, display: "flex", alignItems: "center", gap: 6 }}><Check size={14} /> Saved</span>}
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
        <h2 style={h2}>People to call</h2>
        {props.leads.length === 0 ? (
          <p style={sub}>Nobody waiting. People who fill in your call-back form show here.</p>
        ) : (
          props.leads.map((l) => (
            <div key={l.id} style={row}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={strong}>{l.name} · {l.phone_e164}</p>
                {l.service_interest && <p style={{ color: "var(--dtext)", fontSize: 14, margin: "4px 0 0" }}>{l.source === "winback" ? `Last visit: ${l.service_interest}` : l.service_interest}</p>}
                <p style={{ ...sub, fontSize: 13, marginTop: 4 }}>{l.status === "calling" ? "Flo is calling now" : l.status === "person" ? `Over to you. ${l.reason ?? ""}` : `${l.reason ? `${l.reason}. ` : ""}Flo calls ${l.next_call_at ? when(l.next_call_at, TZ) : "soon"}`}</p>
              </div>
              {l.status !== "calling" && <button type="button" style={ghost} onClick={() => closeLead(l.id)}>{l.status === "person" ? "Done" : "Don't call"}</button>}
            </div>
          ))
        )}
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
                {c.direction === "outbound" ? "Flo called " : ""}{c.caller_phone ?? "Unknown number"} · {when(c.created_at, TZ)}{c.duration_seconds ? ` · ${Math.max(1, Math.round(c.duration_seconds / 60))} min` : ""}
              </p>
              {c.outcome && OUTCOME[c.outcome] && <p style={{ ...sub, color: "var(--dtext)", fontWeight: 600, marginTop: 4 }}>{OUTCOME[c.outcome]}{c.service ? `: ${c.service}` : ""}{c.booked_for ? `, ${when(c.booked_for, TZ)}` : ""}</p>}
              {c.summary && <p style={{ color: "var(--dtext)", fontSize: 14, margin: "4px 0 0", lineHeight: 1.5 }}>{c.summary}</p>}
              {c.objections && <p style={{ ...sub, marginTop: 4 }}>Concern: {c.objections}</p>}
            </div>
          ))
        )}
      </div>

      <div style={card}>
        <h2 style={h2}>Do-not-call list</h2>
        <p style={sub}>Flo adds anyone who asks not to be called. Numbers stay blocked for 3 years and 14 days.</p>
        <form style={{ display: "flex", gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); startBlock(async () => { const r = await blockNumber(block); setBlockError(r.error ?? null); if (!r.error) setBlock(""); }); }}>
          <input aria-label="Phone number to block" value={block} onChange={(e) => setBlock(e.target.value)} inputMode="tel" placeholder="Phone number" style={{ ...field, flex: "1 1 200px", width: "auto" }} />
          <button type="submit" style={btn} disabled={blocking || !block.trim()}>{blocking ? "Blocking…" : "Block number"}</button>
        </form>
        {blockError && <p role="alert" style={{ color: "var(--dred-text)", fontSize: 13, margin: 0 }}>{blockError}</p>}
        {props.blocked.map((n) => (
          <p key={n.phone_e164} style={{ ...strong, fontWeight: 600 }}>{n.phone_e164} <span style={{ ...sub, fontWeight: 400 }}>until {new Date(n.keep_until).toLocaleDateString("en-CA", { timeZone: TZ, year: "numeric", month: "short", day: "numeric" })}</span></p>
        ))}
      </div>

      <details style={{ ...card, display: "block" }}>
        <summary style={{ ...h2, cursor: "pointer" }}>Connect your own phone agent</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 12 }}>
        <p style={sub}>Only needed if you run your own ElevenLabs agent. {props.keyHint ? `Current key ends in ${props.keyHint}.` : "No key yet."} Making a new key stops the old one.</p>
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
      </details>
    </div>
  );
}
