"use client";

import { policyText, type Policy } from "@/lib/booking/policy";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Clock, CheckCircle2, ChevronLeft, X, MapPin, Lock, CalendarClock, Star, Copy, Check, Phone, Mail,
} from "lucide-react";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import { getAvailableSlots, createPublicBooking, startNewCardSetup, getAmountDue, getPaymentPreview, payWithSavedCard, recordApprovedPayment, submitReview, deleteReview, getMyReferralLink } from "./actions";
import { customerLogin, customerSignup } from "../../customer/actions";
import { listMyPaymentMethods, type SavedCard } from "../../customer/account/actions";
import { ThemeToggle } from "@/components/ThemeToggle";
import { tint } from "@/lib/color";

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  ? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
  : null;

// Charges live on the shop's own Stripe account, so 3D Secure has to be
// confirmed through a Stripe.js instance scoped to that account.
async function confirmOnShopAccount(clientSecret: string, stripeAccount: string): Promise<string | null> {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!key) return "Payments aren't configured on this deployment.";
  const shopStripe = await loadStripe(key, { stripeAccount });
  if (!shopStripe) return "Couldn't load payments";
  const { error, paymentIntent } = await shopStripe.confirmCardPayment(clientSecret);
  if (error) return error.message ?? "Payment failed";
  if (paymentIntent && (paymentIntent.status === "succeeded" || paymentIntent.status === "processing")) return null;
  return "Payment could not be completed";
}

// ─── Types ────────────────────────────────────────────────────────────────────

type Shop = { id: string; name: string; city: string; province: string; streetAddress: string | null; stripeConnected: boolean; profileImageUrl: string | null; coverImageUrl: string | null; phone: string | null; email: string | null; policy: Policy; mobile: { enabled: boolean; fee: number }; tz: string };
type Service = { id: string; name: string; price: number; duration_minutes: number; category: string | null };
type Staff = { id: string; full_name: string; role: string | null; color: string };
type BusinessHour = { weekday: number; open: boolean; start_time: string; end_time: string };
type Customer = { fullName: string; email: string };
type Review = { id: string; rating: number; comment: string | null; createdAt: string; reviewerName: string; isMine: boolean };

const ACCENT = "rgb(109,40,217)";

