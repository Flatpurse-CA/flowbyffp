export type PlanKey = "starter" | "pro" | "pro_plus" | "enterprise";
export type BillingInterval = "monthly" | "annual";

export type Plan = {
  key: PlanKey;
  label: string;
  tagline: string;
  perfectFor: string;
  description: string;
  badge?: string;
  /** null = no self-serve price (Enterprise is sales-negotiated, per-location) */
  monthlyPrice: number | null;
  annualPrice: number | null;
  priceLabel: string;
  features: string[];
  /** null = unlimited */
  teamMemberLimit: number | null;
  bookingLimitPerMonth: number | null;
  /** Effective $/mo when billed annually (annualPrice / 12), for display next to the yearly total. */
  annualMonthlyEquivalent: number | null;
  annualSavingsLabel: string | null;
  cardFee: string;
  interacFee: string;
  smsIncluded: string;
  smsOverageRate: string;
  support: string;
  payoutSpeed: string;
  color: string;
  bg: string;
  border: string;
};

/** No tier charges a new-client or marketplace commission — a deliberate difference from competitors like Fresha. */
/**
 * Card rates are Stripe's standard Canadian pricing, paid by the shop's own
 * Stripe account and the same on every plan. Flow takes no cut of card
 * payments: in person it's 2.7% + 5¢ plus 15¢ per Tap to Pay authorization;
 * Interac is 15¢ plus the same 15¢.
 */
export const CARD_FEE = "2.7% + 20¢ tapped in person · 2.9% + 30¢ online (Stripe's standard rates, paid to Stripe)";
export const INTERAC_FEE = "30¢ flat per tap";

export const NO_MARKETPLACE_FEE_NOTE = "No new-client or marketplace commission on any plan.";

