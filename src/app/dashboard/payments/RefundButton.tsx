"use client";

import { useEffect, useState, useTransition } from "react";
import { cancelReaderRefund, checkReaderRefund, refundPayment } from "./refundActions";

const field: React.CSSProperties = { minHeight: 38, background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 10, padding: "0 12px", color: "var(--dtext)", fontSize: 14, fontFamily: "inherit" };

/** Inline refund form: amount and a required reason. Interac finishes on the card reader. */
export function RefundButton({ appointmentId, max }: { appointmentId: string; max: number }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(max);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reader, setReader] = useState<{ id: string; label: string; cents: number } | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!reader) return;
    let stop = false;
    const poll = async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, 2000));
        if (stop) return;
        const r = await checkReaderRefund({ appointmentId, readerId: reader.id, reason }).catch(() => ({ status: "waiting" as const, error: undefined }));
        if (stop || r.status === "waiting") continue;
        setReader(null);
        setMsg(r.status === "done" ? { ok: true, text: "Refunded" } : { ok: false, text: r.error ?? "The refund didn't go through" });
        if (r.status === "done") setOpen(false);
        return;
      }
    };
    void poll();
    return () => { stop = true; };
  }, [reader, appointmentId, reason]);

  const note = msg && <p role={msg.ok ? "status" : "alert"} style={{ fontSize: 13, fontWeight: 600, margin: 0, whiteSpace: "normal", color: msg.ok ? "var(--dgreen-text)" : "var(--dred-text)" }}>{msg.text}</p>;

  if (reader) return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 220 }}>
      <p role="status" style={{ color: "var(--dtext)", fontSize: 14, fontWeight: 650, margin: 0, whiteSpace: "normal" }}>Ask the client to tap the same card on {reader.label} for ${(reader.cents / 100).toFixed(2)}</p>
      <button type="button" onClick={() => { void cancelReaderRefund(reader.id); setReader(null); setMsg({ ok: false, text: "Refund cancelled" }); }} style={{ ...field, cursor: "pointer" }}>Cancel</button>
    </div>
  );
  if (max <= 0) return <span style={{ color: "var(--dw6, var(--dw7))", fontSize: 13 }}>Refunded</span>;
  if (!open) return <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}><button type="button" onClick={() => { setOpen(true); setAmount(max); setMsg(null); }} style={{ ...field, cursor: "pointer", fontWeight: 650 }}>Refund</button>{note}</div>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 220 }}>
      <input type="number" inputMode="decimal" min={0.01} max={max} step="0.01" value={amount || ""} onChange={(e) => setAmount(Number(e.target.value))} style={field} aria-label="Refund amount" />
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Reason" style={field} />
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" disabled={pending || reason.trim().length < 3 || !(amount > 0)}
          onClick={() => start(async () => {
            const r = await refundPayment({ appointmentId, amount, reason }).catch(() => ({ error: "Couldn't reach the server. Check the payment before trying again." }) as Awaited<ReturnType<typeof refundPayment>>);
            if (r.error) { setMsg({ ok: false, text: r.error }); return; }
            if (r.reader) { setReader(r.reader); return; }
            setMsg({ ok: true, text: r.cash ? `Recorded. Hand back $${r.cash.toFixed(2)} in cash.` : "Refunded" });
            setOpen(false);
          })}
          style={{ ...field, background: "rgb(185,28,28)", color: "#fff", border: "none", cursor: "pointer", fontWeight: 700, opacity: pending || reason.trim().length < 3 || !(amount > 0) ? 0.55 : 1 }}>{pending ? "Refunding..." : `Refund $${(amount || 0).toFixed(2)}`}</button>
        <button type="button" onClick={() => setOpen(false)} style={{ ...field, cursor: "pointer" }}>Cancel</button>
      </div>
      {note}
    </div>
  );
}
