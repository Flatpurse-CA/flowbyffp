"use client";

import { useState, useTransition } from "react";
import type { ServiceClient } from "@/lib/voice/business";
import { AGENT_LABEL, TEST_CALLS, allPassed, type AgentKind } from "@/lib/voice/prompts";
import { addQuoteLead, assignVoiceNumber, removeVoiceNumber, saveChecks, saveServiceClient, setClientLive, setTestShop, setUpAgents, type Result } from "./actions";

const input: React.CSSProperties = { background: "var(--asurface2, var(--asurface1))", border: "1px solid var(--aw07)", borderRadius: 10, padding: "9px 12px", color: "var(--atext2)", fontSize: 14, fontWeight: 500, fontFamily: "inherit", width: "100%", boxSizing: "border-box" };
const btn: React.CSSProperties = { background: "rgb(109,40,217)", color: "#fff", border: "none", borderRadius: 10, padding: "9px 16px", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" };
const ghost: React.CSSProperties = { ...btn, background: "transparent", color: "var(--atext2)", border: "1px solid var(--aw07)" };
const card: React.CSSProperties = { background: "var(--asurface1)", border: "1px solid var(--aw07)", borderRadius: 16, padding: 20, display: "flex", flexDirection: "column", gap: 14 };
const h2: React.CSSProperties = { color: "var(--atext2)", fontSize: 16, fontWeight: 800, margin: 0 };
const p: React.CSSProperties = { color: "var(--aw3)", fontSize: 13, margin: 0, lineHeight: 1.5 };
const line: React.CSSProperties = { display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", borderTop: "1px solid var(--aw07)", paddingTop: 12 };
const name: React.CSSProperties = { color: "var(--atext2)", fontWeight: 700, fontSize: 14 };
const cap: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, color: "var(--atext2)", fontSize: 13, fontWeight: 600 };
const cols = (min: number): React.CSSProperties => ({ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))`, gap: 14 });

type Client = Omit<ServiceClient, "calendar_secret"> & { setup_fee: number; monthly_fee: number };
export type AdminLead = { id: string; business_id: string; name: string; phone_e164: string; service_interest: string; status: string; reason: string | null; next_call_at: string | null };
const STATUS: Record<string, string> = { waiting: "Will be called", calling: "On a call", booked: "Booked", closed: "Closed", opted_out: "Asked not to be called", person: "Needs a person" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A form that says what happened and keeps what was typed when something is wrong. */
function Act({ action, children, style, confirmText, onDone }: { action: (fd: FormData) => Promise<Result>; children: (pending: boolean) => React.ReactNode; style?: React.CSSProperties; confirmText?: string; onDone?: () => void }) {
  const [r, setR] = useState<Result>({});
  const [pending, start] = useTransition();
  return (
    <form style={{ display: "flex", flexDirection: "column", gap: 10 }} onSubmit={(e) => {
      e.preventDefault();
      if (confirmText && !confirm(confirmText)) return;
      const fd = new FormData(e.currentTarget);
      start(async () => { const x = await action(fd); setR(x); if (x.ok) onDone?.(); });
    }}>
      <div style={style}>{children(pending)}</div>
      {(r.error || r.ok) && <p role={r.error ? "alert" : "status"} style={{ ...p, color: r.error ? "rgb(220,38,38)" : "var(--atext2)", fontWeight: 600 }}>{r.error ?? r.ok}</p>}
    </form>
  );
}

function ClientForm({ c, calendarEmail, onDone }: { c: Client | null; calendarEmail: string | null; onDone: () => void }) {
  const [calendar, setCalendar] = useState(c?.calendar ?? "google");
  const F = ({ k, label, value, type = "text", required }: { k: string; label: string; value?: string | number | null; type?: string; required?: boolean }) => (
    <label style={cap}>{label}<input name={k} type={type} defaultValue={value ?? ""} required={required} style={input} /></label>
  );
  return (
    <Act action={saveServiceClient} style={{ display: "flex", flexDirection: "column", gap: 14 }} onDone={onDone}>
      {(pending) => (
        <>
          <input type="hidden" name="id" value={c?.id ?? ""} />
          <div style={cols(220)}>
            {F({ k: "name", label: "Business name", value: c?.name, required: true })}
            <label style={cap}>Trade<select name="trade" defaultValue={c?.trade ?? "contractor"} style={input}><option value="contractor">Contractor</option><option value="clinic">Clinic</option></select></label>
            {F({ k: "agent_name", label: "Assistant's name", value: c?.agent_name ?? "Flo" })}
            {F({ k: "city", label: "City", value: c?.city, required: true })}
            {F({ k: "timezone", label: "Time zone", value: c?.timezone ?? "America/Edmonton", required: true })}
            {F({ k: "appointment_type", label: "What it books", value: c?.appointment_type ?? "an on-site estimate" })}
            {F({ k: "transfer_number", label: "Transfer number", value: c?.transfer_number, type: "tel" })}
            {F({ k: "alert_email", label: "Email for bookings and alerts", value: c?.alert_email, type: "email", required: true })}
            <label style={cap}>Calendar<select name="calendar" value={calendar} onChange={(e) => setCalendar(e.target.value as "google" | "calcom")} style={input}><option value="google">Google Calendar</option><option value="calcom">Cal.com</option></select></label>
            {calendar === "google" ? F({ k: "calendar_id", label: "Google calendar ID", value: c?.calendar_id }) : <label style={cap}>Cal.com API key<input name="calendar_key" type="password" autoComplete="off" placeholder={c?.calendar === "calcom" ? "Saved. Type to replace" : ""} style={input} /></label>}
            {F({ k: "setup_fee", label: "Setup fee, C$", value: c?.setup_fee ?? 1500, type: "number" })}
            {F({ k: "monthly_fee", label: "Monthly fee, C$", value: c?.monthly_fee ?? 400, type: "number" })}
            {F({ k: "included_minutes", label: "Included minutes", value: c?.included_minutes ?? 500, type: "number" })}
          </div>
          {calendar === "google" && <p style={p}>{calendarEmail ? `Ask the client to share their calendar with ${calendarEmail} and allow it to make changes to events.` : "Google Calendar needs GOOGLE_CALENDAR_SERVICE_ACCOUNT on Vercel first."}</p>}
          <div style={cols(300)}>
            <label style={cap}>Hours, one line per day or range<textarea name="hours" rows={5} required defaultValue={c ? Object.entries(c.hours).map(([d, [a, b]]) => `${DAYS[+d]} ${a}-${b}`).join("\n") : "Mon-Fri 09:00-17:00"} style={{ ...input, resize: "vertical" }} /></label>
            <label style={cap}>{calendar === "calcom" ? "Services: Name | minutes | price | event type ID" : "Services: Name | minutes | price"}<textarea name="services" rows={5} required defaultValue={c?.services.map((s) => [s.name, s.minutes, s.price, s.eventTypeId].filter((x) => x !== undefined).join(" | ")).join("\n")} style={{ ...input, resize: "vertical" }} /></label>
            <label style={cap}>Service area<textarea name="service_area" rows={3} defaultValue={c?.service_area} style={{ ...input, resize: "vertical" }} /></label>
            <label style={cap}>What it may say about price<textarea name="price_guidance" rows={3} defaultValue={c?.price_guidance} style={{ ...input, resize: "vertical" }} /></label>
            <label style={{ ...cap, gridColumn: "1 / -1" }}>Common questions and answers<textarea name="faq" rows={3} defaultValue={c?.faq} style={{ ...input, resize: "vertical" }} /></label>
          </div>
          <div style={{ display: "flex", gap: 8 }}><button type="submit" style={btn} disabled={pending}>{pending ? "Saving…" : "Save client"}</button><button type="button" style={ghost} onClick={onDone}>Cancel</button></div>
        </>
      )}
    </Act>
  );
}

export function VoiceAdmin(d: {
  missing: string[]; calendarEmail: string | null; agents: { kind: AgentKind; made: boolean; checks: Record<string, string> }[];
  numbers: { phone_e164: string; business_id: string; elevenlabs_id: string | null }[]; shops: { id: string; name: string; voice_enabled: boolean; voice_demo: boolean }[]; clients: Client[]; leads: AdminLead[];
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const nameOf = (id: string) => d.shops.find((s) => s.id === id)?.name ?? d.clients.find((c) => c.id === id)?.name ?? "Unknown";
  const testShops = d.shops.filter((s) => s.voice_demo);
  const passed = (kind: AgentKind) => allPassed(d.agents.find((a) => a.kind === kind)?.checks);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h1 style={{ color: "var(--atext2)", fontSize: 22, fontWeight: 800, margin: "0 0 4px", letterSpacing: "-0.03em" }}>Flow Voice</h1>
        <p style={p}>Flo for salons, and the done-for-you phone line for contractors and clinics.</p>
      </div>

      <section style={card}>
        <h2 style={h2}>Agents</h2>
        <p style={p}>{d.missing.length ? `Add these on Vercel first: ${d.missing.join(", ")}.` : "Creates the three agents in ElevenLabs, or updates them to match the latest wording. Your voice and language model choices there are kept."}</p>
        <Act action={setUpAgents}>{(pending) => <button type="submit" style={{ ...btn, opacity: d.missing.length ? 0.5 : 1 }} disabled={pending || d.missing.length > 0}>{pending ? "Working…" : d.agents.every((a) => a.made) ? "Update agents" : "Set up agents"}</button>}</Act>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div><h2 style={h2}>Ten test calls</h2><p style={{ ...p, marginTop: 4 }}>Call from your own phone and play the customer. Nobody goes live on an agent until all ten pass.</p></div>
        <div style={cols(320)}>
          {d.agents.map((a) => (
            <div key={a.kind} style={card}>
              <h2 style={h2}>{AGENT_LABEL[a.kind]}</h2>
              <Act action={saveChecks} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {(pending) => (
                  <>
                    <input type="hidden" name="kind" value={a.kind} />
                    {TEST_CALLS.map((t) => (
                      <label key={t.key} style={{ display: "flex", gap: 10, alignItems: "flex-start", color: "var(--atext2)", fontSize: 14, lineHeight: 1.45 }}>
                        <input type="checkbox" name={t.key} defaultChecked={Boolean(a.checks[t.key])} style={{ width: 17, height: 17, margin: "1px 0 0", flexShrink: 0, accentColor: "rgb(109,40,217)" }} />
                        <span>{t.ask}<span style={{ ...p, display: "block" }}>{t.pass}</span></span>
                      </label>
                    ))}
                    <button type="submit" style={{ ...btn, alignSelf: "flex-start" }} disabled={pending}>{pending ? "Saving…" : "Save"}</button>
                  </>
                )}
              </Act>
            </div>
          ))}
        </div>
      </section>

      <section style={card}>
        <h2 style={h2}>Phone numbers</h2>
        <p style={p}>Import the Twilio number into ElevenLabs first, then assign it here. It must be a number someone answers when Flo transfers or is off.</p>
        <Act action={assignVoiceNumber} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {(pending) => (
            <>
              <input name="phone" type="tel" aria-label="Phone number" placeholder="Phone number" required style={{ ...input, width: "auto", flex: "1 1 180px" }} />
              <select name="owner" aria-label="Who the number is for" required defaultValue="" style={{ ...input, width: "auto", flex: "2 1 240px" }}>
                <option value="" disabled>Who is it for?</option>
                {d.clients.length > 0 && <optgroup label="Contractors and clinics">{d.clients.map((c) => <option key={c.id} value={`client:${c.id}`}>{c.name}</option>)}</optgroup>}
                <optgroup label="Salons">{d.shops.map((s) => <option key={s.id} value={`shop:${s.id}`}>{s.name}{s.voice_enabled ? " (voice on)" : ""}</option>)}</optgroup>
              </select>
              <button type="submit" style={btn} disabled={pending}>{pending ? "Assigning…" : "Assign"}</button>
            </>
          )}
        </Act>
        {d.numbers.map((n) => (
          <div key={n.phone_e164} style={line}>
            <span style={{ ...name, minWidth: 130 }}>{n.phone_e164}</span>
            <span style={{ ...p, color: "var(--atext2)", fontSize: 14, flex: 1 }}>{nameOf(n.business_id)}{n.elevenlabs_id ? "" : " (not connected yet)"}</span>
            <Act action={removeVoiceNumber} confirmText={`Remove ${n.phone_e164}? Calls to it will hear that the line is closed.`}>{(pending) => <><input type="hidden" name="phone" value={n.phone_e164} /><button type="submit" style={ghost} disabled={pending}>Remove</button></>}</Act>
          </div>
        ))}
      </section>

      <section style={card}>
        <h2 style={h2}>Test salon</h2>
        <p style={p}>Flo answers and calls for a test salon before the ten calls pass. Use a demo salon on Pro+, never a real client.</p>
        <Act action={setTestShop} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {(pending) => (
            <>
              <input type="hidden" name="on" value="1" />
              <select name="shop_id" aria-label="Salon" required defaultValue="" style={{ ...input, width: "auto", flex: "1 1 240px" }}><option value="" disabled>Choose a salon</option>{d.shops.filter((s) => !s.voice_demo).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
              <button type="submit" style={btn} disabled={pending}>Allow test calls</button>
            </>
          )}
        </Act>
        {testShops.map((s) => (
          <div key={s.id} style={line}><span style={{ ...name, flex: 1 }}>{s.name}</span><Act action={setTestShop}>{(pending) => <><input type="hidden" name="on" value="0" /><input type="hidden" name="shop_id" value={s.id} /><button type="submit" style={ghost} disabled={pending}>Stop test calls</button></>}</Act></div>
        ))}
      </section>

      <section style={card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}><h2 style={h2}>Contractors and clinics</h2>{editing !== "new" && <button type="button" style={btn} onClick={() => setEditing("new")}>Add client</button>}</div>
        {d.clients.length === 0 && editing !== "new" && <p style={p}>No clients yet. Each one needs a facts sheet: hours, services, area, prices and common questions.</p>}
        {editing === "new" && <ClientForm c={null} calendarEmail={d.calendarEmail} onDone={() => setEditing(null)} />}
        {d.clients.map((c) => (
          <div key={c.id} style={{ ...line, flexDirection: "column", flexWrap: "nowrap", alignItems: "stretch" }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 240px" }}>
                <p style={{ ...name, margin: 0 }}>{c.name}</p>
                <p style={p}>{c.trade === "clinic" ? "Clinic" : "Contractor"} in {c.city}. {c.live ? "Live" : "Test calls only"}. C${c.monthly_fee} a month, {c.included_minutes} minutes.</p>
              </div>
              <a href={`/request-call/${c.id}`} target="_blank" rel="noreferrer" style={{ ...ghost, textDecoration: "none" }}>Open call form</a>
              <button type="button" style={ghost} onClick={() => setEditing(editing === c.id ? null : c.id)}>Edit</button>
              <Act action={setClientLive} confirmText={c.live ? `Pause ${c.name}? Flo stops calling their leads.` : `Go live for ${c.name}?`}>{(pending) => <><input type="hidden" name="id" value={c.id} /><input type="hidden" name="on" value={c.live ? "0" : "1"} /><button type="submit" style={c.live ? ghost : { ...btn, opacity: passed(c.trade) ? 1 : 0.5 }} disabled={pending || (!c.live && !passed(c.trade))} title={!c.live && !passed(c.trade) ? "Pass all ten test calls first" : undefined}>{c.live ? "Pause" : "Go live"}</button></>}</Act>
            </div>
            {editing === c.id && <ClientForm c={c} calendarEmail={d.calendarEmail} onDone={() => setEditing(null)} />}
          </div>
        ))}
      </section>

      {d.clients.length > 0 && (
        <section style={card}>
          <h2 style={h2}>Client leads</h2>
          <p style={p}>To follow up a quote, add the person here. Flo only calls if they agreed to AI calls on the client&apos;s form.</p>
          <Act action={addQuoteLead} style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {(pending) => (
              <>
                <select name="client_id" aria-label="Client" required defaultValue="" style={{ ...input, width: "auto", flex: "1 1 180px" }}><option value="" disabled>Client</option>{d.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                <input name="name" aria-label="Name" placeholder="Name" required style={{ ...input, width: "auto", flex: "1 1 140px" }} />
                <input name="phone" type="tel" aria-label="Phone number" placeholder="Phone number" required style={{ ...input, width: "auto", flex: "1 1 140px" }} />
                <input name="interest" aria-label="What the quote was for" placeholder="What the quote was for" required style={{ ...input, width: "auto", flex: "2 1 200px" }} />
                <button type="submit" style={btn} disabled={pending}>{pending ? "Checking…" : "Call them"}</button>
              </>
            )}
          </Act>
          {d.leads.map((l) => (
            <div key={l.id} style={line}>
              <span style={{ ...name, flex: "1 1 200px" }}>{l.name} · {l.phone_e164}</span>
              <span style={{ ...p, flex: "2 1 240px" }}>{nameOf(l.business_id)}{l.service_interest ? `, ${l.service_interest}` : ""}</span>
              <span style={{ color: "var(--atext2)", fontSize: 13, fontWeight: 600 }}>{STATUS[l.status] ?? l.status}{l.reason ? `. ${l.reason}` : ""}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