export const PLANS: Plan[] = [
  {
    key: "starter",
    label: "Starter",
    tagline: "Get Started",
    perfectFor: "Solo businesses getting started.",
    description: "Everything you need to start accepting bookings.",
    monthlyPrice: 39,
    annualPrice: 384,
    priceLabel: "C$39/month or C$32/month billed annually",
    features: [
      "Bookings, calendar & online booking page",
      "Card payments online (Tap to Pay coming soon)",
      "Client CRM & appointment history",
      "Appointment reminders & reviews",
      "Up to 2 Team Members",
    ],
    teamMemberLimit: 2,
    bookingLimitPerMonth: null,
    annualMonthlyEquivalent: 32,
    annualSavingsLabel: "Save $84/yr",
    cardFee: CARD_FEE,
    interacFee: INTERAC_FEE,
    smsIncluded: "None: pay-as-you-go",
    smsOverageRate: "$0.05/message",
    support: "Community",
    payoutSpeed: "Standard (2–3 days)",
    // A fixed slate accent (not a theme-relative white/black alpha) — this
    // field doubles as plain accent text/border color on the owner-facing
    // dashboard billing page, where the old "rgba(255,255,255,...)" values
    // (tuned only for that page's dark theme) read as a near-invisible
    // white-on-white label once it got a light theme too.
    color: "rgb(100,116,139)",
    bg: "rgba(100,116,139,0.14)",
    border: "rgba(100,116,139,0.3)",
  },
  {
    key: "pro",
    label: "Pro",
    tagline: "Run Your Business",
    badge: "Recommended",
    perfectFor: "Growing service businesses.",
    description: "Your AI-powered business assistant.",
    monthlyPrice: 89,
    annualPrice: 888,
    priceLabel: "C$89/month or C$74/month billed annually",
    features: [
      "Everything in Starter",
      "AI Front Desk on Instagram and WhatsApp",
      "No-Show Recovery: messages clients who miss a visit",
      "Daily Brief: morning business summary",
      "Client segmentation & churn-risk alerts",
      "Up to 6 Team Members",
    ],
    teamMemberLimit: 6,
    bookingLimitPerMonth: null,
    annualMonthlyEquivalent: 74,
    annualSavingsLabel: "Save $180/yr",
    cardFee: CARD_FEE,
    interacFee: INTERAC_FEE,
    smsIncluded: "500/month",
    smsOverageRate: "$0.04/message",
    support: "Standard",
    payoutSpeed: "Standard",
    color: "rgb(96,165,250)",
    bg: "rgba(59,130,246,0.1)",
    border: "rgba(59,130,246,0.2)",
  },
  {
    key: "pro_plus",
    label: "Pro+",
    tagline: "Grow Your Business",
    perfectFor: "Businesses focused on growth.",
    description: "Everything in Pro, plus advanced AI that improves revenue, profitability and decision-making.",
    monthlyPrice: 189,
    annualPrice: 1884,
    priceLabel: "C$189/month or C$157/month billed annually",
    features: [
      "Everything in Pro",
      "All six AutoPilot flows: slot filler, win-backs, rebooking and birthday offers",
      "Flow Coach™: your AI business consultant",
      "Business Health Score, revenue forecasting, staffing & retention insights",
      "Priority support & dedicated onboarding",
      "Unlimited Team Members at one location",
    ],
    teamMemberLimit: null,
    bookingLimitPerMonth: null,
    annualMonthlyEquivalent: 157,
    annualSavingsLabel: "Save $384/yr",
    cardFee: CARD_FEE,
    interacFee: INTERAC_FEE,
    smsIncluded: "1,000/month",
    smsOverageRate: "$0.035/message",
    support: "Priority",
    payoutSpeed: "Next-day",
    color: "rgb(167,139,250)",
    bg: "rgba(109,40,217,0.1)",
    border: "rgba(139,92,246,0.2)",
  },
  {
    key: "enterprise",
    label: "Enterprise",
    tagline: "Scale Your Business",
    perfectFor: "Multi-location businesses and larger organizations.",
    description: "Everything in Pro+, applied per location, with volume-discounted pricing and a dedicated SLA.",
    monthlyPrice: null,
    annualPrice: null,
    priceLabel: "Custom — talk to us",
    features: [
      "Everything in Pro+",
      "Multi-location dashboard",
      "Advanced reporting & priority support",
      "Dedicated onboarding",
      "Unlimited Team Members",
      "Unlimited Locations",
    ],
    teamMemberLimit: null,
    bookingLimitPerMonth: null,
    annualMonthlyEquivalent: null,
    annualSavingsLabel: null,
    cardFee: CARD_FEE,
    interacFee: INTERAC_FEE,
    smsIncluded: "500/location/month",
    smsOverageRate: "$0.03/message (negotiable)",
    support: "Dedicated SLA",
    payoutSpeed: "Custom",
    color: "rgb(251,191,36)",
    bg: "rgba(245,158,11,0.1)",
    border: "rgba(245,158,11,0.2)",
  },
];

export const PLAN_COLORS = Object.fromEntries(PLANS.map(p => [p.key, p.color])) as Record<string, string>;
export const PLAN_BG     = Object.fromEntries(PLANS.map(p => [p.key, p.bg]))    as Record<string, string>;

// Solid-fill (no tint) badge colors for the admin panel only — kept separate
// from PLAN_COLORS/PLAN_BG above, which double as plain accent text/border
// colors on the owner-facing dashboard billing page and would go invisible
// (white-on-white) if repurposed as solid white-on-color fill there too.
export const ADMIN_PLAN_BADGE: Record<string, { fg: string; bg: string }> = {
  starter:    { fg: "rgb(255,255,255)", bg: "rgb(71,85,105)" },
  pro:        { fg: "rgb(255,255,255)", bg: "rgb(37,99,235)" },
  pro_plus:   { fg: "rgb(255,255,255)", bg: "rgb(124,58,237)" },
  enterprise: { fg: "rgb(255,255,255)", bg: "rgb(217,119,6)" },
};

export function getPlan(key: string): Plan {
  return PLANS.find(p => p.key === key) ?? PLANS[0];
}

/** Display label for a plan key — plan keys like "pro_plus" aren't fit for rendering directly (would read "Pro_plus" capitalized). */
export function planLabel(key: string): string {
  return getPlan(key).label;
}

/** Monthly price used for revenue estimates (e.g. admin MRR). Enterprise is sales-negotiated so it counts as 0 here. */
export function planPrice(key: string): number {
  return getPlan(key).monthlyPrice ?? 0;
}

