import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { readUnsubscribeToken } from "@/lib/unsubscribe";
import { unsubscribe } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

const wrap: React.CSSProperties = { minHeight: "100dvh", background: "#fff", color: "#111", fontFamily: "system-ui, sans-serif", padding: "64px 20px", display: "flex", justifyContent: "center" };

/** Needs a button press, because mail apps open links on their own to scan them. */
export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const [{ token }, { done }] = await Promise.all([params, searchParams]);
  const who = readUnsubscribeToken(token);
  const { data: shop } = who ? await createAdminClient().from("shops").select("name").eq("id", who.shopId).maybeSingle() : { data: null };
  return (
    <main style={wrap}>
      <div style={{ width: "100%", maxWidth: 420 }}>
        {!who || !shop ? (
          <>
            <h1 style={{ fontSize: 24, margin: "0 0 8px" }}>This link doesn&apos;t work</h1>
            <p style={{ margin: 0, color: "#555", lineHeight: 1.6 }}>Open the unsubscribe link in your most recent email and try again.</p>
          </>
        ) : done ? (
          <>
            <h1 style={{ fontSize: 24, margin: "0 0 8px" }}>You&apos;re unsubscribed</h1>
            <p style={{ margin: 0, color: "#555", lineHeight: 1.6 }}>{shop.name} won&apos;t send offers or reminders to rebook to {who.email}. You&apos;ll still get emails about visits you book.</p>
          </>
        ) : (
          <>
            <h1 style={{ fontSize: 24, margin: "0 0 8px" }}>Unsubscribe from {shop.name}?</h1>
            <p style={{ margin: "0 0 24px", color: "#555", lineHeight: 1.6 }}>{who.email} will stop getting offers and reminders to rebook. You&apos;ll still get emails about visits you book.</p>
            <form action={unsubscribe}>
              <input type="hidden" name="token" value={token} />
              <button type="submit" style={{ width: "100%", padding: "14px 0", border: "none", borderRadius: 12, background: "#6d28d9", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>Unsubscribe</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
