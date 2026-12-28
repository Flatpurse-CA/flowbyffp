import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { SMART_DEFAULTS, type DefaultKey } from "@/lib/smartDefaults";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const REPORTED: Record<string, number> = { none: 0, "1-2": 2, "3-5": 4, "6+": 7 };
const METHODS: [string, string][] = [["qr", "QR code"], ["link", "Text link"], ["reader", "Card reader"], ["interac", "Interac"], ["tap", "Tap to Pay"], ["card", "Card online"], ["cash", "Cash"]];
const PLAN: Record<string, string> = { starter: "Starter", pro: "Pro", pro_plus: "Pro+", enterprise: "Enterprise" };

/** Reads every row: the API returns at most 1,000 at a time. */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < 50_000; i += 1000) {
    const { data } = await page(i, i + 999);
    out.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < 1000) break;
  }
  return out;
}

type Shop = { id: string; plan: string | null; subscription_status: string | null; trial_started_at: string | null; trial_override: boolean | null; defaults_applied: Record<string, boolean> | null; defaults_applied_at: string; defaults_kept_30d: Record<string, boolean> | null; onboarding: { noShows?: string } | null };

async function load(admin: SupabaseClient) {
  const now = Date.now();
  const since = new Date(now - 30 * DAY).toISOString();
  const shops = await all<Shop>((a, b) => admin.from("shops").select("id, plan, subscription_status, trial_started_at, trial_override, defaults_applied, defaults_applied_at, defaults_kept_30d, onboarding").not("defaults_applied_at", "is", null).order("id").range(a, b));
  const ids = new Set(shops.map((s) => s.id));
  const done = () => admin.from("appointments").select("id", { count: "exact", head: true }).eq("status", "completed").is("import_id", null).gte("completed_at", since);
  const [recovered, noShows, checkouts, next, ...methods] = await Promise.all([
    all<{ shop_id: string; value_cents: number }>((a, b) => admin.from("attributions").select("shop_id, value_cents").eq("status", "completed").order("id").range(a, b)),
    all<{ shop_id: string; starts_at: string }>((a, b) => admin.from("appointments").select("shop_id, starts_at").eq("status", "no_show").is("import_id", null).order("id").range(a, b)),
    done(),
    admin.from("appointments").select("id", { count: "exact", head: true }).not("booked_from_id", "is", null).gte("created_at", since),
    ...METHODS.map(([m]) => done().eq("payment_method", m)),
  ]);

  const full = shops.filter((s) => s.defaults_kept_30d);
  const kept = SMART_DEFAULTS.map((d) => {
    const had = full.filter((s) => s.defaults_applied?.[d.key as DefaultKey]);
    const still = had.filter((s) => s.defaults_kept_30d?.[d.key]);
    return { title: d.title, where: d.where, had: had.length, still: still.length, pct: had.length ? Math.round((still.length / had.length) * 100) : null };
  });

  // No-shows a week, first 30 days in Flow against what the owner told us at signup.
  const month = shops.filter((s) => now - Date.parse(s.defaults_applied_at) >= 30 * DAY && s.onboarding?.noShows && s.onboarding.noShows in REPORTED);
  const firstMonth = month.map((s) => { const t = Date.parse(s.defaults_applied_at); return noShows.filter((a) => a.shop_id === s.id && Date.parse(a.starts_at) >= t && Date.parse(a.starts_at) < t + 30 * DAY).length / (30 / 7); });
  const avg = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);

  const ended = shops.filter((s) => !s.trial_override && s.trial_started_at && now - Date.parse(s.trial_started_at) > 14 * DAY && s.subscription_status !== "trialing");
  const paying = ended.filter((s) => s.subscription_status === "active");
  const plans = Object.entries(paying.reduce<Record<string, number>>((m, s) => ({ ...m, [s.plan ?? "starter"]: (m[s.plan ?? "starter"] ?? 0) + 1 }), {}));

  const completed = checkouts.count ?? 0;
  const byMethod = METHODS.map(([, label], i) => ({ label, count: (methods[i] as { count: number | null }).count ?? 0 }));
  const inFlow = byMethod.filter((m) => m.label !== "Cash").reduce((s, m) => s + m.count, 0);
  const rec = recovered.filter((r) => ids.has(r.shop_id)).reduce((s, r) => s + r.value_cents, 0) / 100;
  return {
    shops: shops.length, full: full.length, kept,
    reported: avg(month.map((s) => REPORTED[s.onboarding!.noShows!])), actual: avg(firstMonth), compared: month.length,
    recoveredEach: shops.length ? rec / shops.length : null,
    ended: ended.length, paying: paying.length, plans, completed, next: next.count ?? 0, inFlow, byMethod,
  };
}

