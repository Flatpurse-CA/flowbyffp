import { createAdminClient } from "@/lib/supabase/admin";
import { alertAdmins } from "@/lib/adminAlerts";
import { DEFAULT_TZ, localParts } from "@/lib/scheduler";

export const AI_CRAWLERS = ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot"] as const;
export type AiCrawler = (typeof AI_CRAWLERS)[number];
export type CrawlerRow = { bot: string; path: string; visits: number };

/** Which AI crawler a request says it is. The name can be faked, so counts are a guide, not proof. */
export function aiCrawler(userAgent: string | null): AiCrawler | null {
  const ua = (userAgent ?? "").toLowerCase();
  return AI_CRAWLERS.find((b) => ua.includes(b.toLowerCase())) ?? null;
}

/** Never throws: counting a visit must not break the page. */
export async function logCrawlerVisit(bot: AiCrawler, path: string): Promise<void> {
  try {
    const { error } = await createAdminClient().rpc("log_ai_crawler_visit", { p_bot: bot, p_path: path });
    if (error) console.error("ai crawler visit not counted", error.message);
  } catch (e) {
    console.error("ai crawler visit not counted", e);
  }
}

/** Visits per bot, and per page within each bot, busiest first. Every bot is listed, even at zero. */
export function crawlerSections(rows: CrawlerRow[], before: CrawlerRow[]) {
  const total = (list: CrawlerRow[], bot: string) => list.filter((r) => r.bot === bot).reduce((n, r) => n + r.visits, 0);
  const counts = AI_CRAWLERS.map((bot) => ({ bot, now: total(rows, bot), last: total(before, bot) }));
  const sections = AI_CRAWLERS.map((bot) => {
    const pages = new Map<string, number>();
    for (const r of rows) if (r.bot === bot) pages.set(r.path, (pages.get(r.path) ?? 0) + r.visits);
    const sorted = [...pages].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { title: `${bot}: ${sorted.length} ${sorted.length === 1 ? "page" : "pages"}`, lines: sorted.length ? sorted.map(([p, n]) => `${p}: ${n}`) : ["No visits this week"] };
  });
  return { counts, sections };
}

const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

/** Monday from 8am Mountain: last week's AI crawler visits, Monday to Sunday. Sent once a week. */
export async function sendCrawlerReport(now = new Date()): Promise<"sent" | "skip"> {
  const p = localParts(now, DEFAULT_TZ);
  if (new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() !== 1 || p.h < 8) return "skip";
  const admin = createAdminClient();
  const { count: already } = await admin.from("message_log").select("id", { count: "exact", head: true })
    .eq("kind", "admin_ai_crawlers").gte("created_at", new Date(now.getTime() - 3 * 86_400_000).toISOString());
  if (already) return "skip";

  const [monday, from, prev] = [ymd(p.y, p.m, p.d), ymd(p.y, p.m, p.d - 7), ymd(p.y, p.m, p.d - 14)];
  const load = (a: string, b: string) => admin.from("ai_crawler_visits").select("bot, path, visits").gte("day", a).lt("day", b).limit(10000);
  const [week, before] = await Promise.all([load(from, monday), load(prev, from)]);
  if (week.error || before.error) return "skip"; // table not there yet
  const { counts, sections } = crawlerSections(week.data as CrawlerRow[], before.data as CrawlerRow[]);
  const all = counts.reduce((n, c) => n + c.now, 0);
  const to = ymd(p.y, p.m, p.d - 1);
  await alertAdmins({
    kind: "admin_ai_crawlers",
    subject: `AI crawlers on Flow: ${all} ${all === 1 ? "visit" : "visits"} last week`,
    heading: `AI crawler visits, ${from} to ${to}`,
    rows: counts.map((c) => [c.bot, `${c.now} ${c.now === 1 ? "visit" : "visits"} (${c.last} the week before)`] as [string, string]),
    sections,
  });
  return "sent";
}
