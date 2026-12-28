import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadCheckout, syncClientPayment } from "@/lib/checkout/settle";
import { suggestNext } from "@/lib/checkout/nextVisit";
import { PayClient } from "./PayClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay your bill", robots: { index: false, follow: false } };

/** The client's own bill, opened from the QR code at the chair or the text message. */
export default async function PayPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const [{ token }, { done }] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{24}$/.test(token)) notFound();
  const admin = createAdminClient();
  let c = await loadCheckout(admin, { token });
  if (!c) notFound();
  if (done && c.appt.status !== "completed" && await syncClientPayment(admin, c)) c = (await loadCheckout(admin, { token })) ?? c;

  const paid = c.appt.status === "completed";
  const next = paid && c.shop.book_next_enabled ? await suggestNext(admin, { id: c.appt.id, shopId: c.appt.shop_id }) : null;
  return (
    <PayClient
      token={token} shopName={c.shop.name} firstName={c.appt.client_name.split(" ")[0]}
      service={c.appt.service_name} staff={c.appt.stylist_name}
      beforeTax={c.tax.subtotal} taxLines={c.tax.lines.map((l) => ({ label: l.label, amount: l.amount }))}
      paidBefore={c.paid} due={c.due} tipsOn={c.tipsOn} tipPresets={c.tipPresets}
      state={paid ? "paid" : ["cancelled", "no_show"].includes(c.appt.status) ? "closed" : done ? "checking" : "open"}
      paidTotal={Number(c.appt.paid_amount ?? 0)} paidTip={Number(c.appt.tip_amount ?? 0)}
      next={next?.pick && !next.bookedFor ? { startsAt: next.pick, tz: next.tz } : null}
      bookUrl={c.shop.handle ? `/book/${c.shop.handle}` : null}
    />
  );
}
