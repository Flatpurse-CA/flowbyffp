import { NextRequest, NextResponse } from "next/server";
import { runDueJobs } from "@/lib/scheduler";
import { JOB_HANDLERS } from "@/lib/jobs";
import { seedDigestJobs } from "@/lib/digests";
import { runLifecycleEmails } from "@/lib/lifecycleEmails";
import { runShortReminders } from "@/lib/reminders";
import { sendCrawlerReport } from "@/lib/aiCrawlers";
import { reportEmailProblems } from "@/lib/emailDelivery";
import { createAdminClient } from "@/lib/supabase/admin";
import { queueWinbacks, runCallQueue } from "@/lib/voice/outbound";
import { billVoiceOverage } from "@/lib/voice/overage";

// Runs due scheduled jobs (FL-004). Called every 10 minutes by Supabase pg_cron
// (token in Vault, migration 0074) and daily by Vercel cron as a backstop.
export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function authorized(req: NextRequest): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  const secret = process.env.CRON_SECRET;
  if (secret && auth === `Bearer ${secret}`) return true;
  if (!auth.startsWith("Bearer jobs:")) return false;
  const { data } = await createAdminClient().rpc("verify_jobs_token", { p_token: auth.slice("Bearer jobs:".length) });
  return data === true;
}

export async function GET(req: NextRequest) {
  if (!(await authorized(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Queue each shop's next brief/recaps once an hour (idempotent), then run what's due.
  // Once an hour too: signup follow-ups and the team's morning summary (each send is deduped).
  const hourly = new Date().getUTCMinutes() < 10;
  const seeded = hourly ? await seedDigestJobs() : null;
  const lifecycle = hourly ? await runLifecycleEmails().catch((e) => ({ error: String(e) })) : null;
  const crawlers = hourly ? await sendCrawlerReport().catch((e) => ({ error: String(e) })) : null;
  const emailProblems = hourly ? await reportEmailProblems().catch((e) => ({ error: String(e) })) : null;
  // Flow Voice: win-back calls are lined up once a day at 16:00 UTC, then whoever is due gets called.
  const db = createAdminClient();
  const winbacks = hourly && new Date().getUTCHours() === 16 ? await queueWinbacks(db).catch((e) => ({ error: String(e) })) : null;
  const overage = hourly ? await billVoiceOverage(db).catch((e) => ({ error: String(e) })) : null;
  const calls = await runCallQueue(db).catch((e) => ({ error: String(e) }));
  const reminders = await runShortReminders().catch((e) => ({ error: String(e) }));
  return NextResponse.json({ crawlers, emailProblems, seeded, lifecycle, winbacks, overage, calls, reminders, ran: await runDueJobs(JOB_HANDLERS) });
}