export function formatCAD(amount: number): string {
  return `C$${amount.toLocaleString("en-CA")}`;
}

/** Plans that can be checked out. Enterprise is sales-negotiated, so it has no Price. */
export type BillablePlanKey = "starter" | "pro" | "pro_plus";

/** Env var names holding the live Stripe Price IDs, created once by scripts/stripe-setup-billing.js */
const STRIPE_PRICE_ENV: Record<BillablePlanKey, Record<BillingInterval, string>> = {
  starter:  { monthly: "STRIPE_PRICE_STARTER_MONTHLY",  annual: "STRIPE_PRICE_STARTER_ANNUAL" },
  pro:      { monthly: "STRIPE_PRICE_PRO_MONTHLY",      annual: "STRIPE_PRICE_PRO_ANNUAL" },
  pro_plus: { monthly: "STRIPE_PRICE_PRO_PLUS_MONTHLY", annual: "STRIPE_PRICE_PRO_PLUS_ANNUAL" },
};

/**
 * Annual Price IDs pinned in code (Dec 2026 pricing: list 384/888/1884, Founders
 * 288/660/1380 a year). Price IDs are not secret; pinning them stops a stale env
 * value from charging the old annual amounts. Monthly IDs still come from env.
 */
const PINNED_ANNUAL: Record<BillablePlanKey, string> = {
  starter: "price_1UpTWACFperxU3kLu7d9tCji",
  pro: "price_1UpTWACFperxU3kL282wwBx1",
  pro_plus: "price_1UpTWBCFperxU3kLtLpzQaRM",
};
const PINNED_FOUNDERS_ANNUAL: Record<BillablePlanKey, string> = {
  starter: "price_1UpTWCCFperxU3kLS1MVGaQP",
  pro: "price_1UfJ1wCFperxU3kLWw9ySDiH",
  pro_plus: "price_1UpTWCCFperxU3kLEUmGQTwH",
};

export function getStripePriceId(key: BillablePlanKey, interval: BillingInterval): string {
  if (interval === "annual") return PINNED_ANNUAL[key];
  const envName = STRIPE_PRICE_ENV[key][interval];
  const id = process.env[envName];
  if (!id) throw new Error(`${envName} is not set, run scripts/stripe-setup-billing.js and add the printed IDs to .env.local`);
  return id;
}

/**
 * FL-022: Founders prices, locked for life (Nov 19 pricing spec). Separate
 * Stripe Prices, applied automatically, no code. Pro and Pro+ amounts must match
 * the spec; change them here and in scripts/stripe-setup-billing.js together.
 */
export const FOUNDERS_PRICES: Record<BillablePlanKey, Record<BillingInterval, number>> = {
  starter:  { monthly: 29,  annual: 288 },
  pro:      { monthly: 66,  annual: 660 },
  pro_plus: { monthly: 139, annual: 1380 },
};

const FOUNDERS_PRICE_ENV = (key: BillablePlanKey, interval: BillingInterval) =>
  `STRIPE_PRICE_FOUNDERS_${key.toUpperCase()}_${interval === "monthly" ? "MONTHLY" : "ANNUAL"}`;

export function getFoundersPriceId(key: BillablePlanKey, interval: BillingInterval): string {
  if (interval === "annual") return PINNED_FOUNDERS_ANNUAL[key];
  const envName = FOUNDERS_PRICE_ENV(key, interval);
  const id = process.env[envName];
  if (!id) throw new Error(`${envName} is not set, run scripts/stripe-setup-billing.js and add the printed IDs`);
  return id;
}

/** Regular or Founders price for a shop. */
export function priceIdFor(key: BillablePlanKey, interval: BillingInterval, founders: boolean): string {
  return founders ? getFoundersPriceId(key, interval) : getStripePriceId(key, interval);
}

export function isFoundersPriceId(id: string | null | undefined): boolean {
  if (!id) return false;
  if (Object.values(PINNED_FOUNDERS_ANNUAL).includes(id)) return true;
  return (["starter", "pro", "pro_plus"] as BillablePlanKey[]).some((k) =>
    (["monthly", "annual"] as BillingInterval[]).some((i) => process.env[FOUNDERS_PRICE_ENV(k, i)] === id));
}
