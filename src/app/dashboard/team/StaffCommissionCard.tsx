"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { getStaffCommission, saveStaffCommission, type StaffCommission } from "./commissions/actions";

const TYPES: { id: StaffCommission["type"]; label: string }[] = [
  { id: "flat", label: "Flat rate" }, { id: "percent", label: "Percent" }, { id: "renter", label: "Booth rent" }, { id: "none", label: "Salary" },
];
const field: React.CSSProperties = { width: 104, height: 44, boxSizing: "border-box", background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 11, padding: "0 12px", color: "var(--dtext)", fontSize: 15 };
const text: React.CSSProperties = { color: "var(--dtext)", fontSize: 14 };

/** Team > Staff profile > Commission. */
export function StaffCommissionCard({ staffId, name }: { staffId: string; name: string }) {
  const [c, setC] = useState<StaffCommission | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let off = false;
    getStaffCommission(staffId).then((r) => { if (!off) setC(r); });
    return () => { off = true; };
  }, [staffId]);
  if (!c) return null;

  const set = (p: Partial<StaffCommission>) => { setC({ ...c, ...p }); setMsg(null); };
  const num = (v: string) => (v === "" ? null : Number(v));
  const missing = (c.type === "flat" && c.flat == null) || (c.type === "renter" && c.rent == null);

  return (
    <div style={{ background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16, padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
      <div>
        <p style={{ color: "var(--dtext)", fontSize: 15, fontWeight: 700, margin: 0 }}>Commission</p>
        <p style={{ color: "var(--dw6, var(--dw7))", fontSize: 13, margin: "2px 0 0" }}>{missing ? `Fill in the amount so Flow can work out what ${name.split(" ")[0]} is owed.` : `How ${name.split(" ")[0]} is paid. Tips always go to them in full.`}</p>
      </div>
      <div role="radiogroup" aria-label="Commission type" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
        {TYPES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={c.type === t.id} onClick={() => set({ type: t.id })}
            style={{ height: 42, borderRadius: 11, cursor: "pointer", fontSize: 13.5, fontWeight: 650, fontFamily: "inherit", border: c.type === t.id ? "1px solid rgb(109,40,217)" : "1px solid var(--dw1)", background: c.type === t.id ? "rgb(109,40,217)" : "var(--dsurface2)", color: c.type === t.id ? "white" : "var(--dtext)" }}>
            {t.label}
          </button>
        ))}
      </div>
      {c.type === "flat" && <label style={{ ...text, display: "flex", alignItems: "center", gap: 10 }}>$<input type="number" inputMode="decimal" min={0} step="0.5" autoFocus={c.flat == null} value={c.flat ?? ""} onChange={(e) => set({ flat: num(e.target.value) })} style={field} />per service</label>}
      {c.type === "percent" && <label style={{ ...text, display: "flex", alignItems: "center", gap: 10 }}><input type="number" inputMode="decimal" min={0} max={100} value={c.pct ?? ""} placeholder="Shop rate" onChange={(e) => set({ pct: num(e.target.value) })} style={field} />% of each service</label>}
      {c.type === "renter" && (
        <label style={{ ...text, display: "flex", alignItems: "center", gap: 10 }}>$<input type="number" inputMode="decimal" min={0} value={c.rent ?? ""} onChange={(e) => set({ rent: num(e.target.value) })} style={field} />
          <select aria-label="Rent period" value={c.period} onChange={(e) => set({ period: e.target.value as StaffCommission["period"] })} style={{ ...field, width: "auto" }}><option value="week">a week</option><option value="month">a month</option></select>
        </label>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button type="button" disabled={pending || missing} onClick={() => start(async () => { const r = await saveStaffCommission(staffId, c); setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: "Saved" }); })}
          style={{ minHeight: 42, padding: "0 18px", borderRadius: 11, border: "none", background: "rgb(109,40,217)", color: "white", fontSize: 14, fontWeight: 700, cursor: "pointer", opacity: pending || missing ? 0.55 : 1 }}>Save</button>
        {msg && <span role={msg.ok ? "status" : "alert"} style={{ color: msg.ok ? "var(--dgreen-text)" : "var(--dred-text)", fontSize: 13.5, fontWeight: 650 }}>{msg.text}</span>}
        <Link href="/dashboard/team/commissions" style={{ color: "var(--dpurple-text)", fontSize: 13.5, fontWeight: 650, marginLeft: "auto" }}>Pay report</Link>
      </div>
    </div>
  );
}