const card: React.CSSProperties = { background: "var(--asurface1)", border: "1px solid var(--aw07)", borderRadius: 14, padding: "16px 18px" };
const cell: React.CSSProperties = { padding: "11px 16px", borderTop: "1px solid var(--aw07)", fontSize: 14, color: "var(--atext2)", textAlign: "left" };
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "No data yet");

function Stat({ title, value, note }: { title: string; value: string; note: string }) {
  return (
    <div style={card}>
      <h2 style={{ color: "var(--atext2)", fontSize: 13.5, fontWeight: 650, margin: 0 }}>{title}</h2>
      <p style={{ color: "var(--atext)", fontSize: value.length > 9 ? 18 : 26, fontWeight: 800, letterSpacing: "-0.03em", margin: "6px 0 2px" }}>{value}</p>
      <p style={{ color: "var(--atext2)", fontSize: 13, lineHeight: 1.45, margin: 0 }}>{note}</p>
    </div>
  );
}

/** Smart Defaults spec: which defaults salons keep after 30 days, and whether they pay off. */
export default async function DefaultsPage() {
  await requireAdmin();
  const d = await load(createAdminClient());
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <h1 style={{ color: "var(--atext)", fontSize: 22, fontWeight: 800, margin: "0 0 4px" }}>Smart defaults</h1>
        <p style={{ color: "var(--atext2)", fontSize: 14, margin: 0 }}>{d.shops} {d.shops === 1 ? "shop" : "shops"} set up with the defaults. {d.full} {d.full === 1 ? "has" : "have"} reached 30 days.</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12 }}>
        <Stat title="No-shows a week, first 30 days" value={d.actual == null ? "No data yet" : d.actual.toFixed(1)} note={d.reported == null ? "Compared with what owners told us at signup" : `${d.reported.toFixed(1)} reported at signup, ${d.compared} shops`} />
        <Stat title="Recovered per shop" value={d.recoveredEach == null ? "No data yet" : `$${Math.round(d.recoveredEach).toLocaleString("en-CA")}`} note="Completed visits AutoPilot brought back" />
        <Stat title="Trial to paid" value={pct(d.paying, d.ended)} note={d.plans.length ? d.plans.map(([p, n]) => `${PLAN[p] ?? p} ${n}`).join(", ") : `${d.ended} trials ended`} />
        <Stat title="Next visit booked at checkout" value={pct(d.next, d.completed)} note={`${d.next} of ${d.completed} checkouts, last 30 days`} />
        <Stat title="Paid through Flow" value={pct(d.inFlow, d.completed)} note={`${d.inFlow} of ${d.completed} visits, last 30 days`} />
      </div>

      <section style={{ ...card, padding: 0, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
          <caption style={{ textAlign: "left", padding: "16px 16px 10px", color: "var(--atext)", fontSize: 16, fontWeight: 800 }}>Still on after 30 days</caption>
          <thead><tr>{["Default", "Where", "Kept", "Verdict"].map((h) => <th key={h} scope="col" style={{ ...cell, fontSize: 13, fontWeight: 650 }}>{h}</th>)}</tr></thead>
          <tbody>
            {d.kept.map((k) => (
              <tr key={k.title}>
                <th scope="row" style={{ ...cell, color: "var(--atext)", fontWeight: 650 }}>{k.title}</th>
                <td style={cell}>{k.where}</td>
                <td style={{ ...cell, fontVariantNumeric: "tabular-nums" }}>{k.pct == null ? "No data yet" : `${k.pct}% (${k.still} of ${k.had})`}</td>
                <td style={{ ...cell, fontWeight: 650, color: k.pct != null && k.pct < 70 ? "rgb(220,38,38)" : "var(--atext2)" }}>{k.pct == null ? "" : k.pct < 70 ? "Wrong default, turn it off for new shops" : k.pct > 95 ? "Kept. If owners complain, it's too hard to find" : "Good default"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section style={{ ...card, padding: 0, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 420 }}>
          <caption style={{ textAlign: "left", padding: "16px 16px 10px", color: "var(--atext)", fontSize: 16, fontWeight: 800 }}>How clients paid, last 30 days</caption>
          <tbody>
            {d.byMethod.map((m) => (
              <tr key={m.label}><th scope="row" style={{ ...cell, color: "var(--atext)", fontWeight: 650 }}>{m.label}</th><td style={{ ...cell, fontVariantNumeric: "tabular-nums" }}>{m.count}</td><td style={{ ...cell, fontVariantNumeric: "tabular-nums" }}>{pct(m.count, d.completed)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
