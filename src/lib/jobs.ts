import type { JobHandler } from "@/lib/scheduler";
import { sendShopSms } from "@/lib/sms/allowance";
import { runDigestJob } from "@/lib/digests";
import { sendReviewRequest } from "@/lib/reminders";
import { snapshotDefaults } from "@/lib/dashboard/defaults";

/** Job handlers for the scheduler (FL-004). Add a kind here to schedule new work. */
export const JOB_HANDLERS: Record<string, JobHandler> = {
  // An automated text held back by quiet hours, now inside the 8am-9pm window.
  "sms.send": async (p) => {
    const r = await sendShopSms(String(p.shopId), String(p.to), String(p.body), { marketing: Boolean(p.marketing), kind: (p.kind as string | null) ?? undefined });
    if (r.error && !r.overAllowance) throw new Error(r.error);
  },
  // Queued when a visit is completed (Settings > Notifications > Reviews).
  "review.request": async (p) => { await sendReviewRequest(String(p.appointmentId)); },
  // 30 days after onboarding: which defaults the shop kept (Admin > Defaults).
  "defaults.snapshot": async (p) => { await snapshotDefaults(String(p.shopId)); },
  // Owner digests at local time; each run re-checks plan, prefs and status.
  "brief.daily": async (p) => { await runDigestJob("brief.daily", String(p.shopId)); },
  "recap.weekly": async (p) => { await runDigestJob("recap.weekly", String(p.shopId)); },
  "recap.monthly": async (p) => { await runDigestJob("recap.monthly", String(p.shopId)); },
};