function fmtDuration(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function fmtTime(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

function fmtDayLabel(d: Date) {
  return {
    label: new Intl.DateTimeFormat("en-US", { weekday: "short" }).format(d),
    day: d.getUTCDate(),
    dateStr: d.toISOString().slice(0, 10),
  };
}

// ─── Day strip generation ──────────────────────────────────────────────────────

function nextDays(count: number) {
  const today = new Date();
  const startUTC = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Array.from({ length: count }, (_, i) => new Date(startUTC + i * 86400000));
}

// ─── Open-now status + hours summary ───────────────────────────────────────────

const WEEKDAY_FROM_SHORT: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const HOURS_DAY_LABELS = [
  { weekday: 1, label: "Mon" }, { weekday: 2, label: "Tue" }, { weekday: 3, label: "Wed" },
  { weekday: 4, label: "Thu" }, { weekday: 5, label: "Fri" }, { weekday: 6, label: "Sat" }, { weekday: 0, label: "Sun" },
];

function fmtHourLabel(hhmm: string) {
  const [h, m] = hhmm.slice(0, 5).split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${period}` : `${h12}:${String(m).padStart(2, "0")}${period}`;
}

function computeOpenStatus(businessHours: BusinessHour[], tz: string): { openNow: boolean; label: string } | null {
  if (businessHours.length === 0) return null;

  const now = new Date();
  const dayStr = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(now);
  const weekday = WEEKDAY_FROM_SHORT[dayStr];
  const timeStr = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  const [nowH, nowM] = timeStr.split(":").map(Number);
  const nowMinutes = nowH * 60 + nowM;

  const today = businessHours.find(h => h.weekday === weekday);
  if (!today || !today.open) return { openNow: false, label: "Closed today" };

  const [openH, openM] = today.start_time.slice(0, 5).split(":").map(Number);
  const [closeH, closeM] = today.end_time.slice(0, 5).split(":").map(Number);
  const openMinutes = openH * 60 + openM;
  const closeMinutes = closeH * 60 + closeM;

  if (nowMinutes < openMinutes) return { openNow: false, label: `Opens at ${fmtHourLabel(today.start_time)}` };
  if (nowMinutes >= closeMinutes) return { openNow: false, label: "Closed for today" };
  return { openNow: true, label: `Open until ${fmtHourLabel(today.end_time)}` };
}

// ─── Main component ────────────────────────────────────────────────────────────

export function BookingClient({ shop, services, staff, businessHours, initialCustomer, reviews: initialReviews, canReview, referralReward }: {
  shop: Shop; services: Service[]; staff: Staff[]; businessHours: BusinessHour[]; initialCustomer: Customer | null;
  reviews: Review[]; canReview: boolean;
  /** The shop's client referral reward, or null when referrals are off. */
  referralReward: number | null;
}) {
  // ?ref=<code> from a client's referral link; read after mount (static-safe).
  const [refCode, setRefCode] = useState<string | null>(null);
  const [offerToken, setOfferToken] = useState<string | null>(null);
  const [discount, setDiscount] = useState(0);
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("ref");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the URL after hydration
    if (ref && /^[A-Z0-9]{6,16}$/i.test(ref)) setRefCode(ref);
    const offer = new URLSearchParams(window.location.search).get("offer");
    if (offer && /^[A-Za-z0-9_-]{8,32}$/.test(offer)) setOfferToken(offer);
  }, []);
  const [showFlow, setShowFlow]     = useState(false);
  const [step, setStep]             = useState<"datetime" | "account" | "confirm" | "pay" | "done">("datetime");
  const [appointmentId, setAppointmentId] = useState<string | null>(null);
  const [savedCards, setSavedCards] = useState<SavedCard[]>([]);
  const [initialClientSecret, setInitialClientSecret] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [catFilter, setCatFilter]   = useState("All");
  const [activeTab, setActiveTab]   = useState<"services" | "team" | "hours" | "reviews">("services");
  const [reviews, setReviews]       = useState<Review[]>(initialReviews);
  const [myRating, setMyRating]     = useState(reviews.find(r => r.isMine)?.rating ?? 0);
  const [myComment, setMyComment]   = useState(reviews.find(r => r.isMine)?.comment ?? "");
  const [hoverRating, setHoverRating] = useState(0);
  const [savingReview, setSavingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [service, setService]       = useState<Service | null>(null);
  const [staffId, setStaffId]       = useState<string | "any">("any");
  const [date, setDate]             = useState<string | null>(null);
  const [time, setTime]             = useState<string | null>(null);
  const [notes, setNotes]           = useState("");
  const [address, setAddress]       = useState("");
  const [postal, setPostal]         = useState("");
  const [slots, setSlots]           = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [customer, setCustomer]     = useState<Customer | null>(initialCustomer);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [booking, setBooking]       = useState(false);

  const categories = useMemo(() => ["All", ...Array.from(new Set(services.map(s => s.category || "Other")))], [services]);

  const startBooking = (s: Service) => {
    setService(s);
    setStaffId("any");
    setDate(null);
    setTime(null);
    setNotes("");
    setBookingError(null);
    setStep("datetime");
    setShowFlow(true);
  };

  const reset = () => {
    setShowFlow(false);
    setService(null);
    setStep("datetime");
  };

  useEffect(() => {
    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!service || !date) { if (!cancelled) setSlots([]); return; }
      if (!cancelled) setLoadingSlots(true);
      getAvailableSlots({ shopId: shop.id, serviceId: service.id, staffId, date }).then(res => {
        if (!cancelled) { setSlots(res); setLoadingSlots(false); }
      });
    }, 0);
    return () => { cancelled = true; clearTimeout(timeout); };
  }, [service, date, staffId, shop.id]);

  const goToAccountOrConfirm = () => {
    setStep(customer ? "confirm" : "account");
  };

  const handleConfirm = async () => {
    if (!service || !time) return;
    setBooking(true);
    setBookingError(null);
    const res = await createPublicBooking({
      shopId: shop.id,
      serviceId: service.id,
      staffId: staffId === "any" ? null : staffId,
      startsAt: time,
      notes,
      address: shop.mobile.enabled ? address : undefined,
      postal: shop.mobile.enabled ? postal : undefined,
      refCode,
      offerToken,
    });
    if (res.error) { setBookingError(res.error); setBooking(false); return; }
    setDiscount(res.discount ?? 0);

    if (res.appointmentId) setAppointmentId(res.appointmentId);
    const due = shop.stripeConnected && res.appointmentId ? await getAmountDue({ appointmentId: res.appointmentId }) : null;
    if (due && due.kind !== "none" && res.appointmentId) {
      const cards = await listMyPaymentMethods();
      setSavedCards(cards);
      if (cards.length === 0) {
        const setup = await startNewCardSetup({ appointmentId: res.appointmentId });
        if (setup.clientSecret) setInitialClientSecret(setup.clientSecret);
        else setPayError(setup.error ?? "Couldn't start payment");
      }
      setBooking(false);
      setStep("pay");
      return;
    }

    setBooking(false);
    setStep("done");
  };

  const dayRows = nextDays(14).map(d => {
    const { label, day, dateStr } = fmtDayLabel(d);
    const hoursRow = businessHours.find(h => h.weekday === d.getUTCDay());
    const open = hoursRow?.open ?? false;
    return { label, day, dateStr, open };
  });

  const openStatus = useMemo(() => computeOpenStatus(businessHours, shop.tz), [businessHours, shop.tz]);

  const tabs = useMemo(() => {
    const t: { id: "services" | "team" | "hours" | "reviews"; label: string; count: number | null }[] = [
      { id: "services", label: "Services", count: services.length },
    ];
    if (staff.length > 0) t.push({ id: "team", label: "Team", count: staff.length });
    if (businessHours.length > 0) t.push({ id: "hours", label: "Hours", count: null });
    t.push({ id: "reviews", label: "Reviews", count: reviews.length });
    return t;
  }, [services.length, staff.length, businessHours.length, reviews.length]);

  const avgRating = reviews.length > 0 ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length : null;

  const handleSubmitReview = async () => {
    if (myRating < 1) { setReviewError("Pick a star rating first"); return; }
    setSavingReview(true);
    setReviewError(null);
    const res = await submitReview({ shopId: shop.id, rating: myRating, comment: myComment });
    setSavingReview(false);
    if (res.error) { setReviewError(res.error); return; }
    setReviews(prev => {
      const withoutMine = prev.filter(r => !r.isMine);
      return [{ id: "mine", rating: myRating, comment: myComment || null, createdAt: new Date().toISOString(), reviewerName: initialCustomer?.fullName ?? "You", isMine: true }, ...withoutMine];
    });
  };

  const handleDeleteReview = async () => {
    setSavingReview(true);
    setReviewError(null);
    const res = await deleteReview(shop.id);
    setSavingReview(false);
    if (res.error) { setReviewError(res.error); return; }
    setReviews(prev => prev.filter(r => !r.isMine));
    setMyRating(0);
    setMyComment("");
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--cust-bg)", fontFamily: "DM Sans, system-ui, sans-serif" }}>

      {/* Cover — full-bleed edge to edge */}
      <div style={{
        position: "relative", height: 200, overflow: "hidden",
        background: shop.coverImageUrl ? `url(${shop.coverImageUrl}) center/cover no-repeat` : "rgb(88,28,218)",
      }}>
        <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.25)" }} />
        <div style={{ position: "absolute", top: 16, right: 20, display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ borderRadius: "50%", background: "rgba(255,255,255,0.12)", backdropFilter: "blur(4px)" }}>
            <ThemeToggle />
          </div>
          {customer ? (
            <Link href="/customer/account" style={{ display: "inline-block", fontSize: 12.5, color: "white", fontWeight: 700, textDecoration: "none", padding: "8px 16px", borderRadius: 20, border: "1px solid rgba(255,255,255,0.35)", background: "rgba(255,255,255,0.12)", backdropFilter: "blur(4px)" }}>
              My bookings ({customer.fullName.split(" ")[0]})
            </Link>
          ) : (
            <Link href="/customer/login" style={{ display: "inline-block", fontSize: 12.5, color: "white", fontWeight: 700, textDecoration: "none", padding: "8px 16px", borderRadius: 20, border: "1px solid rgba(255,255,255,0.35)", background: "rgba(255,255,255,0.12)", backdropFilter: "blur(4px)" }}>
              Sign in
            </Link>
          )}
        </div>
      </div>

      {/* Profile info — centered column, avatar overlapping the cover */}
      <div style={{ position: "relative", zIndex: 1, maxWidth: 680, margin: "0 auto", padding: "0 24px", textAlign: "center" }}>
        <div style={{
          width: 96, height: 96, borderRadius: "50%", margin: "-48px auto 0", overflow: "hidden",
          background: shop.profileImageUrl ? undefined : "rgb(109,40,217)",
          border: "4px solid var(--cust-bg)", boxShadow: "0 2px 10px rgba(0,0,0,0.15)",
          display: "flex", alignItems: "center", justifyContent: "center",
          color: "white", fontSize: 30, fontWeight: 800,
        }}>
          {shop.profileImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- user-uploaded remote URL, not a static asset next/image can optimize without extra config
            <img src={shop.profileImageUrl} alt={shop.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            shop.name.trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase()
          )}
        </div>

        <div style={{ padding: "14px 0 18px" }}>
          <h1 style={{ color: "var(--cust-text)", fontSize: 22, fontWeight: 800, margin: "0 0 6px", letterSpacing: "-0.02em" }}>{shop.name}</h1>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12, flexWrap: "wrap" }}>
            <p style={{ color: "var(--cust-text-sub)", fontSize: 13.5, margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
              <MapPin size={13} /> {shop.city}, {shop.province}
            </p>
            {avgRating != null && (
              <button onClick={() => setActiveTab("reviews")} style={{
                display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 700,
                padding: "3px 10px", borderRadius: 20, border: "none", cursor: "pointer",
                background: "rgb(217,119,6)", color: "white",
              }}>
                <Star size={11} fill="currentColor" /> {avgRating.toFixed(1)} ({reviews.length})
              </button>
            )}
            {openStatus && (
              <span style={{
                display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 700,
                padding: "3px 10px", borderRadius: 20,
                background: openStatus.openNow ? "rgba(16,185,129,0.1)" : "rgba(0,0,0,0.05)",
                color: openStatus.openNow ? "rgb(5,150,105)" : "var(--cust-text-sub)",
              }}>
                <span style={{ width: 6, height: 6, borderRadius: "50%", background: openStatus.openNow ? "rgb(16,185,129)" : "rgba(0,0,0,0.25)" }} />
                {openStatus.label}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ background: "var(--cust-card-bg)", borderBottom: "1px solid rgba(0,0,0,0.08)", position: "sticky", top: 0, zIndex: 10 }}>
        <div style={{ maxWidth: 680, margin: "0 auto", padding: "0 16px", display: "flex", justifyContent: "center", gap: 2, overflowX: "auto" }}>
          {tabs.map(t => (
            <button key={t.id} onClick={() => setActiveTab(t.id)} style={{
              padding: "14px 16px", background: "none", border: "none", cursor: "pointer", whiteSpace: "nowrap",
              fontSize: 14, fontWeight: activeTab === t.id ? 800 : 600,
              color: activeTab === t.id ? "var(--cust-text)" : "var(--cust-text-sub)",
              borderBottom: activeTab === t.id ? `3px solid ${ACCENT}` : "3px solid transparent",
              marginBottom: -1, display: "flex", alignItems: "center", gap: 6,
            }}>
              {t.label}
              {t.count != null && <span style={{ fontSize: 12, fontWeight: 600, color: "var(--cust-text-faint)" }}>{t.count}</span>}
            </button>
          ))}
        </div>
      </div>

      {/* Tab content */}
      <div style={{ maxWidth: 680, margin: "0 auto", padding: "24px 24px 80px" }}>
        {activeTab === "services" && (
          <>
            {/* Only worth filtering with 2+ real categories ("All" is index 0) */}
            {categories.length > 2 && (
              <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
                {categories.map(c => (
                  <button key={c} onClick={() => setCatFilter(c)} style={{
                    padding: "6px 14px", borderRadius: 20,
                    border: `1px solid ${catFilter === c ? ACCENT : "var(--cust-input-border)"}`,
                    background: catFilter === c ? ACCENT : "var(--cust-card-bg)",
                    color: catFilter === c ? "white" : "var(--cust-text-sub)",
                    fontSize: 12.5, fontWeight: catFilter === c ? 700 : 500, cursor: "pointer",
                  }}>
                    {c}
                  </button>
                ))}
              </div>
            )}

            {services.length === 0 ? (
              <div style={{ padding: "44px 20px", textAlign: "center", background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16 }}>
                <div style={{ width: 48, height: 48, borderRadius: "50%", background: "rgba(109,40,217,0.08)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}>
                  <CalendarClock size={22} color={ACCENT} strokeWidth={1.6} />
                </div>
                <p style={{ color: "var(--cust-text)", fontSize: 14, fontWeight: 700, margin: "0 0 4px" }}>Booking isn&apos;t open here yet</p>
                <p style={{ color: "var(--cust-text-sub)", fontSize: 13, margin: 0 }}>This shop is still setting up their services, check back soon.</p>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {services.filter(s => catFilter === "All" || (s.category || "Other") === catFilter).map(s => (
                  <div key={s.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 18px", borderRadius: 16, background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", boxShadow: "var(--cust-shadow)" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ color: "var(--cust-text)", fontSize: 15, fontWeight: 700 }}>{s.name}</span>
                      <div style={{ color: "var(--cust-text-sub)", fontSize: 13, display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}>
                        <Clock size={11} /> {fmtDuration(s.duration_minutes)}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
                      <span style={{ color: "var(--cust-text)", fontSize: 17, fontWeight: 800 }}>C${s.price}</span>
                      <button onClick={() => startBooking(s)} style={{ padding: "9px 18px", borderRadius: 10, border: "none", background: ACCENT, color: "white", fontSize: 13, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>
                        Book
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === "team" && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
            {staff.map(s => (
              <div key={s.id} style={{ flex: "1 1 200px", display: "flex", alignItems: "center", gap: 12, background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "14px 16px" }}>
                <div style={{ width: 48, height: 48, borderRadius: "50%", background: tint(s.color, 0.13), border: `1.5px solid ${tint(s.color, 0.27)}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 800, color: s.color, flexShrink: 0 }}>
                  {s.full_name.split(" ").map(p => p[0]).join("").slice(0, 2).toUpperCase()}
                </div>
                <div style={{ minWidth: 0 }}>
                  <p style={{ color: "var(--cust-text)", fontSize: 14, fontWeight: 700, margin: "0 0 2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.full_name}</p>
                  {s.role && <p style={{ color: "var(--cust-text-sub)", fontSize: 12.5, margin: 0 }}>{s.role}</p>}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === "hours" && (
          <div style={{ background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "18px 20px", maxWidth: 320 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {HOURS_DAY_LABELS.map(({ weekday, label }) => {
                const row = businessHours.find(h => h.weekday === weekday);
                return (
                  <div key={weekday} style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5 }}>
                    <span style={{ color: "var(--cust-text-sub)" }}>{label}</span>
                    <span style={{ color: row?.open ? "var(--cust-text)" : "var(--cust-text-faint)", fontWeight: row?.open ? 600 : 400 }}>
                      {row?.open ? `${fmtHourLabel(row.start_time)} – ${fmtHourLabel(row.end_time)}` : "Closed"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === "reviews" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 560 }}>
            {canReview ? (
              <div style={{ background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "18px 20px" }}>
                <p style={{ color: "var(--cust-text)", fontSize: 13.5, fontWeight: 700, margin: "0 0 10px" }}>
                  {myRating > 0 ? "Your review" : "Leave a review"}
                </p>
                <div style={{ display: "flex", gap: 4, marginBottom: 10 }}>
                  {[1, 2, 3, 4, 5].map(n => (
                    <button key={n} onClick={() => setMyRating(n)} onMouseEnter={() => setHoverRating(n)} onMouseLeave={() => setHoverRating(0)} style={{ background: "none", border: "none", cursor: "pointer", padding: 2 }}>
                      <Star size={24} color={n <= (hoverRating || myRating) ? "rgb(245,158,11)" : "var(--cust-card-border)"} fill={n <= (hoverRating || myRating) ? "rgb(245,158,11)" : "none"} />
                    </button>
                  ))}
                </div>
                <textarea
                  value={myComment}
                  onChange={e => setMyComment(e.target.value)}
                  placeholder="Optional — share how it went"
                  rows={3}
                  style={{ width: "100%", background: "var(--cust-fill)", border: "1px solid var(--cust-card-border)", borderRadius: 10, padding: "10px 12px", color: "var(--cust-text)", fontSize: 13, outline: "none", resize: "vertical", boxSizing: "border-box", fontFamily: "inherit", marginBottom: 10 }}
                />
                {reviewError && <p style={{ color: "rgb(220,38,38)", fontSize: 12.5, margin: "0 0 10px" }}>{reviewError}</p>}
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={handleSubmitReview} disabled={savingReview} style={{ padding: "9px 18px", borderRadius: 10, border: "none", background: ACCENT, color: "white", fontSize: 12.5, fontWeight: 700, cursor: savingReview ? "default" : "pointer", opacity: savingReview ? 0.6 : 1 }}>
                    {savingReview ? "Saving…" : reviews.some(r => r.isMine) ? "Update review" : "Submit review"}
                  </button>
                  {reviews.some(r => r.isMine) && (
                    <button onClick={handleDeleteReview} disabled={savingReview} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid var(--cust-card-border)", background: "transparent", color: "var(--cust-text-sub)", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "16px 20px" }}>
                <p style={{ color: "var(--cust-text-sub)", fontSize: 13, margin: 0 }}>
                  {customer ? "You'll be able to leave a review after your first completed visit here." : "Sign in and complete a booking to leave a review."}
                </p>
              </div>
            )}

            {reviews.length === 0 ? (
              <p style={{ color: "var(--cust-text-faint)", fontSize: 13, textAlign: "center", margin: "10px 0" }}>No reviews yet.</p>
            ) : (
              reviews.map(r => (
                <div key={r.id} style={{ background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "14px 18px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                    <span style={{ color: "var(--cust-text)", fontSize: 13, fontWeight: 700 }}>{r.isMine ? "You" : r.reviewerName}</span>
                    <div style={{ display: "flex", gap: 2 }}>
                      {[1, 2, 3, 4, 5].map(n => (
                        <Star key={n} size={13} color={n <= r.rating ? "rgb(245,158,11)" : "var(--cust-card-border)"} fill={n <= r.rating ? "rgb(245,158,11)" : "none"} />
                      ))}
                    </div>
                  </div>
                  {r.comment && <p style={{ color: "var(--cust-text-sub)", fontSize: 13, margin: 0, lineHeight: 1.5 }}>{r.comment}</p>}
                </div>
              ))
            )}
          </div>
        )}

        {/* Always visible (not a tab): Stripe reviews this page as the
            business's website and looks for contact details and policies. */}
        <section style={{ marginTop: 40, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
          <div style={{ background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "18px 20px" }}>
            <h2 style={{ color: "var(--cust-text)", fontSize: 15, fontWeight: 800, margin: "0 0 12px" }}>Contact {shop.name}</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 13.5 }}>
              {(shop.streetAddress || shop.city) && (
                <span style={{ color: "var(--cust-text-sub)", display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <MapPin size={14} style={{ flexShrink: 0, marginTop: 2 }} /> {[shop.streetAddress, shop.city, shop.province].filter(Boolean).join(", ")}
                </span>
              )}
              {shop.phone && (
                <a href={`tel:${shop.phone}`} style={{ color: "var(--cust-text-sub)", display: "flex", gap: 8, alignItems: "center", textDecoration: "none" }}>
                  <Phone size={14} /> {shop.phone}
                </a>
              )}
              {shop.email && (
                <a href={`mailto:${shop.email}`} style={{ color: "var(--cust-text-sub)", display: "flex", gap: 8, alignItems: "center", textDecoration: "none", wordBreak: "break-all" }}>
                  <Mail size={14} style={{ flexShrink: 0 }} /> {shop.email}
                </a>
              )}
            </div>
          </div>
          <div style={{ background: "var(--cust-card-bg)", border: "1px solid var(--cust-card-border)", borderRadius: 16, padding: "18px 20px" }}>
            <h2 style={{ color: "var(--cust-text)", fontSize: 15, fontWeight: 800, margin: "0 0 12px" }}>Booking policies</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13, lineHeight: 1.55, color: "var(--cust-text-sub)" }}>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--cust-text)" }}>Cancellations:</strong> You can cancel an upcoming booking at any time from your <Link href="/customer/account" style={{ color: ACCENT }}>Flow account</Link>. Please give as much notice as you can so the slot can go to someone else.
              </p>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--cust-text)" }}>Refunds:</strong> For prepaid bookings, refund requests are handled directly by {shop.name}. Contact them using the details here.
              </p>
              <p style={{ margin: 0 }}>
                <strong style={{ color: "var(--cust-text)" }}>Payment issues:</strong> If something looks wrong with a charge, contact {shop.name} first so they can sort it out quickly. Card payments are processed securely by Stripe.
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Booking flow modal */}
      {showFlow && service && (
        <div style={{ position: "fixed", inset: 0, zIndex: 200, background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <div style={{ background: "var(--cust-bg)", width: "100%", maxWidth: 540, borderRadius: "22px 22px 0 0", maxHeight: "92vh", overflowY: "auto", padding: "24px 24px 40px", boxShadow: "0 -8px 40px rgba(0,0,0,0.3)" }}>
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
              <button onClick={reset} style={{ background: "var(--cust-fill)", border: "none", borderRadius: 8, width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                <X size={16} color="var(--cust-text-sub)" />
              </button>
            </div>

            {step === "datetime" && (
              <DateTimeStep
                tz={shop.tz}
                service={service} staff={staff} dayRows={dayRows}
                staffId={staffId} setStaffId={setStaffId}
                date={date} setDate={setDate}
                time={time} setTime={setTime}
                slots={slots} loadingSlots={loadingSlots}
                onBack={reset}
                onNext={goToAccountOrConfirm}
              />
            )}
            {step === "account" && (
              <AccountStep
                onBack={() => setStep("datetime")}
                onAuthed={(c) => { setCustomer(c); setStep("confirm"); }}
              />
            )}
            {step === "confirm" && customer && offerToken && (
              <div style={{ marginBottom: 14, padding: "11px 14px", borderRadius: 12, background: ACCENT, color: "white", fontSize: 13, fontWeight: 600 }}>
                Your personal offer is applied automatically when you book (one use, for you only).
              </div>
            )}
            {step === "confirm" && customer && !offerToken && refCode && referralReward !== null && (
              <div style={{ marginBottom: 14, padding: "11px 14px", borderRadius: 12, background: ACCENT, color: "white", fontSize: 13, fontWeight: 600 }}>
                A friend referred you: new clients get up to C${referralReward} off their first visit.
              </div>
            )}
            {step === "confirm" && customer && (
              <ConfirmStep
                shopId={shop.id} tz={shop.tz}
                service={service} staffName={staffId === "any" ? "Anyone available" : staff.find(s => s.id === staffId)?.full_name ?? "Anyone available"}
                time={time!} customer={customer} notes={notes} setNotes={setNotes} mobile={shop.mobile} address={address} setAddress={setAddress} postal={postal} setPostal={setPostal}
                error={bookingError} submitting={booking} stripeConnected={shop.stripeConnected} policyLine={policyText(shop.policy, service?.price ?? 0)}
                onBack={() => setStep(customer ? "datetime" : "account")}
                onConfirm={handleConfirm}
              />
            )}
            {step === "pay" && (
              <PayStep
                service={service}
                appointmentId={appointmentId}
                savedCards={savedCards}
                initialClientSecret={initialClientSecret}
                initialError={payError}
                onBack={() => setStep("confirm")}
                onPaid={() => setStep("done")}
              />
            )}
            {step === "done" && (
              <DoneStep service={service} time={time!} shop={shop} appointmentId={appointmentId} discount={discount} referralsOn={referralReward !== null} onDone={reset} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Step: date & time ──────────────────────────────────────────────────────────

function DateTimeStep({ tz, service, staff, dayRows, staffId, setStaffId, date, setDate, time, setTime, slots, loadingSlots, onBack, onNext }: {
  tz: string; service: Service; staff: Staff[];
  dayRows: { label: string; day: number; dateStr: string; open: boolean }[];
  staffId: string | "any"; setStaffId: (v: string | "any") => void;
  date: string | null; setDate: (v: string) => void;
  time: string | null; setTime: (v: string | null) => void;
  slots: string[]; loadingSlots: boolean;
  onBack: () => void; onNext: () => void;
}) {
  const canContinue = Boolean(date && time);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <button onClick={onBack} style={{ background: "none", border: "none", display: "flex", alignItems: "center", gap: 6, color: ACCENT, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>

      <div>
        <h2 style={{ color: "var(--cust-text)", fontSize: 20, fontWeight: 800, margin: "0 0 2px" }}>Pick a time</h2>
        <p style={{ color: "var(--cust-text-sub)", fontSize: 14, margin: 0 }}>{service.name} · C${service.price} · {fmtDuration(service.duration_minutes)}</p>
      </div>

      {staff.length > 0 && (
        <div>
          <p style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 10px" }}>Who with?</p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {[{ id: "any" as const, initials: "★", name: "Anyone", color: ACCENT }, ...staff.map(s => ({ id: s.id, initials: s.full_name.split(" ").map(p => p[0]).join("").slice(0, 2).toUpperCase(), name: s.full_name.split(" ")[0], color: s.color }))].map(s => (
              <button key={s.id} onClick={() => { setStaffId(s.id); setTime(null); }} style={{
                display: "flex", flexDirection: "column", alignItems: "center", gap: 6,
                padding: "12px 14px", borderRadius: 14, border: `1.5px solid ${staffId === s.id ? ACCENT : "var(--cust-input-border)"}`,
                background: staffId === s.id ? "rgba(109,40,217,0.06)" : "white", cursor: "pointer", flex: 1, minWidth: 70,
              }}>
                <div style={{ width: 38, height: 38, borderRadius: "50%", background: staffId === s.id ? tint(s.color, 0.13) : "var(--cust-fill)", border: `1.5px solid ${staffId === s.id ? s.color : "transparent"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: s.id === "any" ? 16 : 13, fontWeight: 800, color: staffId === s.id ? s.color : "var(--cust-text-sub)" }}>
                  {s.initials}
                </div>
                <span style={{ color: staffId === s.id ? ACCENT : "var(--cust-text)", fontSize: 11.5, fontWeight: staffId === s.id ? 700 : 500 }}>{s.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <p style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 10px" }}>When?</p>
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 4 }}>
          {dayRows.map(d => {
            const isSelected = date === d.dateStr;
            return (
              <button key={d.dateStr} disabled={!d.open} onClick={() => { setDate(d.dateStr); setTime(null); }} style={{
                display: "flex", flexDirection: "column", alignItems: "center", gap: 5,
                padding: "10px 10px 8px", borderRadius: 12, flexShrink: 0, width: 56,
                border: `1.5px solid ${isSelected ? ACCENT : "var(--cust-input-border)"}`,
                background: isSelected ? ACCENT : !d.open ? "var(--cust-fill)" : "white",
                cursor: d.open ? "pointer" : "default", opacity: d.open ? 1 : 0.45,
              }}>
                <span style={{ color: isSelected ? "rgba(255,255,255,0.7)" : "var(--cust-text-sub)", fontSize: 10, fontWeight: 700, textTransform: "uppercase" }}>{d.label}</span>
                <span style={{ color: isSelected ? "white" : "var(--cust-text)", fontSize: 15, fontWeight: 800 }}>{d.day}</span>
              </button>
            );
          })}
        </div>
      </div>

      {date && (
        <div>
          <p style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", margin: "0 0 10px" }}>Available times</p>
          {loadingSlots ? (
            <p style={{ color: "var(--cust-text-faint)", fontSize: 13 }}>Checking availability…</p>
          ) : slots.length === 0 ? (
            <p style={{ color: "var(--cust-text-faint)", fontSize: 13 }}>No open times that day, try another date.</p>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8 }}>
              {slots.map(t => (
                <button key={t} onClick={() => setTime(t)} style={{
                  padding: "10px 6px", borderRadius: 10,
                  border: `1.5px solid ${time === t ? ACCENT : "var(--cust-input-border)"}`,
                  background: time === t ? ACCENT : "white",
                  color: time === t ? "white" : "var(--cust-text)",
                  fontSize: 12.5, fontWeight: time === t ? 700 : 500, cursor: "pointer",
                }}>
                  {fmtTime(t, tz)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <button disabled={!canContinue} onClick={onNext} style={{
        padding: "14px", borderRadius: 14, border: "none",
        background: canContinue ? ACCENT : "var(--cust-fill)",
        color: canContinue ? "white" : "var(--cust-text-faint)",
        fontSize: 15, fontWeight: 800, cursor: canContinue ? "pointer" : "default", letterSpacing: "-0.01em",
      }}>
        Continue →
      </button>
    </div>
  );
}

// ─── Step: account ──────────────────────────────────────────────────────────────

function AccountStep({ onBack, onAuthed }: { onBack: () => void; onAuthed: (c: Customer) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail]       = useState("");
  const [phone, setPhone]       = useState("");
  const [password, setPassword] = useState("");
  const [error, setError]       = useState<string | null>(null);
  const [loading, setLoading]   = useState(false);

  const inputStyle: React.CSSProperties = { width: "100%", padding: "11px 13px", borderRadius: 10, border: "1.5px solid var(--cust-input-border)", background: "var(--cust-card-bg)", color: "var(--cust-text)", fontSize: 14, outline: "none", boxSizing: "border-box", fontFamily: "inherit" };

  const submit = async () => {
    setLoading(true);
    setError(null);
    const res = mode === "login"
      ? await customerLogin({ email, password })
      : await customerSignup({ fullName, email, phone, password });
    setLoading(false);
    if (res.error) { setError(res.error); return; }
    onAuthed({ fullName: mode === "login" ? email.split("@")[0] : fullName, email });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <button onClick={onBack} style={{ background: "none", border: "none", display: "flex", alignItems: "center", gap: 6, color: ACCENT, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>
      <div>
        <h2 style={{ color: "var(--cust-text)", fontSize: 20, fontWeight: 800, margin: "0 0 2px" }}>{mode === "login" ? "Sign in to book" : "Create an account"}</h2>
        <p style={{ color: "var(--cust-text-sub)", fontSize: 14, margin: 0 }}>Your time slot is held while you do this.</p>
      </div>

      {error && <div style={{ padding: "10px 13px", borderRadius: 10, background: "rgb(220,38,38)", border: "1px solid rgb(220,38,38)", color: "white", fontSize: 12.5 }}>{error}</div>}

      {mode === "signup" && (
        <div>
          <label style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Full name</label>
          <input value={fullName} onChange={e => setFullName(e.target.value)} style={inputStyle} />
        </div>
      )}
      <div>
        <label style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Email</label>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} style={inputStyle} />
      </div>
      {mode === "signup" && (
        <div>
          <label style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Phone (optional)</label>
          <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} style={inputStyle} />
        </div>
      )}
      <div>
        <label style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Password</label>
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} style={inputStyle} />
      </div>

      <button onClick={submit} disabled={loading} style={{ padding: "14px", borderRadius: 14, border: "none", background: ACCENT, color: "white", fontSize: 15, fontWeight: 800, cursor: loading ? "default" : "pointer", opacity: loading ? 0.6 : 1 }}>
        {loading ? "Please wait…" : mode === "login" ? "Sign in & continue" : "Create account & continue"}
      </button>

      <button onClick={() => { setMode(m => m === "login" ? "signup" : "login"); setError(null); }} style={{ background: "none", border: "none", color: "var(--cust-text-sub)", fontSize: 13, cursor: "pointer", textAlign: "center" }}>
        {mode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}
      </button>
    </div>
  );
}

// ─── Step: confirm ──────────────────────────────────────────────────────────────

function ConfirmStep({ shopId, tz, service, staffName, time, customer, notes, setNotes, mobile, address, setAddress, postal, setPostal, error, submitting, stripeConnected, policyLine, onBack, onConfirm }: {
  shopId: string; tz: string; service: Service; staffName: string; time: string; customer: Customer;
  notes: string; setNotes: (v: string) => void;
  mobile: { enabled: boolean; fee: number }; address: string; setAddress: (v: string) => void; postal: string; setPostal: (v: string) => void;
  error: string | null; submitting: boolean; stripeConnected: boolean; policyLine: string;
  onBack: () => void; onConfirm: () => void;
}) {
  const [today, setToday] = useState<{ kind: "deposit" | "full" | "none"; amount: number } | null>(null);
  useEffect(() => {
    if (!stripeConnected) return;
    let off = false;
    getPaymentPreview({ shopId, serviceId: service.id }).then((r) => { if (!off) setToday(r); }).catch(() => {});
    return () => { off = true; };
  }, [stripeConnected, shopId, service.id]);
  const paysNow = stripeConnected && today?.kind !== "none";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <button onClick={onBack} style={{ background: "none", border: "none", display: "flex", alignItems: "center", gap: 6, color: ACCENT, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>
      <div>
        <h2 style={{ color: "var(--cust-text)", fontSize: 20, fontWeight: 800, margin: "0 0 2px" }}>Confirm booking</h2>
        <p style={{ color: "var(--cust-text-sub)", fontSize: 14, margin: 0 }}>Booking as {customer.fullName} ({customer.email})</p>
      </div>

      <div style={{ background: "var(--cust-fill)", border: "1px solid var(--cust-card-border)", borderRadius: 14, padding: "16px 18px" }}>
        {[
          { label: "Service", value: service.name },
          { label: "With", value: staffName },
          { label: "When", value: fmtTime(time, tz) },
          { label: "Total", value: `C$${service.price}`, bold: true },
        ].map((r, i) => (
          <div key={i} style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
            <span style={{ color: "var(--cust-text-sub)", fontSize: 13 }}>{r.label}</span>
            <span style={{ color: "var(--cust-text)", fontSize: 13, fontWeight: r.bold ? 800 : 500 }}>{r.value}</span>
          </div>
        ))}
      </div>

      {mobile.enabled && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 600 }}>Your address (we come to you)</label>
          <input value={address} onChange={e => setAddress(e.target.value)} placeholder="Street address" autoComplete="street-address" style={{ width: "100%", padding: "11px 13px", borderRadius: 10, border: "1.5px solid var(--cust-input-border)", background: "var(--cust-card-bg)", color: "var(--cust-text)", fontSize: 14, outline: "none", boxSizing: "border-box" as const, fontFamily: "inherit" }} />
          <input value={postal} onChange={e => setPostal(e.target.value)} placeholder="Postal code" autoComplete="postal-code" style={{ width: "100%", padding: "11px 13px", borderRadius: 10, border: "1.5px solid var(--cust-input-border)", background: "var(--cust-card-bg)", color: "var(--cust-text)", fontSize: 14, outline: "none", boxSizing: "border-box" as const, fontFamily: "inherit" }} />
          {mobile.fee > 0 && <p style={{ color: "var(--cust-text-sub)", fontSize: 12.5, margin: 0 }}>Travel fee: ${mobile.fee.toFixed(2)}, added to your total.</p>}
        </div>
      )}
      <div>
        <label style={{ color: "var(--cust-text-sub)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Notes for the shop (optional)</label>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} style={{ width: "100%", padding: "11px 13px", borderRadius: 10, border: "1.5px solid var(--cust-input-border)", background: "var(--cust-card-bg)", color: "var(--cust-text)", fontSize: 14, outline: "none", boxSizing: "border-box", fontFamily: "inherit", resize: "vertical" }} />
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "10px", background: "var(--cust-fill)", borderRadius: 10 }}>
        <span style={{ color: "var(--cust-text-sub)", fontSize: 12 }}>
          {!stripeConnected ? "No payment required, the shop will confirm your booking."
            : today?.kind === "deposit" ? `A C$${today.amount.toFixed(2)} deposit is due on the next step. You pay the rest at your visit.`
            : today?.kind === "none" ? "Nothing to pay today. You pay at your visit."
            : "You'll pay on the next step."}
        </span>
      </div>

      <p style={{ color: "var(--cust-text-sub)", fontSize: 12.5, margin: 0, lineHeight: 1.5 }}>{policyLine}{stripeConnected ? " By booking you agree your saved card can be charged these fees." : ""}</p>
      {error && <div style={{ padding: "10px 13px", borderRadius: 10, background: "rgb(220,38,38)", border: "1px solid rgb(220,38,38)", color: "white", fontSize: 12.5 }}>{error}</div>}

      <button onClick={onConfirm} disabled={submitting} style={{
        padding: "15px", borderRadius: 14, border: "none", background: ACCENT, color: "white",
        fontSize: 15, fontWeight: 800, cursor: submitting ? "default" : "pointer",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: submitting ? 0.6 : 1,
      }}>
        {submitting ? "Booking…" : paysNow ? "Continue to payment" : "Request booking"}
      </button>
    </div>
  );
}

// ─── Step: pay ───────────────────────────────────────────────────────────────────

function PayStep({ service, appointmentId, savedCards, initialClientSecret, initialError, onBack, onPaid }: {
  service: Service; appointmentId: string | null; savedCards: SavedCard[];
  initialClientSecret: string | null; initialError: string | null;
  onBack: () => void; onPaid: () => void;
}) {
  const [mode, setMode] = useState<"select" | "new">(savedCards.length ? "select" : "new");
  const [clientSecret, setClientSecret] = useState<string | null>(initialClientSecret);
  const [loadingIntent, setLoadingIntent] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [amountDue, setAmountDue] = useState<{ amount: number; taxLabel: string; deposit: boolean } | null>(null);

  useEffect(() => {
    if (!appointmentId) return;
    let cancelled = false;
    getAmountDue({ appointmentId }).then(res => {
      if (cancelled || res.amount == null) return;
      const taxLabel = res.tax?.lines.length ? res.tax.lines.map(l => `${l.label} C$${l.amount.toFixed(2)}`).join(" + ") : "";
      setAmountDue({ amount: res.amount, taxLabel, deposit: res.kind === "deposit" });
    });
    return () => { cancelled = true; };
  }, [appointmentId]);

  const startNewCard = async () => {
    setMode("new");
    setError(null);
    if (clientSecret || !appointmentId) return;
    setLoadingIntent(true);
    const setup = await startNewCardSetup({ appointmentId });
    setLoadingIntent(false);
    if (setup.error || !setup.clientSecret) { setError(setup.error ?? "Couldn't start payment"); return; }
    setClientSecret(setup.clientSecret);
  };

  const payWithCard = async (paymentMethodId: string) => {
    if (!appointmentId) return;
    setPayingId(paymentMethodId);
    setError(null);
    const res = await payWithSavedCard({ appointmentId, paymentMethodId });
    if (res.success) { onPaid(); return; }
    if (res.requiresActionClientSecret && res.stripeAccount) {
      const confirmError = await confirmOnShopAccount(res.requiresActionClientSecret, res.stripeAccount);
      if (!confirmError) await recordApprovedPayment({ appointmentId, clientSecret: res.requiresActionClientSecret });
      setPayingId(null);
      if (confirmError) { setError(confirmError); return; }
      onPaid();
      return;
    }
    setPayingId(null);
    setError(res.error ?? "Payment failed");
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <button onClick={onBack} style={{ background: "none", border: "none", display: "flex", alignItems: "center", gap: 6, color: ACCENT, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0 }}>
        <ChevronLeft size={16} /> Back
      </button>
      <div>
        <h2 style={{ color: "var(--cust-text)", fontSize: 20, fontWeight: 800, margin: "0 0 2px" }}>{amountDue?.deposit ? "Pay your deposit" : "Pay for your booking"}</h2>
        <p style={{ color: "var(--cust-text-sub)", fontSize: 14, margin: 0 }}>
          {service.name} · {amountDue ? `C$${amountDue.amount.toFixed(2)}` : `C$${service.price}`}
        </p>
        {amountDue?.deposit && <p style={{ color: "var(--cust-text-faint)", fontSize: 12.5, margin: "2px 0 0" }}>This comes off your bill. You pay the rest at your visit.</p>}
        {amountDue?.taxLabel && <p style={{ color: "var(--cust-text-faint)", fontSize: 12.5, margin: "2px 0 0" }}>Includes {amountDue.taxLabel}</p>}
      </div>

      {error && (
        <div style={{ padding: "10px 13px", borderRadius: 10, background: "rgb(220,38,38)", border: "1px solid rgb(220,38,38)", color: "white", fontSize: 12.5 }}>
          {error}. Your booking was still created and is waiting for the shop to confirm; you can pay later or contact them directly.
        </div>
      )}

      {mode === "select" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {savedCards.map(c => (
            <button key={c.id} onClick={() => payWithCard(c.id)} disabled={payingId !== null} style={{
              display: "flex", alignItems: "center", gap: 10, padding: "14px 16px", borderRadius: 14,
              border: `1.5px solid ${c.isDefault ? ACCENT : "var(--cust-input-border)"}`, background: "var(--cust-card-bg)",
              color: "var(--cust-text)", fontSize: 14, fontWeight: 700, cursor: payingId ? "default" : "pointer", textAlign: "left",
              opacity: payingId && payingId !== c.id ? 0.5 : 1,
            }}>
              <Lock size={15} color={ACCENT} />
              <span style={{ flex: 1, textTransform: "capitalize" }}>{c.brand} •••• {c.last4}</span>
              <span style={{ fontSize: 12.5, color: ACCENT }}>{payingId === c.id ? "Processing…" : "Pay now"}</span>
            </button>
          ))}
          <button onClick={startNewCard} style={{ background: "none", border: "none", color: "var(--cust-text-sub)", fontSize: 12.5, fontWeight: 600, cursor: "pointer", padding: "4px 0", textAlign: "left" }}>
            Use a different card
          </button>
        </div>
      )}

      {mode === "new" && loadingIntent && (
        <p style={{ color: "var(--cust-text-faint)", fontSize: 13 }}>Setting up payment…</p>
      )}

      {mode === "new" && !loadingIntent && clientSecret && stripePromise && (
        <Elements stripe={stripePromise} options={{ clientSecret }}>
          <PayForm appointmentId={appointmentId} onPaid={onPaid} />
        </Elements>
      )}

      {mode === "new" && !loadingIntent && clientSecret && !stripePromise && (
        <div style={{ padding: "10px 13px", borderRadius: 10, background: "rgb(220,38,38)", border: "1px solid rgb(220,38,38)", color: "white", fontSize: 12.5 }}>
          Payments aren&apos;t configured on this deployment (missing publishable key). Your booking was still created.
        </div>
      )}
    </div>
  );
}

function PayForm({ appointmentId, onPaid }: { appointmentId: string | null; onPaid: () => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements || !appointmentId) return;
    setSubmitting(true);
    setError(null);
    // Save the card first, then charge it on the shop's own account.
    const { error: setupError, setupIntent } = await stripe.confirmSetup({ elements, redirect: "if_required" });
    if (setupError || !setupIntent?.payment_method) {
      setSubmitting(false);
      setError(setupError?.message ?? "Couldn't save your card");
      return;
    }
    const paymentMethodId = typeof setupIntent.payment_method === "string" ? setupIntent.payment_method : setupIntent.payment_method.id;
    const res = await payWithSavedCard({ appointmentId, paymentMethodId });
    if (res.requiresActionClientSecret && res.stripeAccount) {
      const confirmError = await confirmOnShopAccount(res.requiresActionClientSecret, res.stripeAccount);
      if (!confirmError) await recordApprovedPayment({ appointmentId, clientSecret: res.requiresActionClientSecret });
      setSubmitting(false);
      if (confirmError) { setError(confirmError); return; }
      onPaid();
      return;
    }
    setSubmitting(false);
    if (!res.success) { setError(res.error ?? "Payment failed"); return; }
    onPaid();
  };

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PaymentElement />
      {error && <p style={{ color: "rgb(185,28,28)", fontSize: 12.5, margin: 0 }}>{error}</p>}
      <button type="submit" disabled={!stripe || submitting} style={{
        padding: "15px", borderRadius: 14, border: "none", background: ACCENT, color: "white",
        fontSize: 15, fontWeight: 800, cursor: submitting ? "default" : "pointer",
        display: "flex", alignItems: "center", justifyContent: "center", gap: 8, opacity: submitting ? 0.6 : 1,
      }}>
        <Lock size={15} /> {submitting ? "Processing…" : "Pay now"}
      </button>
    </form>
  );
}

// ─── Step: done ──────────────────────────────────────────────────────────────────

function DoneStep({ service, time, shop, appointmentId, discount, referralsOn, onDone }: { service: Service; time: string; shop: Shop; appointmentId: string | null; discount: number; referralsOn: boolean; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const [referral, setReferral] = useState<{ url: string; reward: number } | null>(null);
  const [refCopied, setRefCopied] = useState(false);
  useEffect(() => {
    if (referralsOn) getMyReferralLink(shop.id).then(setReferral).catch(() => setReferral(null));
  }, [referralsOn, shop.id]);
  const address = [shop.streetAddress, shop.city, shop.province].filter(Boolean).join(", ");
  const mapsUrl = address ? `https://maps.google.com/?q=${encodeURIComponent(address)}` : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 20, textAlign: "center", padding: "20px 0" }}>
      <div style={{ width: 80, height: 80, borderRadius: "50%", background: "rgba(52,211,153,0.12)", border: "2px solid rgba(52,211,153,0.3)", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <CheckCircle2 size={40} color="rgb(5,150,105)" strokeWidth={1.5} />
      </div>
      <div>
        <h2 style={{ color: "var(--cust-text)", fontSize: 24, fontWeight: 800, margin: "0 0 6px", letterSpacing: "-0.02em" }}>Booking requested!</h2>
        <p style={{ color: "var(--cust-text-sub)", fontSize: 14, margin: 0 }}>A confirmation has been sent to your email. {shop.name} will confirm shortly.</p>
      </div>

      <div style={{ width: "100%", background: "var(--cust-card-bg)", border: "1px solid var(--cust-input-border)", borderRadius: 18, overflow: "hidden", boxShadow: "0 2px 16px rgba(0,0,0,0.08)" }}>
        <div style={{ background: ACCENT, padding: "20px 22px", textAlign: "left" }}>
          <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", margin: "0 0 4px" }}>Booking requested</p>
          <p style={{ color: "white", fontSize: 20, fontWeight: 800, margin: 0 }}>{service.name}</p>
        </div>
        <div style={{ padding: "18px 22px", display: "flex", flexDirection: "column", gap: 8, textAlign: "left" }}>
          <p style={{ color: "var(--cust-text)", fontSize: 13, fontWeight: 600, margin: 0 }}>{fmtTime(time, shop.tz)}</p>
          <p style={{ color: "var(--cust-text-sub)", fontSize: 12.5, margin: 0 }}>{fmtDuration(service.duration_minutes)} · C${(Number(service.price) - discount).toFixed(2).replace(/\.00$/, "")}{discount > 0 ? ` (C$${discount} referral discount)` : ""}</p>
          {address && (
            <a href={mapsUrl!} target="_blank" rel="noopener noreferrer" style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--cust-text-sub)", fontSize: 12.5, textDecoration: "none", marginTop: 2 }}>
              <MapPin size={12} /> {address}
            </a>
          )}
        </div>
        {appointmentId && (
          <div style={{ padding: "10px 22px", borderTop: "1px solid var(--cust-input-border)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ color: "var(--cust-text-sub)", fontSize: 11 }}>Booking ID: {appointmentId.slice(0, 8).toUpperCase()}</span>
            <button
              onClick={() => { navigator.clipboard.writeText(appointmentId); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
              style={{ background: "none", border: "none", color: "var(--cust-text-sub)", cursor: "pointer", display: "flex", alignItems: "center", gap: 4, fontSize: 11, padding: 0 }}
            >
              {copied ? <><Check size={12} color="rgb(5,150,105)" /> Copied</> : <><Copy size={12} /> Copy</>}
            </button>
          </div>
        )}
      </div>

      {referral && (
        <div style={{ width: "100%", boxSizing: "border-box", background: "var(--cust-card-bg)", border: "1px solid var(--cust-input-border)", borderRadius: 18, padding: "18px 20px", textAlign: "left", display: "flex", flexDirection: "column", gap: 10 }}>
          <p style={{ color: "var(--cust-text)", fontSize: 15, fontWeight: 800, margin: 0 }}>Give a friend C${referral.reward} off</p>
          <p style={{ color: "var(--cust-text-sub)", fontSize: 12.5, margin: 0 }}>Share your link. When they visit {shop.name} for the first time, you get C${referral.reward} off your next booking too.</p>
          <div style={{ display: "flex", gap: 8 }}>
            <input readOnly value={referral.url} onFocus={e => e.currentTarget.select()} aria-label="Your referral link" style={{ flex: 1, minWidth: 0, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--cust-input-border)", background: "var(--cust-input-bg, transparent)", color: "var(--cust-text)", fontSize: 12.5 }} />
            <button
              onClick={() => { navigator.clipboard.writeText(referral.url).then(() => { setRefCopied(true); setTimeout(() => setRefCopied(false), 1500); }).catch(() => {}); }}
              style={{ padding: "10px 14px", borderRadius: 10, border: "none", background: ACCENT, color: "white", fontSize: 12.5, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}
            >
              {refCopied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
            </button>
          </div>
        </div>
      )}

      <Link href="/customer/account" style={{ width: "100%", boxSizing: "border-box", padding: "13px", borderRadius: 12, border: "1.5px solid var(--cust-input-border)", background: "var(--cust-card-bg)", color: "var(--cust-text)", fontSize: 13.5, fontWeight: 700, textDecoration: "none", textAlign: "center", display: "block" }}>
        View my bookings
      </Link>

      <button onClick={onDone} style={{ background: "none", border: "none", color: ACCENT, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
        Book another service
      </button>
    </div>
  );
}
