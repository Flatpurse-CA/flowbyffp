"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { PLATFORMS } from "@/lib/migrate/platforms";
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Droplets,
  Hand,
  HeartPulse,
  LogOut,
  MoreHorizontal,
  PhoneMissed,
  RefreshCw,
  Scissors,
  Sparkles,
  UserX,
  X,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { logout } from "@/app/dashboard/actions";
import { startCardCheckout } from "@/app/signup/card/actions";
import { completeOnboarding, saveAlertsChoice, saveDefaults, saveReaderChoice, type OnboardingAnswers } from "./actions";
import { ONBOARDING_ROWS, SmartDefaultRow } from "@/components/SmartDefaultRow";
import { DEFAULT_GROUPS, SMART_DEFAULTS, type DefaultKey } from "@/lib/smartDefaults";

// ─── Tokens (shared auth/onboarding theme, works in light and dark) ──────────

const easing = "cubic-bezier(0.16,1,0.3,1)";
const ACCENT = "rgb(107,99,232)";
const GREEN = "rgb(22,163,74)";
const C = {
  text: "var(--auth-text)",
  sub: "var(--auth-text-sub)",
  card: "var(--auth-input-bg)",
  border: "var(--auth-input-border)",
};

const h1: React.CSSProperties = { color: C.text, fontSize: 30, fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.1, margin: 0 };
const lead: React.CSSProperties = { color: C.sub, fontSize: 15, lineHeight: 1.5, margin: "8px 0 0" };
const eyebrow: React.CSSProperties = { color: ACCENT, fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", margin: "0 0 10px" };
const label: React.CSSProperties = { color: C.sub, fontSize: 13, fontWeight: 600, margin: "0 0 8px" };
const input: React.CSSProperties = {
  width: "100%", boxSizing: "border-box", height: 52, padding: "0 16px", borderRadius: 12,
  background: C.card, border: `1px solid ${C.border}`, color: C.text, fontSize: 16, outline: "none", fontFamily: "inherit",
};

function cardStyle(selected = false): React.CSSProperties {
  return {
    display: "flex", alignItems: "center", gap: 12, width: "100%", boxSizing: "border-box", minHeight: 56,
    padding: "12px 16px", borderRadius: 14, background: C.card, cursor: "pointer", textAlign: "left",
    border: selected ? `2px solid ${ACCENT}` : `1px solid ${C.border}`, color: C.text, fontSize: 16, fontWeight: 500, fontFamily: "inherit",
  };
}

function PrimaryButton({ children, onClick, disabled, type = "button" }: { children: React.ReactNode; onClick?: () => void; disabled?: boolean; type?: "button" | "submit" }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      style={{
        width: "100%", height: 56, borderRadius: 14, border: "none", background: ACCENT, color: "#fff",
        fontSize: 16, fontWeight: 700, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1, fontFamily: "inherit",
      }}
    >
      {children}
    </button>
  );
}

