"use client";

import { useEffect, useState, useTransition } from "react";
import { OnTop } from "@/components/OnTop";
import Link from "next/link";
import { Check, X } from "lucide-react";
import type { TrialNotice, TrialPlan } from "@/lib/billing/trialNotice";
import { chooseTrialPlan, extendTrial } from "./trialActions";

const BILLING = "/dashboard/settings?tab=Billing";
const PURPLE = "rgb(109,40,217)";
const money = (n: number) => `C$${n.toLocaleString("en-CA", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const people = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const btn: React.CSSProperties = { width: "100%", minHeight: 52, background: PURPLE, color: "#fff", border: "none", borderRadius: 14, padding: "14px", fontSize: 16, fontWeight: 700, cursor: "pointer" };
const quiet: React.CSSProperties = { ...btn, background: "var(--dsurface2)", color: "var(--dtext)", border: "1px solid var(--dw1)" };
const h2: React.CSSProperties = { color: "var(--dtext)", fontSize: "clamp(26px, 5vw, 34px)", fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.12, margin: 0 };
const body: React.CSSProperties = { color: "var(--dw6, var(--dw7))", fontSize: 15, margin: 0, lineHeight: 1.5 };

const POINTS: Record<TrialPlan["key"], { keeps: string[]; stops: string | null }> = {
  starter: { keeps: ["Bookings, payments and your booking page", "Reminders and review requests"], stops: "AutoPilot and the AI Front Desk turn off" },
  pro: { keeps: ["Everything in Starter", "No-Show Recovery, AI Front Desk and Daily Brief"], stops: "Slot filler, win-back and rebooking turn off" },
  pro_plus: { keeps: ["Everything in Pro", "All six AutoPilot flows and Flow Coach"], stops: null },
};

/**
 * Day 12 of the trial: what Flow really did, then a plan to carry on with.
 * It opens once; after that a slim banner stays until the trial ends.
 */
export function TrialEndNotice({ notice, initialOpen = false }: { notice: TrialNotice; initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const [step, setStep] = useState<"results" | "confirm">("results");
  const [pick, setPick] = useState(notice.pick);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const seenKey = `flow-trial-end-${notice.chargeDate}`;

  useEffect(() => {
    let seen = false;
    try { seen = localStorage.getItem(seenKey) === "1"; } catch { /* storage blocked */ }
    if (!seen) setOpen(true); // eslint-disable-line react-hooks/set-state-in-effect
  }, [seenKey]);

  const close = () => {
    try { localStorage.setItem(seenKey, "1"); } catch { /* storage blocked */ }
    setOpen(false);
    setStep("results");
  };

  if (!open) {
    return (
      <div style={{ background: PURPLE, color: "#fff", padding: "10px 16px", fontSize: 13.5, fontWeight: 600, display: "flex", gap: 14, alignItems: "center", justifyContent: "center", flexWrap: "wrap" }}>
        <span>Your {notice.currentLabel} plan starts on {notice.chargeDate}.</span>
        <button type="button" onClick={() => setOpen(true)} style={{ background: "#fff", color: "rgb(76,29,149)", border: "none", borderRadius: 9, padding: "7px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>See your results</button>
      </div>
    );
  }

  const { stats } = notice;
  const chosen = notice.plans.find((p) => p.key === pick)!;
  const per = notice.per === "year" ? "a year" : "a month";
  // Real results only. Nothing recovered never shows as a zero: it falls back to the work Flow did.
  const headline = stats.rebooked > 0
    ? `AutoPilot rebooked ${people(stats.rebooked, "client", "clients")} worth ${money(stats.recovered)}.`
    : stats.upcoming.clients > 0
      ? `AutoPilot booked ${people(stats.upcoming.clients, "client", "clients")} worth ${money(stats.upcoming.value)}.`
      : stats.bookings > 0
        ? `Flow handled ${people(stats.bookings, "booking", "bookings")}${stats.payments > 0 ? ` and ${money(stats.payments)} in payments` : ""}.`
        : "You haven't seen Flow at full power yet.";
  const support = stats.rebooked > 0
    ? "Those clients came back, paid and left. You didn't have to chase them."
    : stats.upcoming.clients > 0
      ? "Those visits are on your calendar and still to come."
      : stats.bookings > 0
        ? "AutoPilot starts winning clients back as your client list grows."
        : "Book a free 20-minute setup call with George and we'll get your services, clients and AutoPilot running together.";

  const confirm = () => start(async () => {
    setError(null);
    if (pick !== notice.current) {
      const r = await chooseTrialPlan(pick);
      if (r.error) { setError(r.error); return; }
    }
    close();
  });

  return (
    <OnTop>
    <div role="dialog" aria-modal="true" aria-label="Your trial is ending" style={{ position: "fixed", inset: 0, zIndex: 400, background: "var(--dring)", overflowY: "auto", padding: "calc(env(safe-area-inset-top, 0px) + 28px) clamp(16px, 4vw, 56px) 40px" }}>
      <button type="button" aria-label="Close and decide later" onClick={close} style={{ position: "absolute", top: "calc(env(safe-area-inset-top, 0px) + 16px)", right: 16, width: 44, height: 44, borderRadius: 12, background: "var(--dsurface2)", border: "1px solid var(--dw1)", color: "var(--dtext)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><X size={19} /></button>

      {step === "results" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingRight: 56 }}>
            <p style={{ ...body, fontWeight: 700, color: "var(--dpurple-text)" }}>Your free trial ends on {notice.chargeDate}</p>
            <h2 style={{ ...h2, maxWidth: 820 }}>{headline}</h2>
            <p style={{ ...body, maxWidth: 620 }}>{support}</p>
          </div>

          {stats.rebooked > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              {stats.flows.map((f) => <Result key={f.key} label={f.label} value={money(f.value)} sub={people(f.clients, "client came back", "clients came back")} />)}
              {stats.upcoming.clients > 0 && <Result label="Still to come" value={money(stats.upcoming.value)} sub={`${people(stats.upcoming.clients, "visit", "visits")} on your calendar`} />}
              {stats.payments > 0 && <Result label="Payments through Flow" value={money(stats.payments)} sub={`across ${people(stats.bookings, "booking", "bookings")}`} />}
            </div>
          )}

          {stats.bookings === 0 && stats.rebooked === 0 && (
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <a href="mailto:george@flatpurse.com?subject=Flow%20setup%20call" style={{ ...quiet, width: "auto", padding: "14px 22px", textDecoration: "none", display: "inline-flex", alignItems: "center" }}>Book my setup call</a>
              {notice.canExtend && (
                <button type="button" disabled={pending} onClick={() => start(async () => { const r = await extendTrial(); setMsg(r.error ?? "Done. Your trial now runs 7 more days."); })} style={{ ...quiet, width: "auto", padding: "14px 22px" }}>
                  {pending ? "Extending..." : "Extend my trial 7 days"}
                </button>
              )}
              {msg && <p role="status" style={{ ...body, alignSelf: "center" }}>{msg}</p>}
            </div>
          )}

          <div>
            <h3 style={{ color: "var(--dtext)", fontSize: 19, fontWeight: 800, letterSpacing: "-0.02em", margin: "0 0 4px" }}>Pick the plan you want to carry on with</h3>
            <p style={{ ...body, fontSize: 14, marginBottom: 14 }}>
              {pick === notice.pick && notice.pick !== "starter" ? `We picked ${chosen.label} because it keeps what you're using now.` : "You can change it any time in Settings."} If you do nothing, {notice.currentLabel} starts on {notice.chargeDate}.
            </p>
            <div role="radiogroup" aria-label="Plan" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 12 }}>
              {notice.plans.map((p) => <PlanCard key={p.key} plan={p} per={per} staff={notice.staff} current={p.key === notice.current} on={p.key === pick} onPick={() => setPick(p.key)} />)}
            </div>
            {(notice.founders || notice.discounted) && <p style={{ ...body, fontSize: 13, marginTop: 12 }}>{notice.founders ? "These are your Founders prices." : "Your discount comes off these prices."}</p>}
          </div>

          <div style={{ maxWidth: 420, width: "100%" }}>
            <button type="button" style={btn} onClick={() => setStep("confirm")}>Continue with {chosen.label}</button>
          </div>
        </div>
      ) : (
        <div style={{ maxWidth: 520, margin: "4vh auto 0", display: "flex", flexDirection: "column", gap: 18 }}>
          <h2 style={h2}>{chosen.label} starts on {notice.chargeDate}</h2>
          <div style={{ background: "var(--dsurface2)", border: "1px solid var(--dw1)", borderRadius: 16, padding: "18px 20px", display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
            <span style={{ color: "var(--dtext)", fontSize: 16, fontWeight: 700 }}>{chosen.label}</span>
            <span style={{ color: "var(--dtext)", fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em" }}>{money(chosen.price)} <small style={{ fontSize: 13, fontWeight: 600 }}>{per} plus tax</small></span>
          </div>
          <p style={{ ...body, color: "var(--dtext)" }}>
            Nothing is charged today. We charge your card{notice.last4 ? ` ending ${notice.last4}` : " on file"} on {notice.chargeDate}. Cancel in Settings before then and you pay nothing.
          </p>
          {error && <p role="alert" style={{ color: "var(--dred-text)", fontSize: 14, fontWeight: 600, margin: 0 }}>{error}</p>}
          <button type="button" disabled={pending} style={{ ...btn, opacity: pending ? 0.6 : 1 }} onClick={confirm}>{pending ? "Saving..." : `Confirm ${chosen.label}`}</button>
          <button type="button" disabled={pending} style={quiet} onClick={() => { setError(null); setStep("results"); }}>Back to plans</button>
          <div style={{ display: "flex", gap: 20, flexWrap: "wrap", fontSize: 14 }}>
            <Link href={BILLING} onClick={close} style={{ color: "var(--dpurple-text)", fontWeight: 600 }}>Change my card</Link>
            <Link href="/dashboard/settings/cancel" onClick={close} style={{ color: "var(--dpurple-text)", fontWeight: 600 }}>Cancel my trial</Link>
          </div>
        </div>
      )}
    </div>
    </OnTop>
  );
}

function Result({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div style={{ background: "var(--dsurface2)", border: "1px solid var(--dw08)", borderRadius: 16, padding: "16px 18px" }}>
      <p style={{ color: "var(--dtext)", fontSize: 13.5, fontWeight: 600, margin: 0 }}>{label}</p>
      <p style={{ color: "var(--dtext)", fontSize: 26, fontWeight: 800, letterSpacing: "-0.03em", margin: "4px 0 0", fontVariantNumeric: "tabular-nums" }}>{value}</p>
      <p style={{ ...body, fontSize: 13 }}>{sub}</p>
    </div>
  );
}

/** Same size, colour and wording style for every plan: only the picked one gets the purple ring. */
function PlanCard({ plan, per, staff, current, on, onPick }: { plan: TrialPlan; per: string; staff: number; current: boolean; on: boolean; onPick: () => void }) {
  const p = POINTS[plan.key];
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onPick} style={{ textAlign: "left", background: "var(--dsurface2)", border: `2px solid ${on ? PURPLE : "var(--dw1)"}`, borderRadius: 18, padding: "18px 18px 20px", cursor: "pointer", display: "flex", flexDirection: "column", gap: 12, fontFamily: "inherit" }}>
      <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, width: "100%" }}>
        <span style={{ color: "var(--dtext)", fontSize: 17, fontWeight: 800 }}>{plan.label}{current && <small style={{ color: "var(--dw6, var(--dw7))", fontSize: 12.5, fontWeight: 600, marginLeft: 8 }}>your plan now</small>}</span>
        <span aria-hidden style={{ width: 24, height: 24, borderRadius: 12, flexShrink: 0, background: on ? PURPLE : "transparent", border: on ? "none" : "2px solid var(--dw2, var(--dw1))", boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center" }}>{on && <Check size={14} color="#fff" strokeWidth={3} />}</span>
      </span>
      <span style={{ color: "var(--dtext)", fontSize: 26, fontWeight: 800, letterSpacing: "-0.03em" }}>{money(plan.price)} <small style={{ fontSize: 13, fontWeight: 600, letterSpacing: 0 }}>{per}</small></span>
      <span style={{ display: "flex", flexDirection: "column", gap: 7 }}>
        {p.keeps.map((t) => <Line key={t} ok text={t} />)}
        <Line ok={plan.fits} text={plan.staffLimit === null ? "Unlimited team members" : plan.fits ? `Up to ${plan.staffLimit} team members` : `Covers ${plan.staffLimit} team members, you have ${staff}`} />
        {p.stops && <Line ok={false} text={p.stops} />}
      </span>
    </button>
  );
}

function Line({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span style={{ display: "flex", gap: 9, alignItems: "flex-start", color: "var(--dtext)", fontSize: 14, lineHeight: 1.4 }}>
      {ok ? <Check size={16} color="var(--dgreen-text)" strokeWidth={2.6} style={{ flexShrink: 0, marginTop: 2 }} /> : <X size={16} color="var(--dw5)" strokeWidth={2.6} style={{ flexShrink: 0, marginTop: 2 }} />}
      {text}
    </span>
  );
}
