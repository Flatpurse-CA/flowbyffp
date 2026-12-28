"use client";

import type { DepositInput } from "./defaultsActions";

const input: React.CSSProperties = { height: 44, boxSizing: "border-box", background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 11, padding: "0 12px", color: "var(--dtext)", fontSize: 15, fontFamily: "inherit" };
const OPTIONS: { id: DepositInput["who"]; title: string; line: string }[] = [
  { id: "smart", title: "New clients and long services", line: "Regulars book short services without paying first." },
  { id: "all", title: "Every booking", line: "Everyone pays a deposit to hold their spot." },
  { id: "full", title: "The full price", line: "Clients pay everything when they book." },
  { id: "none", title: "Nothing until the visit", line: "Clients book now and pay you at the chair." },
];

/** What a client pays when they book online. Used in Settings > Payments and on the booking policy page. */
export function DepositFields({ value: d, onChange }: { value: DepositInput; onChange: (d: DepositInput) => void }) {
  const taking = d.who === "smart" || d.who === "all";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div role="radiogroup" aria-label="What clients pay when they book" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 8 }}>
        {OPTIONS.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={d.who === o.id} onClick={() => onChange({ ...d, who: o.id })}
            style={{ textAlign: "left", padding: "12px 14px", borderRadius: 13, cursor: "pointer", fontFamily: "inherit", background: "var(--dsurface2)", border: `2px solid ${d.who === o.id ? "rgb(109,40,217)" : "var(--dw1)"}` }}>
            <span style={{ display: "block", color: "var(--dtext)", fontSize: 14.5, fontWeight: 700 }}>{o.title}</span>
            <span style={{ display: "block", color: "var(--dw6, var(--dw7))", fontSize: 13, lineHeight: 1.4, marginTop: 2 }}>{o.line}</span>
          </button>
        ))}
      </div>
      {taking && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", color: "var(--dtext)", fontSize: 14.5 }}>
          <span>Deposit of</span>
          <input type="number" inputMode="decimal" min={1} step="1" aria-label="Deposit amount" value={d.value || ""} onChange={(e) => onChange({ ...d, value: Number(e.target.value) })} style={{ ...input, width: 72 }} />
          <select aria-label="Deposit type" value={d.mode} onChange={(e) => onChange({ ...d, mode: e.target.value as DepositInput["mode"] })} style={input}>
            <option value="percent">% of the price</option>
            <option value="fixed">dollars</option>
          </select>
          {d.who === "smart" && (
            <>
              <span>for new clients and services over</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                <input type="number" inputMode="numeric" min={0} max={600} step="5" aria-label="Minutes" value={d.minutes} onChange={(e) => onChange({ ...d, minutes: Number(e.target.value) })} style={{ ...input, width: 72 }} />
                minutes
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
