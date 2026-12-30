import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { POLICY_COLUMNS, amountFor, insideWindow, policyText, type Policy } from "@/lib/booking/policy";
import { VOICE_SOURCE } from "@/lib/voice/core";
import { ManageBooking } from "./ManageBooking";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false } };

export default async function ManagePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ deposit?: string }> }) {
  const [{ token }, { deposit }] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{24}$/.test(token)) notFound();
  const admin = createAdminClient();
  const { data: a } = await admin.from("appointments").select("shop_id, client_name, service_name, stylist_name, starts_at, price, status, booking_source, deposit_amount, paid_amount").eq("manage_token", token).maybeSingle();
  if (!a) notFound();
  const { data: shop } = await admin.from("shops").select(`name, phone, timezone, stripe_connected, ${POLICY_COLUMNS}`).eq("id", a.shop_id).maybeSingle();
  const p = shop as unknown as Policy & { name: string; phone: string | null; timezone: string | null; stripe_connected: boolean | null };
  const { data: form } = await admin.from("intake_forms").select("id").eq("shop_id", a.shop_id).eq("active", true).limit(1);
  const { inside, upcoming } = timing(a.starts_at as string, p.cancel_window_hours);
  // Phone bookings pay their deposit from here.
  const byPhone = a.booking_source === VOICE_SOURCE && Number(a.deposit_amount ?? 0) > 0;
  return (
    <ManageBooking
      token={token}
      tz={p.timezone ?? "America/Edmonton"}
      shopName={p.name} shopPhone={p.phone}
      firstName={String(a.client_name).split(" ")[0]}
      service={a.service_name as string} staff={(a.stylist_name as string | null) ?? null}
      startsAt={a.starts_at as string}
      active={["confirmed", "deposit", "pending"].includes(a.status as string) && upcoming}
      cancelled={a.status === "cancelled"}
      inside={inside}
      lateFee={inside ? amountFor(p.late_cancel_fee_mode, p.late_cancel_fee_value, Number(a.price)) : 0}
      depositDue={byPhone && a.status === "deposit" && a.paid_amount == null && p.stripe_connected ? Number(a.deposit_amount) : 0}
      depositPaid={byPhone && a.paid_amount != null ? Number(a.deposit_amount) : 0}
      depositFailed={deposit === "retry"}
      policy={policyText(p, Number(a.price))}
      intakeHref={form?.length ? `/a/${token}/intake` : null}
    />
  );
}

function timing(startsAt: string, hours: number) {
  return { inside: insideWindow(startsAt, hours), upcoming: new Date(startsAt).getTime() > Date.now() };
}
