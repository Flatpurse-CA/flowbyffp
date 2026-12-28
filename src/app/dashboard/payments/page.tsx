import { canRefund } from "@/lib/auth/permissions";
import { SHOP_TZ } from "@/lib/dashboard/shopTime";
import { redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { listPayments } from "./actions";
import { RefundButton } from "./RefundButton";
import { StripePayments } from "./StripePayments";
import { createAdminClient } from "@/lib/supabase/admin";

const PAYOUT_HREF = "/api/payments/payout-report?days=30";
import { getShopContext } from "@/lib/dashboard/shop";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const card: React.CSSProperties = {
  background: "var(--dsurface1)",
  border: "1px solid var(--dw07)",
  borderRadius: 16,
  padding: "18px 20px",
};

function fmtPrice(n: number) {
  return Number.isInteger(n) ? `C$${n}` : `C$${n.toFixed(2)}`;
}

const METHOD: Record<string, string> = { qr: "QR code", link: "Text link", reader: "Card reader", interac: "Interac", tap: "Tap to Pay", card: "Card online", cash: "Cash" };

const STATUS_COLOR: Record<string, { fg: string; bg: string }> = {
  completed: { fg: "var(--dst-green-fg)", bg: "var(--dst-green-bg)" },
  deposit:   { fg: "var(--dst-amber-fg)", bg: "var(--dst-amber-bg)" },
  confirmed: { fg: "var(--dst-blue-fg)", bg: "var(--dst-blue-bg)" },
  pending:   { fg: "var(--dw45)",     bg: "var(--dw06)" },
  cancelled: { fg: "var(--dst-red-fg)", bg: "var(--dst-red-bg)" },
};

export default async function PaymentsPage() {
  const ctx = await getShopContext();
  // Staff reach Payments only when the owner lets them issue refunds.
  const refunder = await canRefund(ctx);
  if (ctx && ctx.role !== "owner" && !refunder) redirect("/dashboard");
  const isOwner = refunder;

  const now = new Date();
  const rangeStart = new Date(now);
  rangeStart.setDate(rangeStart.getDate() - 90);

  const payments = ctx ? await listPayments(rangeStart.toISOString(), now.toISOString()) : [];

  const { data: shop } = ctx?.role === "owner" ? await createAdminClient().from("shops").select("stripe_connected").eq("id", ctx.shopId).maybeSingle() : { data: null };

  const tipsByStaff = Object.entries(payments.reduce<Record<string, number>>((m, p) => {
    if (p.tipAmount) m[p.staffName ?? "Unassigned"] = (m[p.staffName ?? "Unassigned"] ?? 0) + p.tipAmount;
    return m;
  }, {})).sort((x, y) => y[1] - x[1]);
  const totalCollected = payments.reduce((s, p) => s + (p.paidAmount ?? p.depositAmount ?? 0), 0);
  const totalTips = payments.reduce((s, p) => s + (p.tipAmount ?? 0), 0);
  const outstandingDeposits = payments.filter(p => p.status === "deposit").length;

  const fmtDate = (iso: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: ctx?.timezone ?? SHOP_TZ, month: "short", day: "numeric" }).format(new Date(iso));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div>
        <h1 style={{ color: "var(--dtext)", fontSize: 22, fontWeight: 800, margin: "0 0 3px", letterSpacing: "-0.03em" }}>Payments</h1>
        <p style={{ color: "var(--dw35)", fontSize: 13, margin: 0 }}>Transaction history from your last 90 days of bookings.{isOwner && <> <a href={PAYOUT_HREF} style={{ color: "rgb(109,40,217)", fontWeight: 600 }}>Download payout report (CSV)</a></>}</p>
      </div>

      {tipsByStaff.length > 0 && (
        <div style={{ ...card }}>
          <p style={{ color: "var(--dw35)", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", margin: "0 0 8px" }}>Tips by staff (untaxed, paid to staff)</p>
          {tipsByStaff.map(([name, amt]) => (
            <div key={name} style={{ display: "flex", justifyContent: "space-between", color: "var(--dtext)", fontSize: 13.5, padding: "3px 0" }}><span>{name}</span><strong>{fmtPrice(amt)}</strong></div>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        <div style={{ ...card, flex: "1 1 180px" }}>
          <p style={{ color: "var(--dw35)", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", margin: "0 0 8px" }}>Collected</p>
          <p style={{ color: "var(--dtext)", fontSize: 26, fontWeight: 800, margin: 0, letterSpacing: "-0.03em" }}>{fmtPrice(totalCollected)}</p>
        </div>
        <div style={{ ...card, flex: "1 1 180px" }}>
          <p style={{ color: "var(--dw35)", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", margin: "0 0 8px" }}>Tips</p>
          <p style={{ color: "var(--dtext)", fontSize: 26, fontWeight: 800, margin: 0, letterSpacing: "-0.03em" }}>{fmtPrice(totalTips)}</p>
        </div>
        <div style={{ ...card, flex: "1 1 180px" }}>
          <p style={{ color: "var(--dw35)", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", margin: "0 0 8px" }}>Outstanding deposits</p>
          <p style={{ color: "var(--dtext)", fontSize: 26, fontWeight: 800, margin: 0, letterSpacing: "-0.03em" }}>{outstandingDeposits}</p>
        </div>
      </div>

      {payments.length === 0 ? (
        <div style={{ ...card, textAlign: "center", padding: "40px 20px" }}>
          <Wallet size={22} color="var(--dw25)" style={{ display: "block", margin: "0 auto 10px" }} />
          <p style={{ color: "var(--dw3)", fontSize: 13, margin: 0 }}>No payments yet. They show up here once a client pays or leaves a deposit.</p>
        </div>
      ) : (
        <div style={{ background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead>
              <tr style={{ background: "var(--dsurface2)" }}>
                {["Client", "Service", "Date", "Method", "Status", "Amount", ...(isOwner ? [""] : [])].map(h => (
                  <th key={h} style={{ padding: "10px 16px", textAlign: "left", color: "var(--dw35)", fontSize: 10.5, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", borderBottom: "1px solid var(--dw06)", whiteSpace: "nowrap" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payments.map((p, i) => {
                const amount = p.paidAmount ?? p.depositAmount ?? 0;
                const statusColor = STATUS_COLOR[p.status] ?? STATUS_COLOR.pending;
                return (
                  <tr key={p.id} style={{ borderBottom: i < payments.length - 1 ? "1px solid var(--dw04)" : "none" }}>
                    <td style={{ padding: "12px 16px", color: "var(--dtext)", fontSize: 13, fontWeight: 600 }}>{p.clientName}</td>
                    <td style={{ padding: "12px 16px", color: "var(--dw55)", fontSize: 12.5 }}>{p.serviceName}</td>
                    <td style={{ padding: "12px 16px", color: "var(--dw35)", fontSize: 12 }}>{fmtDate(p.startsAt)}</td>
                    <td style={{ padding: "12px 16px", color: "var(--dw45)", fontSize: 12.5 }}>{p.paymentMethod ? METHOD[p.paymentMethod] ?? p.paymentMethod : ""}</td>
                    <td style={{ padding: "12px 16px" }}>
                      <span style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: 20, letterSpacing: "0.03em", textTransform: "uppercase", color: statusColor.fg, background: statusColor.bg }}>
                        {p.status === "deposit" ? "Deposit" : p.status}
                      </span>
                    </td>
                    <td style={{ padding: "12px 16px", color: "var(--dtext)", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap" }}>
                      {fmtPrice(amount)}{p.tipAmount ? <span style={{ display: "block", color: "var(--dw6, var(--dw7))", fontWeight: 500, fontSize: 12.5 }}>{fmtPrice(p.tipAmount)} of it tip</span> : ""}
                      {p.refundedAmount > 0 && <span style={{ display: "block", color: "rgb(220,38,38)", fontWeight: 600, fontSize: 11.5 }}>-{fmtPrice(p.refundedAmount)} refunded</span>}
                    </td>
                    {isOwner && <td style={{ padding: "12px 16px" }}>{p.paidAmount ? <RefundButton appointmentId={p.id} max={Math.round((p.paidAmount - p.refundedAmount) * 100) / 100} /> : null}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {shop?.stripe_connected && <StripePayments />}
    </div>
  );
}
