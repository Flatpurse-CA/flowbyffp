import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getShopContext } from "@/lib/dashboard/shop";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadActivity, type ActivityItem } from "@/lib/dashboard/activity";
import { SMART_DEFAULTS, defaultByKey } from "@/lib/smartDefaults";
import { loadDefaults } from "@/lib/dashboard/defaults";
import { FeatureSwitch } from "./FeatureSwitch";

export const dynamic = "force-dynamic";
export const metadata = { title: "Activity" };

const EXTRA = [{ key: "birthday", title: "Birthday offer" }, { key: "frontdesk", title: "AI Front Desk" }, { key: "settings", title: "Your changes" }];

/** Everything Flow did on its own, for every automated feature, with its switch. */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const ctx = await getShopContext();
  if (!ctx || ctx.role !== "owner") redirect("/dashboard");
  const admin = createAdminClient();
  const options = [...SMART_DEFAULTS.map((d) => ({ key: d.key as string, title: d.title })), ...EXTRA];
  const asked = (await searchParams).f;
  const f = options.find((o) => o.key === asked)?.key;
  const [items, defaults] = await Promise.all([loadActivity(admin, ctx.shopId, f), loadDefaults(admin, ctx.shopId)]);
  const feature = f ? defaultByKey(f) : undefined;

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.timezone, weekday: "long", month: "long", day: "numeric" });
  const time = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.timezone, hour: "numeric", minute: "2-digit" });
  const days: { label: string; items: ActivityItem[] }[] = [];
  for (const it of items) {
    const label = day.format(new Date(it.at));
    if (days.at(-1)?.label === label) days.at(-1)!.items.push(it); else days.push({ label, items: [it] });
  }

  const chip = (on: boolean): React.CSSProperties => ({ display: "inline-flex", alignItems: "center", minHeight: 40, padding: "0 14px", borderRadius: 11, whiteSpace: "nowrap", fontSize: 14, fontWeight: 650, textDecoration: "none", border: `1px solid ${on ? "rgb(109,40,217)" : "var(--dw1)"}`, background: on ? "rgb(109,40,217)" : "var(--dsurface1)", color: on ? "white" : "var(--dtext)" });
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <Link href="/dashboard/settings?tab=AutoPilot" style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--dpurple-text)", fontSize: 14, fontWeight: 650, textDecoration: "none", minHeight: 32 }}><ChevronLeft size={16} /> Settings</Link>
        <h1 style={{ color: "var(--dtext)", fontSize: 24, fontWeight: 800, letterSpacing: "-0.03em", margin: "4px 0 0" }}>What Flow has done</h1>
      </div>
      <nav aria-label="Filter by feature" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href="/dashboard/settings/activity" style={chip(!f)} aria-current={!f ? "page" : undefined}>Everything</Link>
        {options.map((o) => <Link key={o.key} href={`/dashboard/settings/activity?f=${o.key}`} style={chip(f === o.key)} aria-current={f === o.key ? "page" : undefined}>{o.title}</Link>)}
      </nav>
      {feature && defaults && <FeatureSwitch key={feature.key} id={feature.key} title={feature.title} line={feature.line} initial={feature.isOn(defaults.row)} preview={defaults.previews[feature.key] ?? null} />}
      {items.length === 0 && (
        <p style={{ color: "var(--dtext)", fontSize: 15, background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16, padding: 24, margin: 0 }}>
          {feature ? `${feature.title} hasn't done anything yet. It shows up here the first time it does.` : "Nothing yet. Messages, reminders, payments and bookings Flow handles show up here."}
        </p>
      )}
      {days.map((d) => (
        <section key={d.label}>
          <h2 style={{ color: "var(--dtext)", fontSize: 15, fontWeight: 750, margin: "0 0 8px" }}>{d.label}</h2>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, background: "var(--dsurface1)", border: "1px solid var(--dw07)", borderRadius: 16 }}>
            {d.items.map((it, i) => (
              <li key={it.id} style={{ display: "flex", gap: 16, padding: "13px 20px", borderTop: i ? "1px solid var(--dw06)" : "none" }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", color: "var(--dtext)", fontSize: 14.5, fontWeight: 650 }}>{it.title}</span>
                  {it.detail && <span style={{ display: "block", color: it.bad ? "var(--dred-text)" : "var(--dw6, var(--dw7))", fontSize: 13.5, lineHeight: 1.45, marginTop: 1, overflowWrap: "anywhere" }}>{it.detail}</span>}
                </span>
                <time dateTime={it.at} style={{ color: "var(--dw6, var(--dw7))", fontSize: 13.5, whiteSpace: "nowrap" }}>{time.format(new Date(it.at))}</time>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
