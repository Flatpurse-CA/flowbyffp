import { getShopContext } from "@/lib/dashboard/shop";
import { listAppointments, hasAnyAppointments } from "./appointments/actions";
import { getAutopilotState } from "./autopilot/actions";
import { getDailyBriefData } from "./daily-brief/actions";
import { HomeClient } from "./HomeClient";
import { getSetupChecklist } from "@/lib/dashboard/setupChecklist";
import { createAdminClient } from "@/lib/supabase/admin";
import { localParts, zonedTime } from "@/lib/scheduler";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function HomePage() {
  const ctx = await getShopContext();
  if (!ctx) return null;

  const now = new Date();
  // Days and months start at midnight where the shop is, not where the server is.
  const p = localParts(now, ctx.timezone);
  const todayStart = zonedTime(ctx.timezone, p.y, p.m, p.d, 0);
  const todayEnd = zonedTime(ctx.timezone, p.y, p.m, p.d + 1, 0);

  if (ctx.role === "staff") {
    const todaySchedule = await listAppointments(todayStart.toISOString(), todayEnd.toISOString());
    return <HomeClient role="staff" todaySchedule={todaySchedule} />;
  }

  const monthStart = zonedTime(ctx.timezone, p.y, p.m, 1, 0);
  const lastMonthStart = p.m === 1 ? zonedTime(ctx.timezone, p.y - 1, 12, 1, 0) : zonedTime(ctx.timezone, p.y, p.m - 1, 1, 0);

  const [everBooked, rangeAppts, autopilot, brief] = await Promise.all([
    hasAnyAppointments(),
    listAppointments(lastMonthStart.toISOString(), todayEnd.toISOString()),
    getAutopilotState(),
    getDailyBriefData(),
  ]);
  const setup = await getSetupChecklist(ctx.shopId, ctx.handle ?? null);
  // Recovered = visits AutoPilot brought back that were completed, from the ledger the recaps use.
  const { data: ledger } = await createAdminClient().from("attributions").select("value_cents, completed_at").eq("shop_id", ctx.shopId).eq("status", "completed").gte("completed_at", monthStart.toISOString());
  const recovered = (from: Date) => (ledger ?? []).filter((r) => new Date(r.completed_at as string) >= from).reduce((s, r) => s + Number(r.value_cents), 0) / 100;
  const { data: ob } = await createAdminClient().from("shops").select("onboarding").eq("id", ctx.shopId).maybeSingle();
  const monthGoal = Number((ob?.onboarding as { goalAmount?: number } | null)?.goalAmount) || 0;

  const todaySchedule = rangeAppts
    .filter(a => {
      const t = new Date(a.starts_at);
      return t >= todayStart && t < todayEnd;
    })
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());

  const monthRevenue = rangeAppts
    .filter(a => a.status === "completed" && new Date(a.starts_at) >= monthStart)
    .reduce((s, a) => s + Number(a.price), 0);
  const lastMonthRevenue = rangeAppts
    .filter(a => a.status === "completed" && new Date(a.starts_at) >= lastMonthStart && new Date(a.starts_at) < monthStart)
    .reduce((s, a) => s + Number(a.price), 0);
  const monthRevenueDeltaPct = lastMonthRevenue > 0
    ? Math.round(((monthRevenue - lastMonthRevenue) / lastMonthRevenue) * 1000) / 10
    : null;

  return (
    <HomeClient
      role="owner"
      everBooked={everBooked}
      setup={setup}
      todaySchedule={todaySchedule}
      autopilot={autopilot}
      todayAutopilotRevenue={recovered(todayStart)}
      recoveredThisMonth={recovered(monthStart)}
      needsYou={brief.needsYou}
      todayBookingsCount={brief.today.bookingsCount}
      nextAppointmentTime={brief.today.nextAppointmentTime}
      revenueScheduled={brief.today.revenueScheduled}
      staffWorking={brief.today.staffWorking}
      monthRevenue={monthRevenue}
      monthRevenueDeltaPct={monthRevenueDeltaPct}
      monthGoal={monthGoal}
    />
  );
}