function IconTile({ Icon }: { Icon: React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }> }) {
  return (
    <span style={{ width: 36, height: 36, borderRadius: 10, background: ACCENT, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <Icon size={18} color="#fff" strokeWidth={2} />
    </span>
  );
}

// ─── Data ─────────────────────────────────────────────────────────────────────

type BizId = "barber" | "hair" | "spa" | "massage" | "nails" | "other";

const BUSINESSES: { id: BizId; label: string; dbType: string; made: string; Icon: typeof Scissors }[] = [
  { id: "barber", label: "Barbershop", dbType: "Barbershop", made: "Made for barbershops", Icon: Scissors },
  { id: "hair", label: "Hair salon", dbType: "Hair Salon", made: "Made for hair salons", Icon: Sparkles },
  { id: "spa", label: "Spa", dbType: "Spa/Wellness", made: "Made for spas", Icon: Droplets },
  { id: "massage", label: "Massage or wellness clinic", dbType: "Spa/Wellness", made: "Made for wellness clinics", Icon: HeartPulse },
  { id: "nails", label: "Nails, lashes or brows", dbType: "Beauty Studio", made: "Made for nail, lash and brow studios", Icon: Hand },
  { id: "other", label: "Something else", dbType: "Multi-service", made: "Made for your shop", Icon: MoreHorizontal },
];

function bizFromDb(t: string | null): BizId | null {
  if (!t) return null;
  if (t === "Barbershop") return "barber";
  if (t === "Hair Salon") return "hair";
  if (t === "Spa/Wellness") return "spa";
  if (["Nail Studio", "Lash Studio", "Brow Bar", "Beauty Studio"].includes(t)) return "nails";
  return "other";
}

const MENUS: Record<BizId, { name: string; mins: number }[]> = {
  barber: [
    { name: "Haircut", mins: 30 }, { name: "Skin fade", mins: 45 }, { name: "Beard trim and line-up", mins: 20 },
    { name: "Cut and beard", mins: 60 }, { name: "Kids cut (under 12)", mins: 30 },
  ],
  hair: [
    { name: "Cut and style", mins: 60 }, { name: "Men's cut", mins: 30 }, { name: "Blowout", mins: 45 },
    { name: "Root colour", mins: 90 }, { name: "Highlights", mins: 120 },
  ],
  spa: [
    { name: "Signature facial", mins: 60 }, { name: "Full body massage", mins: 60 }, { name: "Body scrub", mins: 45 },
    { name: "Manicure and pedicure", mins: 75 },
  ],
  massage: [
    { name: "Relaxation massage", mins: 60 }, { name: "Deep tissue massage", mins: 60 }, { name: "Hot stone massage", mins: 90 },
    { name: "Express massage", mins: 30 },
  ],
  nails: [
    { name: "Gel manicure", mins: 45 }, { name: "Pedicure", mins: 60 }, { name: "Classic lash set", mins: 90 },
    { name: "Lash fill", mins: 60 }, { name: "Brow shape and tint", mins: 30 },
  ],
  other: [{ name: "Consultation", mins: 30 }, { name: "Standard appointment", mins: 60 }, { name: "Follow-up", mins: 30 }],
};

const NO_SHOWS: { id: OnboardingAnswers["noShows"]; label: string; perWeek: number }[] = [
  { id: "none", label: "None, lucky week", perWeek: 0 },
  { id: "1-2", label: "1–2", perWeek: 2 },
  { id: "3-5", label: "3–5", perWeek: 4 },
  { id: "6+", label: "6 or more", perWeek: 7 },
];

const TEAM: { id: OnboardingAnswers["teamSize"]; label: string }[] = [
  { id: "1", label: "Just me" }, { id: "2-3", label: "2–3" }, { id: "4-6", label: "4–6" }, { id: "7+", label: "7 or more" },
];

const PRICES: { id: OnboardingAnswers["priceBand"]; label: string; avg: number }[] = [
  { id: "under30", label: "Under $30", avg: 25 }, { id: "30-60", label: "$30–$60", avg: 45 },
  { id: "60-100", label: "$60–$100", avg: 80 }, { id: "100+", label: "$100+", avg: 120 },
];

// Display order Mon..Sun, values match business_hours.weekday (0 = Sunday).
const DAYS = [
  { label: "Mon", v: 1 }, { label: "Tue", v: 2 }, { label: "Wed", v: 3 }, { label: "Thu", v: 4 },
  { label: "Fri", v: 5 }, { label: "Sat", v: 6 }, { label: "Sun", v: 0 },
];

const TIMES = Array.from({ length: 35 }, (_, i) => {
  const mins = 6 * 60 + i * 30; // 6:00 AM .. 11:00 PM
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
});

function fmtTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function minsBetween(a: string, b: string) {
  const [ah, am] = a.split(":").map(Number);
  const [bh, bm] = b.split(":").map(Number);
  return bh * 60 + bm - (ah * 60 + am);
}

function daysSummary(days: number[]) {
  const order = DAYS.filter((d) => days.includes(d.v)).map((d) => d.label);
  if (order.length === 0) return "Closed";
  if (order.length === 7) return "Open daily";
  // A run like Mon..Sat reads as a range.
  const idx = DAYS.map((d) => d.label);
  const positions = order.map((l) => idx.indexOf(l));
  const contiguous = positions.every((p, i) => i === 0 || p === positions[i - 1] + 1);
  return contiguous && order.length > 2 ? `Open ${order[0]}–${order[order.length - 1]}` : `Open ${order.join(", ")}`;
}

const LEAKS: { id: OnboardingAnswers["leak"]; title: string; sub: string; Icon: typeof UserX }[] = [
  { id: "noshows", title: "No-shows and late cancels", sub: "Chairs sit empty after someone ghosts", Icon: UserX },
  { id: "lastminute", title: "Empty last-minute slots", sub: "Openings nobody hears about in time", Icon: Clock },
  { id: "rebook", title: "Clients who don't rebook", sub: "Regulars drift off after a few visits", Icon: RefreshCw },
  { id: "missed", title: "Missed calls and DMs", sub: "Bookings lost while you're with a client", Icon: PhoneMissed },
];

const FIXES: Record<OnboardingAnswers["leak"], { heading: string; when: string; msg: (link: string) => string; bullet: string }> = {
  noshows: {
    heading: "When someone no-shows, Flow texts them for you.",
    when: "An hour after the miss, this goes out on its own:",
    msg: (l) => `Hey Marcus, we missed you at 2:00 today. Want another spot this week? Tap to rebook: ${l}`,
    bullet: "Their open slot goes to clients who wanted sooner",
  },
  lastminute: {
    heading: "When a slot opens, Flow offers it for you.",
    when: "The moment a slot opens, this goes out on its own:",
    msg: (l) => `Hey Jordan, a 2:30 just opened up today. Want it? Tap to book: ${l}`,
    bullet: "The first client to tap gets the slot",
  },
  rebook: {
    heading: "When a regular is due, Flow nudges them for you.",
    when: "When it's been a while, this goes out on its own:",
    msg: (l) => `Hey Marcus, it's been 5 weeks since your last visit. Ready for the next one? Tap to book: ${l}`,
    bullet: "Timed to how often each client usually comes in",
  },
  missed: {
    heading: "When you can't pick up, Flow answers for you.",
    when: "When a DM goes unanswered, this goes out on its own:",
    msg: (l) => `Hi! Sorry we missed you, we're with a client right now. You can book your spot here anytime: ${l}`,
    bullet: "The AI Front Desk answers DMs and books for you, day and night",
  },
};

const TONES: { id: OnboardingAnswers["tone"]; label: string; text: string }[] = [
  { id: "friendly", label: "Friendly", text: "Hey Marcus! We missed you today. Want to grab another spot this week? Tap to rebook." },
  { id: "pro", label: "Professional", text: "Hi Marcus, you missed your 2:00 PM appointment today. You can rebook here at any time." },
  { id: "chill", label: "Laid-back", text: "Yo Marcus, no stress about today. The chair is open this week if you want it. Tap to book." },
];

const GOALS: { id: OnboardingAnswers["goal"]; label: string; note: string; plan: string }[] = [
  { id: "fill", label: "Fill every chair", note: "Fewer gaps in the book", plan: "Full Chair Plan" },
  { id: "time", label: "Get my evenings back", note: "Less admin after close", plan: "Evenings Back Plan" },
  { id: "regs", label: "Grow my regulars", note: "More clients rebooking", plan: "Loyal Regulars Plan" },
];

const BUILD_STEPS = [
  { label: "Matching AutoPilot to your answers", at: 30 },
  { label: "Timing your reminders and win-backs", at: 65 },
  { label: "Setting up your booking page", at: 95 },
];

// Screen ids, in order. Steps 1..10 carry the "N of 10" counter.
const QUESTION_STEPS = 10;
type Screen =
  | "first" | "business" | "name" | "services" | "team" | "hours" | "switch" | "leak" | "fix" | "tone" | "goal" | "welcome"
  | "building" | "result" | "defaults" | "reader" | "booking" | "firstwin" | "alerts" | "trial";

const ORDER: Screen[] = ["first", "business", "name", "services", "team", "hours", "switch", "leak", "fix", "tone", "goal", "building", "result", "defaults", "reader", "booking", "firstwin", "alerts", "welcome", "trial"];

// Founder welcome video, shown before the dashboard. Screen is skipped when unset.
const WELCOME_VIDEO = process.env.NEXT_PUBLIC_WELCOME_VIDEO_URL ?? "";

export type TrialInfo = { price: number; founder: boolean; days: number } | null;

// ─── Flow ─────────────────────────────────────────────────────────────────────

export function OnboardingFlow({
  displayName,
  shopName: initialShopName = "",
  businessType = null,
  siteUrl = "https://flow.flatpurse.com",
  trial = null,
  preview = false,
}: {
  displayName: string;
  shopName?: string;
  businessType?: string | null;
  siteUrl?: string;
  /** Present when the owner still has to add a card to start the trial. */
  trial?: TrialInfo;
  preview?: boolean;
}) {
  const router = useRouter();
  const [i, setI] = useState(0);
  const screen = ORDER[i];

  const [noShows, setNoShows] = useState<OnboardingAnswers["noShows"]>("3-5");
  const [biz, setBiz] = useState<BizId | null>(bizFromDb(businessType));
  const [shopName, setShopName] = useState(initialShopName);
  const [firstName, setFirstName] = useState(displayName);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [teamSize, setTeamSize] = useState<OnboardingAnswers["teamSize"] | null>(null);
  const [priceBand, setPriceBand] = useState<OnboardingAnswers["priceBand"] | null>(null);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [opens, setOpens] = useState("09:00");
  const [closes, setCloses] = useState("19:00");
  const [leak, setLeak] = useState<OnboardingAnswers["leak"]>("noshows");
  const [tone, setTone] = useState<OnboardingAnswers["tone"]>("friendly");
  const [goal, setGoal] = useState<OnboardingAnswers["goal"]>("fill");
  const [planName, setPlanName] = useState("");
  const [goalAmount, setGoalAmount] = useState("");
  const [switchFrom, setSwitchFrom] = useState<string | null>(null);
  const planEdited = useRef(false);
  const [choices, setChoices] = useState<Partial<Record<DefaultKey, boolean>>>({});
  const [hasReader, setHasReader] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [stepBusy, setStepBusy] = useState(false);

  const [handle, setHandle] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const owner = firstName.trim() || "Your";
  const possessive = owner === "Your" ? "Your" : `${owner}'s`;
  useEffect(() => {
    if (!planEdited.current) setPlanName(`${possessive} ${GOALS.find((g) => g.id === goal)!.plan}`);
  }, [goal, possessive]);

  const menu = MENUS[biz ?? "other"];
  const services = menu.filter((s) => !off[s.name]);
  const avgPrice = PRICES.find((p) => p.id === priceBand)?.avg ?? 45;
  const perWeek = NO_SHOWS.find((n) => n.id === noShows)!.perWeek;
  const monthly = perWeek * avgPrice * 4;
  const weeklyHours = Math.max(0, minsBetween(opens, closes)) * days.length / 60;
  const link = `${siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")}/book/${handle ?? "your-shop"}`;

  const next = () => setI((v) => Math.min(v + 1, ORDER.length - 1));

  // Each step is a browser history entry, so the phone's own back gesture or
  // button goes to the previous step instead of leaving onboarding.
  const iRef = useRef(i);
  iRef.current = i;
  useEffect(() => {
    if (window.history.state?.ob !== i) {
      if (typeof window.history.state?.ob === "number") window.history.pushState({ ...window.history.state, ob: i }, "");
      else window.history.replaceState({ ...window.history.state, ob: i }, "");
    }
  }, [i]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const target = typeof e.state?.ob === "number" ? (e.state.ob as number) : 0;
      const cur = iRef.current;
      // No going back into the build animation, or from it into the questions.
      const locked = ORDER[target] === "building" || (target < cur && (ORDER[cur] === "building" || ORDER[cur] === "result"));
      if (locked) { window.history.pushState({ ...window.history.state, ob: cur }, ""); return; }
      setI(target);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const back = () => {
    if (typeof window.history.state?.ob === "number" && window.history.state.ob > 0) window.history.back();
    else setI((v) => Math.max(v - 1, 0));
  };

  const answers = (): OnboardingAnswers => ({
    noShows, businessType: BUSINESSES.find((b) => b.id === (biz ?? "other"))!.dbType, shopName, firstName,
    services, teamSize: teamSize ?? "1", priceBand: priceBand ?? "30-60", avgPrice, days, opens, closes, leak, tone, goal, planName,
    goalAmount: Number(goalAmount) || 0, switchFrom: switchFrom ?? "fresh",
  });

  async function save() {
    setSaving(true);
    setSaveError(null);
    if (preview) {
      setHandle("your-shop");
      setSaving(false);
      return;
    }
    const res = await completeOnboarding(answers());
    setSaving(false);
    if (res.error) setSaveError(res.error);
    else setHandle(res.handle ?? null);
  }

  // "fresh" = new to booking software, "later" = will bring clients over later.
  const switching = Boolean(switchFrom && switchFrom !== "fresh" && switchFrom !== "later");

  function finish() {
    router.push(hasReader && !preview ? "/onboarding/reader" : switching ? `/dashboard/migrate?from=${switchFrom}` : "/dashboard");
  }

  const stepNo = i >= 1 && i <= QUESTION_STEPS ? i : null;
  const canGoBack = i > 0 && screen !== "building" && screen !== "result";

  return (
    <div style={{ minHeight: "100dvh", background: "var(--auth-bg)", display: "flex", flexDirection: "column" }}>
      {/* Top bar */}
      <div
        style={{
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
          padding: "calc(max(env(safe-area-inset-top, 0px), 20px) + 8px) 20px 8px",
        }}
      >
        {canGoBack ? (
          <button onClick={back} aria-label="Back" style={ghostIconBtn}>
            <ArrowLeft size={18} strokeWidth={2} />
          </button>
        ) : (
          <Image src="/favicon1.png" alt="FlatPurse Flow" width={40} height={40} style={{ objectFit: "contain", borderRadius: 12 }} />
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <ThemeToggle />
          {!preview && (
            <form action={logout}>
              <button type="submit" aria-label="Log out" title="Log out" style={ghostIconBtn}>
                <LogOut size={16} strokeWidth={2} />
              </button>
            </form>
          )}
        </div>
      </div>

      {stepNo && (
        <div style={{ padding: "4px 20px 0", maxWidth: 480, width: "100%", margin: "0 auto", boxSizing: "border-box" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ color: C.sub, fontSize: 13, fontWeight: 600 }}>{stepNo} of {QUESTION_STEPS}</span>
          </div>
          <div style={{ height: 4, borderRadius: 2, background: C.border, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${(stepNo / QUESTION_STEPS) * 100}%`, background: ACCENT, transition: `width 0.4s ${easing}` }} />
          </div>
        </div>
      )}

      <div
        key={screen}
        style={{
          flex: 1, display: "flex", flexDirection: "column", width: "100%", maxWidth: 480, margin: "0 auto",
          boxSizing: "border-box", padding: "28px 20px 32px", gap: 20, animation: `fp-fade-up 0.35s ${easing} both`,
        }}
      >
        {screen === "first" && (
          <>
            <div style={{ flex: 1 }} />
            <div>
              <p style={eyebrow}>Quick question</p>
              <h1 style={{ ...h1, fontSize: 36 }}>How many no-shows hit your book last week?</h1>
              <p style={lead}>Tap one. We&apos;ll build your setup around your answers.</p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {NO_SHOWS.map((n) => (
                <button key={n.id} style={{ ...cardStyle(), justifyContent: "space-between" }} onClick={() => { setNoShows(n.id); next(); }}>
                  <span>{n.label}</span>
                  <ChevronRight size={18} color={ACCENT} />
                </button>
              ))}
            </div>
          </>
        )}

        {screen === "business" && (
          <>
            <div>
              <h1 style={h1}>What kind of shop do you run?</h1>
              <p style={lead}>We&apos;ll set up your services and booking page to match.</p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {BUSINESSES.map((b) => (
                <button
                  key={b.id}
                  style={cardStyle(biz === b.id)}
                  onClick={() => { if (biz !== b.id) setOff({}); setBiz(b.id); next(); }}
                >
                  <IconTile Icon={b.Icon} />
                  <span style={{ flex: 1 }}>{b.label}</span>
                  <ChevronRight size={18} color={ACCENT} />
                </button>
              ))}
            </div>
          </>
        )}

        {screen === "name" && (
          <>
            <div>
              <h1 style={h1}>What&apos;s your shop called?</h1>
              <p style={lead}>It goes on your booking page and the texts Flow sends.</p>
            </div>
            <div>
              <p style={label}>Shop name</p>
              <input style={input} value={shopName} onChange={(e) => setShopName(e.target.value)} placeholder="Kings & Co. Barbers" maxLength={80} />
            </div>
            <div>
              <p style={label}>Your first name</p>
              <input style={input} value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Andre" maxLength={60} autoComplete="given-name" />
            </div>
            <div style={{ flex: 1 }} />
            <PrimaryButton disabled={!shopName.trim()} onClick={next}>Continue</PrimaryButton>
          </>
        )}

        {screen === "services" && (
          <>
            <div>
              <p style={eyebrow}>{BUSINESSES.find((b) => b.id === (biz ?? "other"))!.made}</p>
              <h1 style={h1}>We set up your menu. Keep what fits.</h1>
              <p style={lead}>{services.length} {services.length === 1 ? "service" : "services"} on your menu. Tap to remove. Prices come later.</p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {menu.map((s) => {
                const on = !off[s.name];
                return (
                  <button key={s.name} style={{ ...cardStyle(), opacity: on ? 1 : 0.45 }} onClick={() => setOff((o) => ({ ...o, [s.name]: on }))}>
                    <span style={{ flex: 1 }}>{s.name}</span>
                    <span style={{ color: C.sub, fontSize: 14 }}>{s.mins} min</span>
                    <span
                      style={{
                        width: 24, height: 24, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center",
                        background: on ? ACCENT : "transparent", border: on ? "none" : `2px solid ${C.border}`, boxSizing: "border-box",
                      }}
                    >
                      {on ? <Check size={14} color="#fff" strokeWidth={3} /> : <X size={12} color="var(--auth-text-sub)" strokeWidth={3} />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div style={{ flex: 1 }} />
            <PrimaryButton disabled={services.length === 0} onClick={next}>Looks good</PrimaryButton>
          </>
        )}

        {screen === "team" && (
          <>
            <div>
              <h1 style={h1}>Tell us about your chairs.</h1>
              <p style={lead}>Two taps. This is how we size your plan.</p>
            </div>
            <ChoiceGrid title="How many people take bookings?" options={TEAM} value={teamSize} onPick={setTeamSize} />
            <ChoiceGrid title="Typical service price" options={PRICES} value={priceBand} onPick={setPriceBand} />
            <div style={{ flex: 1 }} />
            <PrimaryButton disabled={!teamSize || !priceBand} onClick={next}>Continue</PrimaryButton>
          </>
        )}

        {screen === "hours" && (
          <>
            <div>
              <h1 style={h1}>When are you open?</h1>
              <p style={lead}>Clients can only book inside these hours. Change it anytime.</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6 }}>
              {DAYS.map((d) => {
                const on = days.includes(d.v);
                return (
                  <button
                    key={d.v}
                    onClick={() => setDays((cur) => (on ? cur.filter((x) => x !== d.v) : [...cur, d.v]))}
                    style={{
                      height: 48, borderRadius: 12, fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
                      background: on ? ACCENT : C.card, color: on ? "#fff" : C.sub, border: on ? "none" : `1px solid ${C.border}`,
                    }}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <TimeSelect title="Opens" value={opens} onChange={setOpens} />
              <TimeSelect title="Closes" value={closes} onChange={setCloses} />
            </div>
            {minsBetween(opens, closes) > 0 ? (
              <div style={{ ...cardStyle(), cursor: "default", fontSize: 14 }}>
                <IconTile Icon={Clock} />
                <span>Your booking page now shows {Number.isInteger(weeklyHours) ? weeklyHours : weeklyHours.toFixed(1)} hours a week</span>
              </div>
            ) : (
              <p style={{ color: "rgb(220,38,38)", fontSize: 14, margin: 0 }}>Closing time has to be after opening time.</p>
            )}
            <div style={{ flex: 1 }} />
            <PrimaryButton disabled={days.length === 0 || minsBetween(opens, closes) <= 0} onClick={next}>Continue</PrimaryButton>
          </>
        )}

        {screen === "leak" && (
          <>
            <div>
              <h1 style={h1}>What&apos;s costing you the most right now?</h1>
              <p style={lead}>Pick the one that stings. Flow starts there.</p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {LEAKS.map((l) => (
                <button key={l.id} style={cardStyle(leak === l.id)} onClick={() => { setLeak(l.id); next(); }}>
                  <IconTile Icon={l.Icon} />
                  <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                    <span style={{ fontWeight: 600 }}>{l.title}</span>
                    <span style={{ color: C.sub, fontSize: 13, fontWeight: 400 }}>{l.sub}</span>
                  </span>
                  <ChevronRight size={18} color={ACCENT} />
                </button>
              ))}
            </div>
          </>
        )}

        {screen === "fix" && (
          <>
            <div>
              <p style={eyebrow}>Here&apos;s the fix</p>
              <h1 style={h1}>{FIXES[leak].heading}</h1>
            </div>
            <p style={{ ...lead, margin: 0 }}>{FIXES[leak].when}</p>
            <MessageCard from={`${shopName.trim() || "Your shop"} · text`} text={FIXES[leak].msg(link)} />
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <Bullet>{FIXES[leak].bullet}</Bullet>
              <Bullet>You see every message in your activity feed</Bullet>
            </div>
            <div style={{ flex: 1 }} />
            <PrimaryButton onClick={next}>Nice. Next</PrimaryButton>
          </>
        )}

        {screen === "tone" && (
          <>
            <div>
              <h1 style={h1}>How should Flow talk to your clients?</h1>
              <p style={lead}>Pick a voice. Watch the message change.</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
              {TONES.map((t) => (
                <button key={t.id} onClick={() => setTone(t.id)} style={{ ...cardStyle(tone === t.id), justifyContent: "center", padding: "0 6px", fontSize: 14 }}>
                  {t.label}
                </button>
              ))}
            </div>
            <MessageCard from="Preview · to Marcus" text={TONES.find((t) => t.id === tone)!.text} />
            <p style={{ ...lead, margin: 0, fontSize: 13 }}>You&apos;ll see the exact messages when you open your dashboard.</p>
            <div style={{ flex: 1 }} />
            <PrimaryButton onClick={next}>Use this voice</PrimaryButton>
          </>
        )}

        {screen === "goal" && (
          <>
            <div>
              <h1 style={h1}>Set your goal, then name it.</h1>
              <p style={lead}>It&apos;s your plan. Flow builds around it.</p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {GOALS.map((g) => {
                const on = goal === g.id;
                return (
                  <button key={g.id} style={cardStyle(on)} onClick={() => setGoal(g.id)}>
                    <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontWeight: 600 }}>{g.label}</span>
                      <span style={{ color: C.sub, fontSize: 13, fontWeight: 400 }}>{g.note}</span>
                    </span>
                    <span
                      style={{
                        width: 20, height: 20, borderRadius: 10, boxSizing: "border-box",
                        border: on ? `6px solid ${ACCENT}` : `2px solid ${C.border}`,
                      }}
                    />
                  </button>
                );
              })}
            </div>
            <div>
              <p style={label}>Monthly sales goal</p>
              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: C.sub, fontWeight: 600 }}>C$</span>
                <input
                  style={{ ...input, paddingLeft: 42 }}
                  inputMode="numeric"
                  placeholder={String(Math.round((avgPrice * weeklyHours * 4) / 100) * 50 || 5000)}
                  value={goalAmount}
                  onChange={(e) => setGoalAmount(e.target.value.replace(/[^0-9]/g, "").slice(0, 7))}
                />
              </div>
              <p style={{ ...lead, margin: "6px 0 0", fontSize: 13 }}>Flow tracks it on your dashboard.</p>
            </div>
            <div>
              <p style={label}>Name your plan</p>
              <input
                style={input}
                value={planName}
                maxLength={80}
                onChange={(e) => { planEdited.current = true; setPlanName(e.target.value); }}
              />
            </div>
            <div style={{ flex: 1 }} />
            <PrimaryButton disabled={!planName.trim()} onClick={() => { next(); void save(); }}>Build my plan</PrimaryButton>
          </>
        )}

        {screen === "building" && (
          <Building
            planName={planName}
            saving={saving}
            error={saveError}
            onRetry={save}
            onDone={next}
          />
        )}

        {screen === "result" && (
          <>
            <div>
              <p style={eyebrow}>{planName}</p>
              {monthly > 0 ? (
                <h1 style={h1}>
                  No-shows are costing you about <span style={{ color: ACCENT }}>${monthly.toLocaleString()} a month</span>.
                </h1>
              ) : (
                <h1 style={h1}>A clean week. Flow is set up to keep it that way.</h1>
              )}
            </div>
            {monthly > 0 && (
              <div style={{ borderRadius: 16, border: `1px solid ${C.border}`, background: C.card, padding: 16 }}>
                <p style={{ ...label, margin: "0 0 10px" }}>From your answers</p>
                <Row k="No-shows a week" v={String(perWeek)} />
                <Row k="Average service" v={`$${avgPrice}`} />
                <Row k="Weeks a month" v="× 4" />
                <div style={{ height: 1, background: C.border, margin: "8px 0" }} />
                <Row k="Walking out the door" v={`$${monthly.toLocaleString()}/mo`} strong />
              </div>
            )}
            <div style={{ flex: 1 }} />
            <PrimaryButton onClick={next}>See what Flow will do</PrimaryButton>
          </>
        )}

        {screen === "defaults" && (
          <>
            <div>
              <h1 style={h1}>Here&apos;s what Flow will do for you</h1>
              <p style={lead}>All of this is switched on. Turn off anything you don&apos;t want.</p>
            </div>
            <div style={{ ...ONBOARDING_ROWS, display: "flex", flexDirection: "column", gap: 22 }}>
              {DEFAULT_GROUPS.map((g) => {
                // Commission only matters once there's a team.
                const rows = SMART_DEFAULTS.filter((d) => d.group === g && (d.key !== "commission" || teamSize !== "1"));
                return (
                  <section key={g}>
                    <h2 style={{ color: C.text, fontSize: 17, fontWeight: 800, letterSpacing: "-0.01em", margin: 0 }}>{g}</h2>
                    {rows.map((d, n) => (
                      <SmartDefaultRow key={d.key} title={d.title} line={d.line} on={choices[d.key] ?? true} onChange={(on) => setChoices((c) => ({ ...c, [d.key]: on }))} last={n === rows.length - 1} />
                    ))}
                  </section>
                );
              })}
            </div>
            <p style={{ ...lead, margin: 0, fontSize: 13.5 }}>Change any of these later in Settings. You&apos;ll see the exact messages when you open your dashboard.</p>
            {stepError && <p role="alert" style={{ color: "rgb(220,38,38)", fontSize: 14, margin: 0 }}>{stepError}</p>}
            <PrimaryButton
              disabled={stepBusy}
              onClick={async () => {
                setStepError(null);
                if (!preview) {
                  setStepBusy(true);
                  const r = await saveDefaults(choices).catch(() => ({ error: "Couldn't save that. Check your connection and try again." }));
                  setStepBusy(false);
                  if (r.error) { setStepError(r.error); return; }
                }
                next();
              }}
            >
              {stepBusy ? "Saving..." : "Looks good"}
            </PrimaryButton>
          </>
        )}

        {screen === "reader" && (
          <>
            <div>
              <h1 style={h1}>Do you have a Stripe card reader?</h1>
              <p style={lead}>You don&apos;t need one. Clients can already pay by QR code or text link.</p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                { yes: true, title: "Yes, I have one", sub: "BBPOS WisePOS E or Stripe Reader S700. We'll pair and test it after setup." },
                { yes: false, title: "No, start with QR code and text link", sub: "You can add a reader any time in Settings." },
              ].map((o) => (
                <button
                  key={o.title}
                  disabled={stepBusy}
                  style={{ ...cardStyle(), padding: "16px" }}
                  onClick={async () => {
                    setHasReader(o.yes);
                    if (!preview) { setStepBusy(true); await saveReaderChoice(o.yes).catch(() => {}); setStepBusy(false); }
                    next();
                  }}
                >
                  <CreditCard size={20} color={ACCENT} strokeWidth={2} style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1 }}>
                    <span style={{ display: "block", fontWeight: 650 }}>{o.title}</span>
                    <span style={{ display: "block", color: C.sub, fontSize: 13.5, lineHeight: 1.45, marginTop: 2 }}>{o.sub}</span>
                  </span>
                  <ChevronRight size={18} color={C.sub} style={{ flexShrink: 0 }} />
                </button>
              ))}
            </div>
            <div style={{ flex: 1 }} />
          </>
        )}

        {screen === "booking" && (
          <BookingPreview
            shopName={shopName}
            hours={`${daysSummary(days)} · ${fmtTime(opens)}–${fmtTime(closes)}`}
            services={services}
            link={link}
            url={`${siteUrl.replace(/\/$/, "")}/book/${handle ?? ""}`}
            onNext={next}
          />
        )}

        {screen === "firstwin" && (
          <>
            <div>
              <p style={eyebrow}>Preview · sample clients</p>
              <h1 style={h1}>Here&apos;s a Tuesday with Flow running.</h1>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
              <TimelineItem time="2:00 PM" text={`Marcus doesn't show for his 2:00 ${services[0]?.name.toLowerCase() ?? "appointment"}`} />
              <TimelineItem time="2:01 PM" text="Flow marks the slot open and texts 3 clients who wanted sooner" />
              <TimelineItem time="2:09 PM" text="Jordan taps the link and books 2:30" last />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12, borderRadius: 16, padding: 16, background: GREEN, color: "#fff" }}>
              <Check size={22} strokeWidth={3} />
              <span style={{ flex: 1 }}>
                <span style={{ display: "block", fontWeight: 700 }}>Slot recovered</span>
                <span style={{ fontSize: 13 }}>You didn&apos;t lift a finger</span>
              </span>
              <span style={{ fontSize: 22, fontWeight: 800 }}>+${avgPrice}</span>
            </div>
            <div style={{ flex: 1 }} />
            <PrimaryButton onClick={next}>Continue</PrimaryButton>
          </>
        )}

        {screen === "alerts" && (
          <Alerts
            amount={avgPrice}
            onDone={async (on) => {
              if (on && typeof window !== "undefined" && "Notification" in window) {
                try { await Notification.requestPermission(); } catch { /* user can enable later in settings */ }
              }
              if (!preview) await saveAlertsChoice(on);
              if (WELCOME_VIDEO || preview) next();
              else if (trial) setI(ORDER.indexOf("trial"));
              else finish();
            }}
          />
        )}

        {screen === "switch" && (
          <>
            <div>
              <h1 style={h1}>Where are your clients now?</h1>
              <p style={lead}>We&apos;ll help you bring them over to Flow right after setup.</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              {[...PLATFORMS.filter((p) => p.id !== "other").map((p) => ({ id: p.id as string, label: p.name })),
                { id: "other", label: "Another app or a spreadsheet" },
                { id: "fresh", label: "I'm starting fresh" }].map((o) => (
                <button key={o.id} onClick={() => setSwitchFrom(o.id)} style={{ ...cardStyle(switchFrom === o.id), justifyContent: "center", textAlign: "center" }}>
                  {o.label}
                </button>
              ))}
            </div>
            <div style={{ flex: 1 }} />
            <PrimaryButton disabled={!switchFrom || switchFrom === "later"} onClick={next}>Continue</PrimaryButton>
            <button
              type="button"
              onClick={() => { setSwitchFrom("later"); next(); }}
              style={{ background: "none", border: "none", color: C.sub, fontSize: 14, fontWeight: 600, padding: "4px 0", cursor: "pointer", alignSelf: "center" }}
            >
              I&apos;ll do this later
            </button>
          </>
        )}

        {screen === "welcome" && (
          <>
            <div>
              <p style={eyebrow}>A word from our founder</p>
              <h1 style={h1}>Welcome to Flow.</h1>
            </div>
            {WELCOME_VIDEO ? (
              <video
                src={WELCOME_VIDEO}
                controls
                autoPlay
                playsInline
                style={{ width: "100%", maxHeight: "55dvh", borderRadius: 16, background: "#000", objectFit: "contain" }}
              />
            ) : (
              <div style={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 16, border: `1px dashed ${C.border}`, background: C.card, display: "flex", alignItems: "center", justifyContent: "center", color: C.sub, fontSize: 14 }}>
                Welcome video goes here
              </div>
            )}
            <div style={{ flex: 1 }} />
            <PrimaryButton onClick={() => (trial ? next() : finish())}>
              {trial ? "Continue" : hasReader ? "Set up my card reader" : switching ? "Bring my clients over" : "Go to my dashboard"}
            </PrimaryButton>
          </>
        )}

        {screen === "trial" && trial && (
          <>
            <div>
              <p style={eyebrow}>{trial.days}-day free trial</p>
              <h1 style={h1}>Try everything free. We&apos;ll remind you before you pay.</h1>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <TimelineItem time="Today" text="Every Pro+ feature, for the whole trial." />
              <TimelineItem time="Before it ends" text="We remind you by email." />
              <TimelineItem time={`Day ${trial.days}`} text="Trial ends and your plan begins." last />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderRadius: 16, border: `1px solid ${C.border}`, background: C.card, padding: 16 }}>
              <span style={{ color: C.sub, fontSize: 14 }}>After your trial{trial.founder ? " · Founders price" : ""}</span>
              <span style={{ color: C.text, fontSize: 20, fontWeight: 800 }}>C${trial.price}/mo</span>
            </div>
            <div style={{ flex: 1 }} />
            {preview ? (
              <PrimaryButton onClick={finish}>Start my free trial</PrimaryButton>
            ) : (
              <form action={startCardCheckout}>
                <PrimaryButton type="submit">Start my free trial</PrimaryButton>
              </form>
            )}
            <p style={{ ...lead, margin: 0, fontSize: 13, textAlign: "center" }}>Card needed to start. Nothing charged today. Cancel anytime.</p>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Pieces ───────────────────────────────────────────────────────────────────

const ghostIconBtn: React.CSSProperties = {
  width: 40, height: 40, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center",
  background: "transparent", border: `1px solid ${C.border}`, color: C.text, cursor: "pointer",
};

function ChoiceGrid<T extends string>({ title, options, value, onPick }: { title: string; options: { id: T; label: string }[]; value: T | null; onPick: (v: T) => void }) {
  return (
    <div>
      <p style={label}>{title}</p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        {options.map((o) => (
          <button key={o.id} onClick={() => onPick(o.id)} style={{ ...cardStyle(value === o.id), justifyContent: "center" }}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function TimeSelect({ title, value, onChange }: { title: string; value: string; onChange: (v: string) => void }) {
  return (
    <label style={{ display: "block" }}>
      <p style={label}>{title}</p>
      <select value={value} onChange={(e) => onChange(e.target.value)} style={{ ...input, appearance: "auto" }}>
        {TIMES.map((t) => <option key={t} value={t}>{fmtTime(t)}</option>)}
      </select>
    </label>
  );
}

function MessageCard({ from, text }: { from: string; text: string }) {
  return (
    <div style={{ borderRadius: 16, border: `1px solid ${C.border}`, background: C.card, padding: 16 }}>
      <p style={{ color: C.sub, fontSize: 12, fontWeight: 600, margin: "0 0 10px" }}>{from}</p>
      <p style={{ margin: 0, padding: "12px 14px", borderRadius: "16px 16px 16px 4px", background: ACCENT, color: "#fff", fontSize: 15, lineHeight: 1.45, wordBreak: "break-word" }}>
        {text}
      </p>
    </div>
  );
}

function Bullet({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 10, color: C.text, fontSize: 15, lineHeight: 1.4 }}>
      <span style={{ width: 22, height: 22, borderRadius: 11, background: GREEN, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Check size={13} color="#fff" strokeWidth={3} />
      </span>
      {children}
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", fontSize: strong ? 16 : 14, fontWeight: strong ? 800 : 500 }}>
      <span style={{ color: strong ? C.text : C.sub }}>{k}</span>
      <span style={{ color: strong ? ACCENT : C.text }}>{v}</span>
    </div>
  );
}

function TimelineItem({ time, text, last }: { time: string; text: string; last?: boolean }) {
  return (
    <div style={{ display: "flex", gap: 14 }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        <span style={{ width: 12, height: 12, borderRadius: 6, background: ACCENT, marginTop: 4 }} />
        {!last && <span style={{ flex: 1, width: 2, background: C.border, margin: "4px 0" }} />}
      </div>
      <div style={{ paddingBottom: last ? 0 : 18 }}>
        <p style={{ color: C.sub, fontSize: 12, fontWeight: 700, margin: "0 0 2px" }}>{time}</p>
        <p style={{ color: C.text, fontSize: 15, lineHeight: 1.4, margin: 0 }}>{text}</p>
      </div>
    </div>
  );
}

function Building({ planName, saving, error, onRetry, onDone }: { planName: string; saving: boolean; error: string | null; onRetry: () => void; onDone: () => void }) {
  const [pct, setPct] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setPct((p) => (p >= 100 ? 100 : p + 2)), 60);
    return () => clearInterval(t);
  }, []);
  const done = pct >= 100 && !saving && !error;
  const r = 54;
  const circ = 2 * Math.PI * r;

  return (
    <>
      <div style={{ flex: 1 }} />
      <div style={{ display: "flex", justifyContent: "center" }}>
        <div style={{ position: "relative", width: 128, height: 128 }}>
          <svg width="128" height="128" viewBox="0 0 128 128" style={{ transform: "rotate(-90deg)" }}>
            <circle cx="64" cy="64" r={r} fill="none" stroke="var(--auth-input-border)" strokeWidth="8" />
            <circle cx="64" cy="64" r={r} fill="none" stroke={ACCENT} strokeWidth="8" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - pct / 100)} />
          </svg>
          <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: C.text, fontSize: 24, fontWeight: 800 }}>
            {pct}%
          </span>
        </div>
      </div>
      <h1 style={{ ...h1, textAlign: "center", fontSize: 26 }}>Building {planName}…</h1>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {BUILD_STEPS.map((s) => {
          const ok = pct >= s.at;
          return (
            <div key={s.label} style={{ display: "flex", alignItems: "center", gap: 12, color: ok ? C.text : C.sub, fontSize: 15 }}>
              <span
                style={{
                  width: 22, height: 22, borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box",
                  background: ok ? GREEN : "transparent", border: ok ? "none" : `2px solid ${C.border}`,
                }}
              >
                {ok && <Check size={13} color="#fff" strokeWidth={3} />}
              </span>
              {s.label}
            </div>
          );
        })}
      </div>
      <div style={{ flex: 1 }} />
      {error ? (
        <>
          <p style={{ color: "rgb(220,38,38)", fontSize: 14, margin: 0, textAlign: "center" }}>{error}</p>
          <PrimaryButton onClick={onRetry} disabled={saving}>{saving ? "Trying again…" : "Try again"}</PrimaryButton>
        </>
      ) : (
        <PrimaryButton disabled={!done} onClick={onDone}>{done ? "See my plan" : "Building…"}</PrimaryButton>
      )}
    </>
  );
}

function BookingPreview({ shopName, hours, services, link, url, onNext }: {
  shopName: string; hours: string; services: { name: string; mins: number }[]; link: string; url: string; onNext: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const initial = (shopName.trim()[0] ?? "F").toUpperCase();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch { /* clipboard blocked; the link is still visible */ }
  };

  return (
    <>
      <div>
        <p style={eyebrow}>Already built for you</p>
        <h1 style={h1}>Your booking page is ready.</h1>
      </div>
      <div style={{ borderRadius: 18, border: `1px solid ${C.border}`, background: C.card, padding: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
          <span style={{ width: 44, height: 44, borderRadius: 12, background: ACCENT, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, fontWeight: 800 }}>
            {initial}
          </span>
          <span>
            <span style={{ display: "block", color: C.text, fontWeight: 700, fontSize: 16 }}>{shopName}</span>
            <span style={{ color: C.sub, fontSize: 13 }}>{hours}</span>
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {services.slice(0, 4).map((s) => (
            <div key={s.name} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 12, border: `1px solid ${C.border}` }}>
              <span style={{ flex: 1 }}>
                <span style={{ display: "block", color: C.text, fontSize: 15, fontWeight: 600 }}>{s.name}</span>
                <span style={{ color: C.sub, fontSize: 13 }}>{s.mins} min</span>
              </span>
              <span style={{ padding: "6px 14px", borderRadius: 999, background: ACCENT, color: "#fff", fontSize: 13, fontWeight: 700 }}>Book</span>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, borderRadius: 14, border: `1px solid ${C.border}`, padding: "8px 8px 8px 14px" }}>
        <span style={{ flex: 1, color: C.text, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{link}</span>
        <button
          onClick={copy}
          style={{ display: "flex", alignItems: "center", gap: 6, height: 36, padding: "0 12px", borderRadius: 10, border: "none", background: copied ? GREEN : ACCENT, color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
        >
          {copied ? <Check size={14} strokeWidth={3} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div style={{ flex: 1 }} />
      <PrimaryButton onClick={onNext}>See Flow in action</PrimaryButton>
    </>
  );
}

function Alerts({ amount, onDone }: { amount: number; onDone: (on: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const run = async (on: boolean) => {
    setBusy(true);
    await onDone(on);
  };
  const example = useMemo(() => `AutoPilot filled your 2:30 with Jordan. +$${amount} saved.`, [amount]);

  return (
    <>
      <div style={{ flex: 1 }} />
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, borderRadius: 18, border: `1px solid ${C.border}`, background: C.card, padding: 14 }}>
        <span style={{ width: 36, height: 36, borderRadius: 10, background: ACCENT, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Bell size={18} color="#fff" />
        </span>
        <span style={{ flex: 1 }}>
          <span style={{ display: "flex", justifyContent: "space-between", color: C.text, fontSize: 14, fontWeight: 700 }}>
            Flow <span style={{ color: C.sub, fontWeight: 500, fontSize: 12 }}>now</span>
          </span>
          <span style={{ display: "block", color: C.text, fontSize: 14, lineHeight: 1.4, marginTop: 2 }}>{example}</span>
        </span>
      </div>
      <div>
        <h1 style={h1}>Want a ping when Flow saves you money?</h1>
        <p style={lead}>Only for filled slots, new bookings and anything that needs you. Never promos.</p>
      </div>
      <div style={{ flex: 1 }} />
      <PrimaryButton disabled={busy} onClick={() => run(true)}>Turn on alerts</PrimaryButton>
      <button
        disabled={busy}
        onClick={() => run(false)}
        style={{ height: 52, borderRadius: 14, border: `1px solid ${C.border}`, background: "transparent", color: C.text, fontSize: 16, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", marginTop: -8 }}
      >
        Not now
      </button>
    </>
  );
}
