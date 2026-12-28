"use client";

import { useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Copy, Check, Link2, Bell, CreditCard, Shield, Building2,
  Wallet, Clock, Receipt, Zap, Camera,
  CalendarCheck,
} from "lucide-react";
import { updateBusinessHours, startStripeOnboarding, startCheckout, confirmPlanChange, openBillingPortal, setFlowEnabled, updateNotificationPrefs, updateTaxSettings, updateBusinessProfile, updateShopImage, type BusinessHourRow, type BillingStatus, type BusinessProfile, type FlowKey, type NotificationPrefs } from "./actions";
import { FOUNDERS_PRICES, PLANS, NO_MARKETPLACE_FEE_NOTE, type BillingInterval } from "@/lib/plans";
import type { PlanChange } from "@/lib/billing/subscription";
import { PROVINCES, computeTax, describeRates, getProvince, type ShopTaxSettings } from "@/lib/tax";
import { deepen } from "@/lib/dashboard/deepen";
import { DASH_ROWS, SmartDefaultRow } from "@/components/SmartDefaultRow";
import { ActivityLink, BookingsSettings, ClientMessages, PaymentsSettings, type SmartSettingsData } from "./SmartSettings";

// Plain link (not next/link): it downloads a file.
const EXPORT_HREF = "/api/account/export";

function redirectTo(url: string) {
  window.location.href = url;
}

// ─── Shared styles ────────────────────────────────────────────────────────────

const card: React.CSSProperties = {
  background: "var(--dsurface1)",
  border: "1px solid var(--dw07)",
  borderRadius: 16,
  padding: "22px 24px",
};

// ─── Tiny components ─────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p style={{ color: "var(--dw3)", fontSize: 10, fontWeight: 700, letterSpacing: "0.07em", textTransform: "uppercase", margin: "0 0 14px" }}>
      {children}
    </p>
  );
}

function Field({ label, value, onChange, type = "text", readOnly, placeholder, half }: {
  label: string; value: string; onChange?: (value: string) => void; type?: string; readOnly?: boolean; placeholder?: string; half?: boolean;
}) {
  const controlled = onChange !== undefined;
  return (
    <div style={{ flex: half ? "1 1 45%" : "1 1 100%" }}>
      <label style={{ color: "var(--dw38)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6, letterSpacing: "0.03em" }}>{label}</label>
      <input
        {...(controlled ? { value } : { defaultValue: value })}
        onChange={controlled ? (e => onChange(e.target.value)) : undefined}
        type={type}
        readOnly={readOnly}
        placeholder={placeholder}
        style={{
          width: "100%", background: readOnly ? "var(--dsurface1)" : "var(--dsurface3)",
          border: `1px solid ${readOnly ? "var(--dw05)" : "var(--dw09)"}`,
          borderRadius: 10, padding: "10px 13px",
          color: readOnly ? "var(--dw3)" : "var(--dtext)",
          fontSize: 13.5, outline: "none", boxSizing: "border-box",
          cursor: readOnly ? "default" : "text",
        }}
      />
    </div>
  );
}

function Toggle({ label, sub, on: displayActive, onToggle }: { label: string; sub: string; on: boolean; onToggle: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 0", borderBottom: "1px solid var(--dw04)" }}>
      <div>
        <p style={{ color: "var(--dtext)", fontSize: 13.5, fontWeight: 600, margin: "0 0 2px" }}>{label}</p>
        <p style={{ color: "var(--dw35)", fontSize: 12, margin: 0 }}>{sub}</p>
      </div>
      <button type="button" role="switch" aria-checked={displayActive} aria-label={label} onClick={onToggle} style={{
        width: 42, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
        background: displayActive ? "rgb(109,40,217)" : "var(--dw12)",
        position: "relative", transition: "background 0.2s", flexShrink: 0,
      }}>
        <span style={{ position: "absolute", top: 4, left: displayActive ? 20 : 4, width: 16, height: 16, borderRadius: "50%", background: "white", transition: "left 0.2s" }} />
      </button>
    </div>
  );
}

function SaveBar({ onSave, onDiscard, saving, saved, error }: {
  onSave?: () => void; onDiscard?: () => void; saving?: boolean; saved?: boolean; error?: string | null;
} = {}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
      {error && <span style={{ color: "var(--dred-text)", fontSize: 12.5 }}>{error}</span>}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {saved && <span style={{ color: "var(--dgreen-text)", fontSize: 12.5, fontWeight: 600 }}>Saved</span>}
        <button onClick={onDiscard} style={{ padding: "10px 20px", borderRadius: 10, background: "var(--dsurface3)", border: "1px solid var(--dw09)", color: "var(--dw45)", fontSize: 13, cursor: "pointer" }}>Discard</button>
        <button onClick={onSave} disabled={saving} style={{ padding: "10px 24px", borderRadius: 10, background: "rgb(109,40,217)", border: "none", color: "white", fontSize: 13, fontWeight: 700, cursor: saving ? "default" : "pointer", opacity: saving ? 0.6 : 1 }}>
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </div>
  );
}

// ─── Tab definitions ──────────────────────────────────────────────────────────

const TABS = [
  { label: "Business",      Icon: Building2  },
  { label: "Payments",      Icon: Wallet     },
  { label: "Bookings",      Icon: CalendarCheck },
  { label: "Hours",         Icon: Clock      },
  { label: "Tax & GST",     Icon: Receipt    },
  { label: "AutoPilot",     Icon: Zap        },
  { label: "Notifications", Icon: Bell       },
  { label: "Billing",       Icon: CreditCard },
] as const;

type TabLabel = typeof TABS[number]["label"];

// ─── AutoPilot flows data ─────────────────────────────────────────────────────

type Flow = {
  key: FlowKey; name: string; description: string;
  enabled: boolean; channel: string; delay: string;
};

// Timing matches src/lib/autopilot/engine.ts, which sends by text and email.
const INITIAL_FLOWS: Flow[] = [
  { key:"noshow",      name:"No-Show Recovery",         description:"Messages clients who missed a visit so they can rebook",      enabled:true,  channel:"Text and email", delay:"1 hour after the missed visit" },
  { key:"lastminute",  name:"Last-Minute Slot Filler",  description:"Offers a cancelled spot to clients who are due a visit",       enabled:false, channel:"Text and email", delay:"When a spot in the next 48 hours opens" },
  { key:"winback",     name:"30-Day Win-Back",          description:"Invites back clients who haven't visited in 30 days",          enabled:true,  channel:"Text and email", delay:"30 days after the last visit" },
  { key:"rebooking",   name:"Rebooking reminders",      description:"Nudges regulars when they're due, based on how often they come", enabled:true, channel:"Text and email", delay:"When a regular is due" },
  { key:"birthday",    name:"Birthday offer",           description:"Sends a birthday treat to clients with a birthday on file",    enabled:true,  channel:"Text and email", delay:"7 days before the birthday" },
  { key:"frontdesk",   name:"AI Front Desk",            description:"Answers client messages day and night, using your services, prices, hours and booking link", enabled:false, channel:"Text and DM",    delay:"Right away" },
];

// ─── Business hours ───────────────────────────────────────────────────────────

type HourRow = { weekday: number; label: string; open: boolean; start: string; end: string };

// Display order is Monday-first; `weekday` is the stored int (0=Sunday, matching the DB).
const DAY_LABELS: Array<{ weekday: number; label: string }> = [
  { weekday: 1, label: "Monday" },
  { weekday: 2, label: "Tuesday" },
  { weekday: 3, label: "Wednesday" },
  { weekday: 4, label: "Thursday" },
  { weekday: 5, label: "Friday" },
  { weekday: 6, label: "Saturday" },
  { weekday: 0, label: "Sunday" },
];

function buildHourRows(initial: BusinessHourRow[]): HourRow[] {
  return DAY_LABELS.map(({ weekday, label }) => {
    const existing = initial.find(r => r.weekday === weekday);
    return {
      weekday, label,
      open: existing?.open ?? weekday !== 0,
      start: existing?.start ?? "09:00",
      end: existing?.end ?? "18:00",
    };
  });
}

// ─── Page ─────────────────────────────────────────────────────────────────────

const STAFF_LIMIT: Record<string, string> = { starter: "Up to 2 staff", pro: "Up to 6 staff", pro_plus: "Unlimited staff", enterprise: "Unlimited staff, 3+ locations" };

export function SettingsClient({ shopId, initialBusinessHours, initialStripeConnected, initialBookingUrl, initialBilling, initialFlowFlags, initialNotificationPrefs, initialTax, initialBusinessProfile, initialProfileImageUrl, initialCoverImageUrl, twilioConfigured, smart, flowPreviews }: { shopId: string | null; initialBusinessHours: BusinessHourRow[]; initialStripeConnected: boolean; initialBookingUrl: string | null; initialBilling: BillingStatus | null; initialFlowFlags: Record<FlowKey, boolean>; initialNotificationPrefs: NotificationPrefs; initialTax: ShopTaxSettings & { taxNumber: string }; initialBusinessProfile: BusinessProfile; initialProfileImageUrl: string | null; initialCoverImageUrl: string | null; twilioConfigured: boolean; smart: SmartSettingsData | null; flowPreviews: Partial<Record<FlowKey, string>> }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Links in emails and the app use any letter case (?tab=billing).
  const tabParam = searchParams.get("tab")?.toLowerCase();
  const [tab, setTab]         = useState<TabLabel>(TABS.find(t => t.label.toLowerCase() === tabParam)?.label ?? "Business");
  const [copied, setCopied]   = useState(false);
  const [profile, setProfile] = useState<BusinessProfile>(initialBusinessProfile);
  const [bookingUrl, setBookingUrl] = useState(initialBookingUrl);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved]   = useState(false);
  const [profileError, setProfileError]   = useState<string | null>(null);
  const [profileImageUrl, setProfileImageUrl] = useState(initialProfileImageUrl);
  const [coverImageUrl, setCoverImageUrl]     = useState(initialCoverImageUrl);
  const [uploadingProfile, setUploadingProfile] = useState(false);
  const [uploadingCover, setUploadingCover]     = useState(false);
  const [imageError, setImageError]             = useState<string | null>(null);
  const profileFileRef = useRef<HTMLInputElement>(null);
  const coverFileRef   = useRef<HTMLInputElement>(null);
  const [flows, setFlows]     = useState<Flow[]>(() => INITIAL_FLOWS.map(f => ({ ...f, enabled: initialFlowFlags[f.key] })));
  const [flowSaving, setFlowSaving] = useState<FlowKey | null>(null);
  const [flowError, setFlowError] = useState<{ key: FlowKey; msg: string } | null>(null);
  const [hours, setHours]     = useState<HourRow[]>(() => buildHourRows(initialBusinessHours));
  const [savingHours, setSavingHours] = useState(false);
  const [hoursSaved, setHoursSaved]   = useState(false);
  const [tax, setTax]                 = useState(initialTax);
  const taxProvince = getProvince(tax.provinceCode);
  const taxPreview = computeTax(tax, [{ amount: 120, kind: "service" }]);
  const [savingTax, setSavingTax]     = useState(false);
  const [taxSaved, setTaxSaved]       = useState(false);
  const [taxError, setTaxError]       = useState<string | null>(null);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(initialNotificationPrefs);
  const [savingNotifications, setSavingNotifications] = useState(false);
  const [notificationsSaved, setNotificationsSaved]   = useState(false);
  const [connectingStripe, setConnectingStripe] = useState(false);
  const [stripeError, setStripeError]           = useState<string | null>(null);
  const [billingInterval, setBillingInterval]   = useState<BillingInterval>(initialBilling?.billingInterval ?? "monthly");
  const [pendingPlanKey, setPendingPlanKey]     = useState<string | null>(null);
  const [billingError, setBillingError]         = useState<string | null>(null);
  const [portalLoading, setPortalLoading]       = useState(false);
  const [planChange, setPlanChange]             = useState<PlanChange | null>(null);

  const currentPlan = PLANS.find(p => p.key === initialBilling?.plan) ?? PLANS[0];

  const selectPlan = async (planKey: string, claimFounders: boolean) => {
    setBillingError(null);
    if (planKey === "enterprise") {
      redirectTo("mailto:sales@flatpurse.com?subject=Enterprise%20plan");
      return;
    }
    setPlanChange(null);
    setPendingPlanKey(planKey);
    const res = await startCheckout({ planKey: planKey as "starter" | "pro" | "pro_plus", interval: billingInterval, claimFounders });
    if (res.error) {
      setBillingError(res.error);
      setPendingPlanKey(null);
      return;
    }
    if (res.change) { setPlanChange(res.change); setPendingPlanKey(null); return; }
    if (res.url) redirectTo(res.url);
  };

  const agreePlanChange = async () => {
    if (!planChange) return;
    setBillingError(null);
    setPendingPlanKey(planChange.plan);
    const res = await confirmPlanChange({ plan: planChange.plan, interval: planChange.interval, today: planChange.today, at: planChange.at });
    if (res.error) { setBillingError(res.error); setPlanChange(null); setPendingPlanKey(null); return; }
    redirectTo("/dashboard/settings?tab=Billing&changed=1");
  };

  const manageBilling = async () => {
    setPortalLoading(true);
    setBillingError(null);
    const res = await openBillingPortal();
    if (res.error) {
      setBillingError(res.error);
      setPortalLoading(false);
      return;
    }
    if (res.url) window.location.href = res.url;
  };

  const connectStripe = async () => {
    setConnectingStripe(true);
    setStripeError(null);
    const res = await startStripeOnboarding();
    if (res.error) {
      setStripeError(res.error);
      setConnectingStripe(false);
      return;
    }
    if (res.url) window.location.href = res.url;
  };

  const saveBusinessProfile = async () => {
    setSavingProfile(true);
    setProfileSaved(false);
    setProfileError(null);
    try {
      const result = await updateBusinessProfile(profile);
      if (result.error) {
        setProfileError(result.error);
        return;
      }
      // Use the server's canonical (lowercased) handle, not whatever
      // casing was typed — this is what's actually saved in the database,
      // and /book/[handle] lookups are case-sensitive.
      if (result.handle) {
        setProfile(p => ({ ...p, handle: result.handle! }));
        if (bookingUrl) setBookingUrl(bookingUrl.replace(/\/book\/[^/]+$/, `/book/${result.handle}`));
      }
      setProfileSaved(true);
      router.refresh();
      setTimeout(() => setProfileSaved(false), 2500);
    } finally {
      setSavingProfile(false);
    }
  };

  const discardBusinessProfile = () => {
    setProfile(initialBusinessProfile);
    setProfileError(null);
  };

  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

  // Phone/Mac photos are often HEIC (the storage bucket only accepts
  // png/jpeg/webp/gif) or several MB (Vercel rejects request bodies over
  // ~4.5MB before the server action even runs). Re-encoding to a resized
  // JPEG in the browser fixes both; a format the browser itself can't decode
  // surfaces as a clear error instead of a silent failure.
  const prepareImage = async (file: File, kind: "profile" | "cover"): Promise<File> => {
    const maxSide = kind === "cover" ? 2000 : 800;
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error("This photo format isn't supported. Please use a JPG or PNG (on iPhone/Mac, export or screenshot the photo first).");
    }
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("Couldn't process this image, try a different one.");
    return new File([blob], `${kind}.jpg`, { type: "image/jpeg" });
  };

  const uploadImage = async (kind: "profile" | "cover", rawFile: File) => {
    setImageError(null);
    if (!shopId) {
      setImageError("Your shop isn't fully set up yet, refresh the page and try again.");
      return;
    }
    if (rawFile.type && !rawFile.type.startsWith("image/")) {
      setImageError("Please choose an image file");
      return;
    }

    const setUploading = kind === "profile" ? setUploadingProfile : setUploadingCover;
    setUploading(true);
    try {
      const file = await prepareImage(rawFile, kind);
      if (file.size > MAX_IMAGE_BYTES) {
        setImageError("Image must be under 5MB");
        return;
      }
      const formData = new FormData();
      formData.set("kind", kind);
      formData.set("file", file);
      const result = await updateShopImage(formData);
      if (result.error || !result.url) {
        setImageError(result.error ?? "Upload failed, try again.");
        return;
      }
      if (kind === "profile") setProfileImageUrl(result.url);
      else setCoverImageUrl(result.url);
    } catch (e) {
      setImageError(e instanceof Error ? e.message : "Upload failed, try again.");
    } finally {
      setUploading(false);
    }
  };

  const saveBusinessHours = async () => {
    setSavingHours(true);
    setHoursSaved(false);
    try {
      await updateBusinessHours(hours.map(({ weekday, open, start, end }) => ({ weekday, open, start, end })));
      setHoursSaved(true);
      router.refresh();
      setTimeout(() => setHoursSaved(false), 2500);
    } finally {
      setSavingHours(false);
    }
  };

  const bookingLinkDisplay = bookingUrl ? bookingUrl.replace(/^https?:\/\//, "") : null;

  const copyLink = () => {
    if (!bookingUrl) return;
    navigator.clipboard.writeText(bookingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const toggleFlow = (key: FlowKey) => {
    if (key === "frontdesk" && !twilioConfigured) return;
    const next = !flows.find(f => f.key === key)?.enabled;
    setFlows(f => f.map(fl => fl.key === key ? { ...fl, enabled: next } : fl));
    setFlowSaving(key);
    setFlowEnabled(key, next)
      .then(res => {
        if (res.error) {
          setFlows(f => f.map(fl => fl.key === key ? { ...fl, enabled: !next } : fl));
          setFlowError({ key, msg: res.error });
        } else setFlowError(null);
      })
      .finally(() => setFlowSaving(null));
  };

  const toggleHour = (idx: number) =>
    setHours(h => h.map((r, i) => i === idx ? { ...r, open: !r.open } : r));

  const saveTax = async () => {
    setSavingTax(true);
    setTaxSaved(false);
    setTaxError(null);
    try {
      const result = await updateTaxSettings(tax);
      if (result.error) {
        setTaxError(result.error);
        return;
      }
      setTaxSaved(true);
      setTimeout(() => setTaxSaved(false), 2500);
    } finally {
      setSavingTax(false);
    }
  };

  const discardTax = () => {
    setTax(initialTax);
    setTaxError(null);
  };

  const toggleNotification = (key: keyof NotificationPrefs) =>
    setNotificationPrefs(p => ({ ...p, [key]: !p[key] }));

  const saveNotifications = async () => {
    setSavingNotifications(true);
    try {
      const result = await updateNotificationPrefs(notificationPrefs);
      if (!result.error) {
        setNotificationsSaved(true);
        setTimeout(() => setNotificationsSaved(false), 2500);
      }
    } finally {
      setSavingNotifications(false);
    }
  };

  return (
    <div style={{ maxWidth: 800, margin: "0 auto", display: "flex", flexDirection: "column", gap: 22 }}>

      {/* Header */}
      <div>
        <h1 style={{ color: "var(--dtext)", fontSize: 22, fontWeight: 800, margin: "0 0 3px", letterSpacing: "-0.03em" }}>Settings</h1>
        <p style={{ color: "var(--dw35)", fontSize: 13, margin: 0 }}>Manage your business, services, and preferences</p>
      </div>

      {/* Tab bar */}
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {TABS.map(({ label, Icon }) => (
          <button
            key={label}
            onClick={() => setTab(label)}
            style={{
              display: "flex", alignItems: "center", gap: 6, padding: "8px 15px",
              borderRadius: 10, border: `1px solid ${tab === label ? "var(--dsel-border-l, rgba(139,92,246,0.4))" : "var(--dw08)"}`,
              cursor: "pointer", fontSize: 12.5, fontWeight: tab === label ? 700 : 500,
              background: tab === label ? "var(--dsel-bg-l, rgba(109,40,217,0.15))" : "var(--dw03)",
              color: tab === label ? "var(--dsel-text-l, var(--dpurple-text))" : "var(--dw4)",
              transition: "all 0.15s",
            }}
          >
            <Icon size={13} strokeWidth={tab === label ? 2.2 : 1.7} />
            {label}
          </button>
        ))}
      </div>

      {/* ── Business ── */}
      {tab === "Business" && (
        <>
          <div style={card}>
            <SectionLabel>Photos</SectionLabel>
            <p style={{ color: "var(--dw4)", fontSize: 12.5, margin: "0 0 14px" }}>Shown at the top of your public booking page.</p>
            <div style={{ position: "relative", borderRadius: 14, overflow: "hidden", height: 140, background: coverImageUrl ? "var(--dsurface3)" : "rgb(88,28,218)" }}>
              {coverImageUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- user-uploaded remote URL, not a static asset next/image can optimize without extra config
                <img src={coverImageUrl} alt="Cover" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
              )}
              <button onClick={() => coverFileRef.current?.click()} disabled={uploadingCover} style={{
                position: "absolute", bottom: 10, right: 10, display: "flex", alignItems: "center", gap: 6,
                padding: "7px 13px", borderRadius: 9, background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.2)",
                color: "white", fontSize: 12, fontWeight: 700, cursor: uploadingCover ? "default" : "pointer", backdropFilter: "blur(4px)",
              }}>
                <Camera size={13} /> {uploadingCover ? "Uploading…" : coverImageUrl ? "Change cover" : "Add cover photo"}
              </button>
              <input ref={coverFileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={e => { const f = e.target.files?.[0]; if (f) uploadImage("cover", f); e.target.value = ""; }} />
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: -32, marginLeft: 20, position: "relative" }}>
              <div style={{
                width: 72, height: 72, borderRadius: "50%", border: "3px solid var(--dsurface1)", overflow: "hidden", flexShrink: 0,
                background: profileImageUrl ? "var(--dsurface3)" : "rgb(109,40,217)",
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                {profileImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- user-uploaded remote URL, not a static asset next/image can optimize without extra config
                  <img src={profileImageUrl} alt="Profile" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                ) : (
                  <span style={{ color: "white", fontSize: 22, fontWeight: 800 }}>
                    {(profile.name || "?").trim().split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase()}
                  </span>
                )}
              </div>
              <div style={{ paddingTop: 20 }}>
                <button onClick={() => profileFileRef.current?.click()} disabled={uploadingProfile} style={{
                  display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 9,
                  background: "var(--dsurface3)", border: "1px solid var(--dw1)", color: "var(--dw65)",
                  fontSize: 12.5, fontWeight: 700, cursor: uploadingProfile ? "default" : "pointer",
                }}>
                  <Camera size={13} /> {uploadingProfile ? "Uploading…" : profileImageUrl ? "Change photo" : "Add profile photo"}
                </button>
                <input ref={profileFileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={e => { const f = e.target.files?.[0]; if (f) uploadImage("profile", f); e.target.value = ""; }} />
              </div>
            </div>
            {imageError && <p style={{ color: "var(--dred-text)", fontSize: 12, margin: "10px 0 0" }}>{imageError}</p>}
          </div>

          <div style={card}>
            <SectionLabel>Business profile</SectionLabel>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                <Field label="Business name" value={profile.name} onChange={v => setProfile(p => ({ ...p, name: v }))} half />
                <Field label="Handle (booking URL)" value={profile.handle} onChange={v => setProfile(p => ({ ...p, handle: v }))} placeholder="e.g. ffp" half />
              </div>
              <Field label="Business type" value={profile.businessType} onChange={v => setProfile(p => ({ ...p, businessType: v }))} />
              <div>
                <label style={{ color: "var(--dw38)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>About / Bio</label>
                <textarea
                  value={profile.bio}
                  onChange={e => setProfile(p => ({ ...p, bio: e.target.value }))}
                  rows={3}
                  style={{ width: "100%", background: "var(--dsurface3)", border: "1px solid var(--dw09)", borderRadius: 10, padding: "10px 13px", color: "var(--dtext)", fontSize: 13, outline: "none", resize: "vertical", boxSizing: "border-box", fontFamily: "inherit", lineHeight: 1.5 }}
                />
              </div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                <Field label="City" value={profile.city} onChange={v => setProfile(p => ({ ...p, city: v }))} half />
                <Field label="Province" value={profile.province} onChange={v => setProfile(p => ({ ...p, province: v }))} half />
              </div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                <Field label="Postal code" value={profile.postalCode} onChange={v => setProfile(p => ({ ...p, postalCode: v }))} half />
                <Field label="Phone number" value={profile.phone} onChange={v => setProfile(p => ({ ...p, phone: v }))} type="tel" half />
              </div>
            </div>
          </div>

          <div style={card}>
            <SectionLabel>Booking link</SectionLabel>
            <p style={{ color: "var(--dw4)", fontSize: 13, margin: "0 0 14px" }}>Share this with clients so they can self-book anytime.</p>
            {bookingLinkDisplay ? (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 200px", display: "flex", alignItems: "center", gap: 8, background: "var(--dsurface2)", border: "1px solid var(--dw08)", borderRadius: 10, padding: "10px 13px", minWidth: 0 }}>
                  <Link2 size={13} color="var(--dw3)" style={{ flexShrink: 0 }} />
                  <span style={{ color: "var(--dw5)", fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{bookingLinkDisplay}</span>
                </div>
                <a href={bookingUrl!} target="_blank" rel="noopener noreferrer" style={{
                  display: "flex", alignItems: "center", gap: 6, padding: "10px 16px",
                  borderRadius: 10, fontSize: 13, whiteSpace: "nowrap", textDecoration: "none",
                  background: "var(--dsurface3)", border: "1px solid var(--dw1)", color: "var(--dw65)",
                }}>
                  Preview
                </a>
                <button onClick={copyLink} style={{
                  display: "flex", alignItems: "center", gap: 6, padding: "10px 16px",
                  borderRadius: 10, cursor: "pointer", fontSize: 13, transition: "all 0.2s", whiteSpace: "nowrap",
                  background: copied ? "rgba(52,211,153,0.12)" : "var(--dw06)",
                  border: `1px solid ${copied ? "rgba(52,211,153,0.3)" : "var(--dw1)"}`,
                  color: copied ? "var(--dgreen-text)" : "var(--dw5)",
                }}>
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? "Copied!" : "Copy link"}
                </button>
              </div>
            ) : (
              <p style={{ color: "rgba(248,113,113,0.8)", fontSize: 12.5, margin: 0 }}>
                No handle set for your shop yet, contact support to get your booking page activated.
              </p>
            )}
          </div>

          <SaveBar onSave={saveBusinessProfile} onDiscard={discardBusinessProfile} saving={savingProfile} saved={profileSaved} error={profileError} />
        </>
      )}

      {/* ── Payments ── */}
      {tab === "Payments" && (
        <>
          <div style={{ ...card, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
            <div>
              <p style={{ color: "var(--dtext)", fontSize: 13.5, fontWeight: 700, margin: "0 0 2px" }}>Manage your services</p>
              <p style={{ color: "var(--dw35)", fontSize: 12, margin: 0 }}>Add, price, and publish services from the Services page: that&apos;s what your booking page pulls from.</p>
            </div>
            <Link href="/dashboard/services" style={{ display: "flex", alignItems: "center", gap: 6, padding: "9px 16px", borderRadius: 10, background: "rgb(109,40,217)", color: "white", fontSize: 12.5, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap", flexShrink: 0 }}>
              Go to Services
            </Link>
          </div>

          <div style={card}>
            <SectionLabel>Stripe payments</SectionLabel>
            {initialStripeConnected ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 0" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "rgb(52,211,153)", flexShrink: 0 }} />
                <div>
                  <p style={{ color: "var(--dtext)", fontSize: 13.5, fontWeight: 700, margin: "0 0 2px" }}>Connected</p>
                  <p style={{ color: "var(--dw35)", fontSize: 12, margin: 0 }}>Your booking page accepts real card payments, and AutoPilot is active.</p>
                </div>
              </div>
            ) : (
              <div>
                <p style={{ color: "var(--dw45)", fontSize: 13, margin: "0 0 14px", lineHeight: 1.6 }}>
                  Connect Stripe to accept real card payments on your booking page and unlock AutoPilot.
                </p>
                {stripeError && <p style={{ color: "var(--dred-text)", fontSize: 12.5, margin: "0 0 12px" }}>{stripeError}</p>}
                <button onClick={connectStripe} disabled={connectingStripe} style={{
                  padding: "10px 20px", borderRadius: 10, border: "none",
                  background: "rgb(109,40,217)", color: "white", fontSize: 13, fontWeight: 700,
                  cursor: connectingStripe ? "default" : "pointer", opacity: connectingStripe ? 0.6 : 1,
                }}>
                  {connectingStripe ? "Redirecting…" : "Connect Stripe"}
                </button>
              </div>
            )}
          </div>

          {smart && <PaymentsSettings data={smart} connected={initialStripeConnected} />}
        </>
      )}

      {/* ── Bookings ── */}
      {tab === "Bookings" && smart && <BookingsSettings data={smart} />}

      {/* ── Hours ── */}
      {tab === "Hours" && (
        <>
          <div style={card}>
            <SectionLabel>Business hours</SectionLabel>
            <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
              {hours.map((row, i) => (
                <div key={row.label} style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", padding: "13px 0", borderBottom: i < hours.length - 1 ? "1px solid var(--dw04)" : "none" }}>
                  {/* Toggle */}
                  <button onClick={() => toggleHour(i)} style={{
                    width: 38, height: 22, borderRadius: 11, border: "none", cursor: "pointer", flexShrink: 0,
                    background: row.open ? "rgb(109,40,217)" : "var(--dw1)",
                    position: "relative", transition: "background 0.2s",
                  }}>
                    <span style={{ position: "absolute", top: 3, left: row.open ? 18 : 3, width: 16, height: 16, borderRadius: "50%", background: "white", transition: "left 0.2s" }} />
                  </button>

                  {/* Day */}
                  <span style={{ color: row.open ? "var(--dtext)" : "var(--dw3)", fontSize: 13.5, fontWeight: 600, width: 100, flexShrink: 0 }}>{row.label}</span>

                  {row.open ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <input type="time" value={row.start} onChange={e => setHours(h => h.map((r, ri) => ri === i ? { ...r, start: e.target.value } : r))} style={{ background: "var(--dsurface3)", border: "1px solid var(--dw09)", borderRadius: 9, padding: "6px 10px", color: "var(--dtext)", fontSize: 12.5, outline: "none" }} />
                      <span style={{ color: "var(--dw3)", fontSize: 12 }}>to</span>
                      <input type="time" value={row.end} onChange={e => setHours(h => h.map((r, ri) => ri === i ? { ...r, end: e.target.value } : r))} style={{ background: "var(--dsurface3)", border: "1px solid var(--dw09)", borderRadius: 9, padding: "6px 10px", color: "var(--dtext)", fontSize: 12.5, outline: "none" }} />
                    </div>
                  ) : (
                    <span style={{ color: "var(--dw22)", fontSize: 13, fontStyle: "italic" }}>Closed</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10 }}>
            {hoursSaved && <span style={{ color: "var(--dgreen-text)", fontSize: 12.5, fontWeight: 600 }}>Saved</span>}
            <button onClick={saveBusinessHours} disabled={savingHours} style={{
              padding: "10px 24px", borderRadius: 10, border: "none",
              background: "rgb(109,40,217)", color: "white", fontSize: 13, fontWeight: 700,
              cursor: savingHours ? "default" : "pointer", opacity: savingHours ? 0.6 : 1,
            }}>
              {savingHours ? "Saving…" : "Save business hours"}
            </button>
          </div>
        </>
      )}

      {/* ── Tax & GST ── */}
      {tab === "Tax & GST" && (
        <>
          <div style={card}>
            <SectionLabel>Tax settings</SectionLabel>
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <label style={{ color: "var(--dw38)", fontSize: 12, fontWeight: 600, display: "block", marginBottom: 6 }}>Province or territory</label>
                <select
                  value={tax.provinceCode ?? ""}
                  onChange={e => setTax(t => ({ ...t, provinceCode: e.target.value || null, pstOnServices: false }))}
                  style={{ width: "100%", background: "var(--dsurface3)", border: "1px solid var(--dw09)", borderRadius: 10, padding: "10px 13px", color: "var(--dtext)", fontSize: 14, fontWeight: 600, outline: "none" }}
                >
                  <option value="">Choose where you provide services</option>
                  {PROVINCES.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                </select>
                {taxProvince && <p style={{ color: "var(--dw35)", fontSize: 12, margin: "8px 0 0", lineHeight: 1.5 }}>{taxProvince.note}</p>}
              </div>

              <TaxToggle
                title="Registered for GST/HST"
                body="Turn off if you're a small supplier (under C$30,000 of taxable revenue in four consecutive quarters) and haven't registered. No tax is charged while this is off."
                on={tax.registered}
                onToggle={() => setTax(t => ({ ...t, registered: !t.registered }))}
              />

              {tax.registered && (
                <Field label="GST/HST registration number" value={tax.taxNumber} placeholder="e.g. 123456789 RT0001" onChange={v => setTax(t => ({ ...t, taxNumber: v }))} />
              )}

              {tax.registered && taxProvince?.pstOnServicesConfigurable && (
                <TaxToggle
                  title={`Charge ${taxProvince.components.find(c => c.kind === "provincial")?.label} on services`}
                  body="Off by default: in this province the provincial tax always applies to retail products but only to some services. Turn on if it applies to yours."
                  on={tax.pstOnServices}
                  onToggle={() => setTax(t => ({ ...t, pstOnServices: !t.pstOnServices }))}
                />
              )}

              <TaxToggle
                title="Tax-inclusive pricing"
                body="Service prices already include tax. Tax is shown on receipts but not added at checkout."
                on={tax.inclusive}
                onToggle={() => setTax(t => ({ ...t, inclusive: !t.inclusive }))}
              />
            </div>
          </div>

          {/* Tax preview */}
          <div style={{ ...card, background: "var(--dsurface2)", border: "1px solid var(--dw08)" }}>
            <SectionLabel>Preview</SectionLabel>
            <p style={{ color: "var(--dw4)", fontSize: 12.5, margin: "0 0 12px" }}>How a C$120 service would appear on receipts ({describeRates(tax)}):</p>
            {[
              { label: "Service", value: `C$${taxPreview.subtotal.toFixed(2)}`, strong: false },
              ...taxPreview.lines.map(l => ({ label: `${l.label} (${l.rate}%)${tax.inclusive ? ", included" : ""}`, value: `C$${l.amount.toFixed(2)}`, strong: false })),
              { label: "Total", value: `C$${taxPreview.total.toFixed(2)}`, strong: true },
            ].map(r => (
              <div key={r.label} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--dw04)" }}>
                <span style={{ color: "var(--dw45)", fontSize: 13 }}>{r.label}</span>
                <span style={{ color: r.strong ? "var(--dgreen-text)" : "var(--dtext)", fontSize: 13, fontWeight: r.strong ? 800 : 600 }}>{r.value}</span>
              </div>
            ))}
            <p style={{ color: "var(--dw3)", fontSize: 11.5, margin: "12px 0 0", lineHeight: 1.5 }}>Deposits aren&apos;t taxed; tax is charged on the final bill. Tips are never taxed. General information, not tax advice: confirm your obligations with your accountant.</p>
          </div>

          <SaveBar onSave={saveTax} onDiscard={discardTax} saving={savingTax} saved={taxSaved} error={taxError} />
        </>
      )}

      {/* ── AutoPilot ── */}
      {tab === "AutoPilot" && (
        <>
          <div style={{ background: "var(--dcard-l, rgba(139,92,246,0.06))", border: "1px solid var(--dcard-border-l, rgba(139,92,246,0.18))", borderRadius: 16, padding: "18px 22px", display: "flex", alignItems: "center", gap: 14 }}>
            <Zap size={20} color="var(--dviolet-text)" strokeWidth={2} />
            <div>
              <p style={{ color: "var(--dpurple-text)", fontSize: 13.5, fontWeight: 700, margin: "0 0 2px" }}>{flows.filter(f => f.enabled).length} of {flows.length} flows on</p>
              <p style={{ color: "var(--dw6, var(--dw7))", fontSize: 12.5, margin: 0 }}>Changes take effect right away.</p>
            </div>
          </div>

          <div style={card}>
            <SectionLabel>Automation flows</SectionLabel>
            <div style={DASH_ROWS}>
              {flows.map((fl, i) => {
                const locked = fl.key === "frontdesk" && !twilioConfigured;
                const text = flowPreviews[fl.key];
                return (
                  <SmartDefaultRow key={fl.key} title={fl.name} last={i === flows.length - 1}
                    line={locked ? "Needs a connected text number. Contact support to set this up." : `${fl.description}.`}
                    on={fl.enabled} onChange={() => toggleFlow(fl.key)} disabled={flowSaving === fl.key || locked}
                    note={flowError?.key === fl.key ? flowError.msg : null}
                    preview={text ? { to: "client", via: fl.channel, when: fl.delay, text } : null} />
                );
              })}
            </div>
          </div>
          <ActivityLink />
        </>
      )}

      {/* ── Notifications ── */}
      {tab === "Notifications" && (
        <>
          {smart && <ClientMessages data={smart} />}
          <div style={card}>
            <SectionLabel>Push & SMS alerts</SectionLabel>
            <Toggle label="New booking"          sub="When a client books an appointment"             on={notificationPrefs.new_booking}      onToggle={() => toggleNotification("new_booking")} />
            <Toggle label="Cancellation"         sub="When a booking is cancelled"                     on={notificationPrefs.cancellation}      onToggle={() => toggleNotification("cancellation")} />
            <Toggle label="No-show alert"        sub="When a client doesn't turn up"                   on={notificationPrefs.no_show_alert}     onToggle={() => toggleNotification("no_show_alert")} />
            <Toggle label="Payment received"     sub="When a client pays online"                       on={notificationPrefs.payment_received}  onToggle={() => toggleNotification("payment_received")} />
            <Toggle label="AutoPilot win"        sub="When AutoPilot books or recovers a client"       on={notificationPrefs.autopilot_win}     onToggle={() => toggleNotification("autopilot_win")} />
          </div>
          <div style={card}>
            <SectionLabel>Reports & summaries</SectionLabel>
            <Toggle label="Daily brief"          sub="Morning summary by email at 7 AM your time" on={notificationPrefs.daily_brief}            onToggle={() => toggleNotification("daily_brief")} />
            <Toggle label="Weekly revenue recap" sub="Revenue + bookings recap every Monday"          on={notificationPrefs.weekly_revenue_recap}   onToggle={() => toggleNotification("weekly_revenue_recap")} />
            <Toggle label="Monthly statement"    sub="Full income statement on the 1st"               on={notificationPrefs.monthly_statement}      onToggle={() => toggleNotification("monthly_statement")} />
            <Toggle label="Renewal reminders"    sub="Email 3 days before each monthly charge"        on={notificationPrefs.renewal_reminder}      onToggle={() => toggleNotification("renewal_reminder")} />
          </div>
          <SaveBar onSave={saveNotifications} onDiscard={() => setNotificationPrefs(initialNotificationPrefs)} saving={savingNotifications} saved={notificationsSaved} />
          <ActivityLink />
        </>
      )}

      {/* ── Billing ── */}
      {tab === "Billing" && initialBilling?.unlimited && (
        <div style={{ ...card, background: "rgb(23,14,58)", border: "1px solid rgba(139,92,246,0.25)" }}>
          <span style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: 20, background: "rgb(109,40,217)", color: "rgb(255,255,255)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
            Unlimited
          </span>
          <p style={{ color: "rgb(250,250,250)", fontSize: 28, fontWeight: 800, margin: "12px 0 4px", letterSpacing: "-0.04em" }}>Complimentary access</p>
          <p style={{ color: "rgba(255,255,255,0.5)", fontSize: 13, margin: 0 }}>
            Your account has every feature unlocked by the Flow team. No payment needed.
          </p>
        </div>
      )}

      {tab === "Billing" && !initialBilling?.unlimited && (
        <>
          {/* Current plan */}
          <div style={{
            ...card,
            background: "rgb(23,14,58)",
            border: "1px solid rgba(139,92,246,0.25)",
          }}>
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
              <div>
                <span style={{ fontSize: 10, fontWeight: 700, padding: "3px 9px", borderRadius: 20, background: "rgba(109,40,217,0.35)", color: "rgb(196,181,253)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
                  {currentPlan.label} plan{initialBilling?.isFounder || initialBilling?.live?.founders ? " · Founder" : ""}
                </span>
                <p style={{ color: "rgb(250,250,250)", fontSize: 28, fontWeight: 800, margin: "12px 0 4px", letterSpacing: "-0.04em" }}>
                  {initialBilling?.live
                    ? <>{cad(initialBilling.live.amount)}<span style={{ fontSize: 14, fontWeight: 500, color: "rgba(255,255,255,0.45)" }}>/{initialBilling.live.interval === "annual" ? "year" : "month"}</span></>
                    : currentPlan.monthlyPrice === null
                    ? currentPlan.priceLabel
                    : currentPlan.monthlyPrice === 0
                    ? "Free"
                    : <>C${initialBilling?.billingInterval === "annual" ? currentPlan.annualPrice : currentPlan.monthlyPrice}<span style={{ fontSize: 14, fontWeight: 500, color: "rgba(255,255,255,0.45)" }}>/{initialBilling?.billingInterval === "annual" ? "year" : "month"}</span></>}
                </p>
                <p style={{ color: "rgba(255,255,255,0.4)", fontSize: 13, margin: 0 }}>
                  {planStatus(initialBilling)}
                </p>
              </div>
              <Shield size={36} color="rgba(139,92,246,0.5)" strokeWidth={1.2} />
            </div>
            {initialBilling?.subscriptionStatus && initialBilling.subscriptionStatus !== "canceled" && (
              <div style={{ display: "flex", gap: 10, marginTop: 18, flexWrap: "wrap", alignItems: "center" }}>
                <button onClick={manageBilling} disabled={portalLoading} style={{ padding: "9px 18px", borderRadius: 9, background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", color: "rgba(255,255,255,0.6)", fontSize: 13, cursor: portalLoading ? "default" : "pointer", opacity: portalLoading ? 0.6 : 1 }}>
                  {portalLoading ? "Opening…" : "Manage billing (invoices, card)"}
                </button>
                <Link href="/dashboard/settings/cancel" style={{ color: "rgba(255,255,255,0.5)", fontSize: 13 }}>Cancel or pause plan</Link>
                <a href={EXPORT_HREF} download style={{ color: "rgba(255,255,255,0.5)", fontSize: 13 }}>Export my data</a>
                <Link href="/dashboard/settings/delete" style={{ color: "rgba(255,255,255,0.5)", fontSize: 13 }}>Delete account</Link>
                <Link href="/dashboard/settings/security" style={{ color: "rgba(255,255,255,0.5)", fontSize: 13 }}>2-step verification</Link>
                <Link href="/dashboard/settings/audit" style={{ color: "rgba(255,255,255,0.5)", fontSize: 13 }}>Activity log</Link>
              </div>
            )}
          </div>

          {billingError && (
            <p style={{ color: "var(--dred-text)", fontSize: 12.5, margin: 0 }}>{billingError}</p>
          )}

          {/* Founders banner */}
          {initialBilling?.foundersEligible && (
            <div style={{ background: "var(--dbadge-amber-l, rgba(251,191,36,0.08))", border: "1px solid var(--dbadge-amber-l, rgba(251,191,36,0.25))", borderRadius: 16, padding: "16px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
              <div>
                <p style={{ color: "var(--dsel-text-l, var(--damber-text))", fontSize: 13.5, fontWeight: 700, margin: "0 0 2px" }}>Founders Beta: {initialBilling.foundersSpotsRemaining} spots left</p>
                <p style={{ color: "var(--dw45)", fontSize: 12.5, margin: 0 }}>At least 25% off every plan, locked in while you stay subscribed. Applies automatically at checkout.</p>
              </div>
            </div>
          )}

          {/* Billing interval toggle */}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {(["monthly", "annual"] as BillingInterval[]).map(iv => (
              <button key={iv} onClick={() => setBillingInterval(iv)} style={{
                padding: "7px 16px", borderRadius: 20, cursor: "pointer", fontSize: 12.5, fontWeight: 700,
                border: `1px solid ${billingInterval === iv ? "var(--dsel-border-l, rgba(139,92,246,0.4))" : "var(--dw08)"}`,
                background: billingInterval === iv ? "var(--dsel-bg-l, rgba(109,40,217,0.15))" : "var(--dw03)",
                color: billingInterval === iv ? "var(--dsel-text-l, var(--dpurple-text))" : "var(--dw4)",
              }}>
                {iv === "monthly" ? "Monthly" : "Annual"}
              </button>
            ))}
          </div>

          {/* Plan cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {PLANS.map(plan => {
              // A plan chosen at signup isn't "current" until Checkout actually
              // completed — otherwise the plan card locks with no way to add a
              // card and "Manage billing" has no subscription to manage either.
              const isCurrent = initialBilling?.plan === plan.key
                && (initialBilling?.billingInterval ?? "monthly") === billingInterval
                && ["active", "trialing"].includes(initialBilling?.subscriptionStatus ?? "");
              const otherInterval = !isCurrent && initialBilling?.plan === plan.key && ["active", "trialing"].includes(initialBilling?.subscriptionStatus ?? "");
              const change = planChange?.plan === plan.key && planChange.interval === billingInterval ? planChange : null;
              const price = plan.monthlyPrice === null ? plan.priceLabel : plan.monthlyPrice === 0 ? "Free" : `C$${billingInterval === "annual" ? plan.annualPrice : plan.monthlyPrice}/${billingInterval === "annual" ? "yr" : "mo"}`
              const founderAmount = (initialBilling?.foundersEligible || initialBilling?.isFounder || initialBilling?.live?.founders) && plan.key in FOUNDERS_PRICES
                ? FOUNDERS_PRICES[plan.key as keyof typeof FOUNDERS_PRICES][billingInterval] : null;
              return (
                <div key={plan.key} style={{ ...card, border: `1px solid ${isCurrent ? plan.color : "var(--dw07)"}`, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: deepen(plan.color), letterSpacing: "0.06em", textTransform: "uppercase" }}>{plan.label}</span>
                    {plan.badge && <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 20, background: plan.bg, color: plan.color }}>{plan.badge}</span>}
                  </div>
                  {founderAmount !== null ? (
                    <div>
                      <p style={{ color: "var(--dtext)", fontSize: 20, fontWeight: 800, margin: 0 }}>
                        <s style={{ color: "var(--dw45)", fontSize: 14, fontWeight: 600, marginRight: 6 }}>{price}</s>C${founderAmount}/{billingInterval === "annual" ? "yr" : "mo"}
                      </p>
                      <p style={{ color: "var(--dw45)", fontSize: 11.5, margin: "2px 0 0" }}>Founders price{billingInterval === "annual" ? `, C$${founderAmount / 12} a month` : ""}. Locked in while you stay subscribed.</p>
                    </div>
                  ) : (
                    <>
                      <p style={{ color: "var(--dtext)", fontSize: 20, fontWeight: 800, margin: 0 }}>{price}</p>
                      {billingInterval === "annual" && plan.annualMonthlyEquivalent != null && (
                        <p style={{ color: "var(--dpurple-text)", fontSize: 11.5, margin: "-6px 0 0" }}>
                          ≈ C${plan.annualMonthlyEquivalent}/mo{plan.annualSavingsLabel ? ` · ${plan.annualSavingsLabel}` : ""}
                        </p>
                      )}
                    </>
                  )}
                  <p style={{ color: "var(--dw45)", fontSize: 12, margin: 0 }}>{plan.perfectFor}</p>
                  <p style={{ color: "var(--dtext)", fontSize: 12, fontWeight: 700, margin: 0 }}>{STAFF_LIMIT[plan.key]}</p>
                  <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                    {plan.features.slice(0, 4).map(f => (
                      <li key={f} style={{ color: "var(--dw45)", fontSize: 11.5, lineHeight: 1.4, display: "flex", gap: 6 }}><Check size={12} style={{ color: "var(--dpurple-text)", flexShrink: 0, marginTop: 2 }} />{f}</li>
                    ))}
                  </ul>
                  <div style={{ display: "flex", flexDirection: "column", gap: 3, padding: "10px 0", borderTop: "1px solid var(--dw05)", borderBottom: "1px solid var(--dw05)" }}>
                    <p style={{ color: "var(--dw4)", fontSize: 11.5, margin: 0 }}>Card fee: <span style={{ color: "var(--dw45)" }}>{plan.cardFee}</span></p>
                    <p style={{ color: "var(--dw4)", fontSize: 11.5, margin: 0 }}>Interac: <span style={{ color: "var(--dw45)" }}>{plan.interacFee}</span></p>
                    <p style={{ color: "var(--dw4)", fontSize: 11.5, margin: 0 }}>SMS included: <span style={{ color: "var(--dw45)" }}>{plan.smsIncluded}</span></p>
                    <p style={{ color: "var(--dw4)", fontSize: 11.5, margin: 0 }}>Support: <span style={{ color: "var(--dw45)" }}>{plan.support}</span></p>
                  </div>
                  {change ? (
                    <div role="group" aria-label={`Confirm ${plan.label}`} style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 10 }}>
                      <p style={{ color: "var(--dtext)", fontSize: 13, lineHeight: 1.55, margin: 0 }}>
                        {change.today > 0
                          ? <><strong>{cad(change.today)} is charged to your card today</strong>, tax included. It covers {plan.label} until {longDate(change.renewsOn)}, less what you already paid for your current plan.</>
                          : <><strong>Nothing is charged today.</strong>{change.credit > 0 ? ` You get ${cad(change.credit)} in credit, taken off your next bills.` : ""}</>}
                        {" "}From {longDate(change.renewsOn)} it&apos;s {cad(change.price)} a {change.interval === "annual" ? "year" : "month"} plus tax.
                      </p>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button onClick={agreePlanChange} disabled={pendingPlanKey !== null} style={{ flex: "1 1 auto", padding: "9px 16px", borderRadius: 9, border: "none", background: "rgb(109,40,217)", color: "white", fontSize: 12.5, fontWeight: 700, cursor: "pointer", opacity: pendingPlanKey ? 0.6 : 1 }}>
                          {pendingPlanKey ? "Changing plan…" : change.today > 0 ? `Pay ${cad(change.today)} and switch` : `Switch to ${plan.label}`}
                        </button>
                        <button onClick={() => setPlanChange(null)} disabled={pendingPlanKey !== null} style={{ flex: "1 1 auto", padding: "9px 16px", borderRadius: 9, border: "none", background: "var(--dsurface3)", color: "var(--dtext)", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>Keep my plan</button>
                      </div>
                    </div>
                  ) : (
                  <button
                    onClick={() => selectPlan(plan.key, Boolean(initialBilling?.foundersEligible))}
                    disabled={isCurrent || pendingPlanKey === plan.key}
                    style={{
                      marginTop: 6, padding: "9px 16px", borderRadius: 9, fontSize: 12.5, fontWeight: 700,
                      border: "none", cursor: isCurrent ? "default" : "pointer",
                      background: isCurrent ? "var(--dsurface3)" : "rgb(109,40,217)",
                      color: isCurrent ? "var(--dw35)" : "white",
                      opacity: pendingPlanKey === plan.key ? 0.6 : 1,
                    }}
                  >
                    {isCurrent ? "Current plan" : pendingPlanKey === plan.key ? "One moment…" : plan.key === "enterprise" ? "Contact sales" : otherInterval ? `Switch to ${billingInterval === "annual" ? "yearly" : "monthly"}` : "Choose plan"}
                  </button>
                  )}
                </div>
              );
            })}
          </div>

          <p style={{ color: "var(--dw45)", fontSize: 12, textAlign: "center", margin: 0 }}>Prices in CAD, per location, plus applicable tax. Cancel anytime. <Link href="/pricing" style={{ color: "var(--dpurple-text)" }}>Compare all features</Link></p>
          <p style={{ color: "var(--dw45)", fontSize: 11.5, textAlign: "center", margin: 0 }}>{NO_MARKETPLACE_FEE_NOTE}</p>
        </>
      )}
    </div>
  );
}

const cad = (n: number) => `C$${n.toLocaleString("en-CA", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric", timeZone: "America/Toronto" });
const PLAN_STATUS: Record<string, string> = {
  active: "Active", past_due: "Last payment didn't go through", unpaid: "Paused, payment needed", paused: "Paused", canceled: "Cancelled",
  incomplete: "Waiting for your card", incomplete_expired: "Card not added",
};
function planStatus(b: BillingStatus | null | undefined) {
  if (!b?.subscriptionStatus) return "No active subscription";
  if (b.subscriptionStatus === "trialing") return b.live?.trialEnd ? `Free trial. First charge on ${longDate(b.live.trialEnd)}` : "Free trial";
  return PLAN_STATUS[b.subscriptionStatus] ?? b.subscriptionStatus;
}

function TaxToggle({ title, body, on, onToggle }: { title: string; body: string; on: boolean; onToggle: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "14px 0", borderTop: "1px solid var(--dw05)" }}>
      <div>
        <p style={{ color: "var(--dtext)", fontSize: 13.5, fontWeight: 600, margin: "0 0 2px" }}>{title}</p>
        <p style={{ color: "var(--dw35)", fontSize: 12, margin: 0, lineHeight: 1.5 }}>{body}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={title} onClick={onToggle} style={{
        width: 42, height: 24, borderRadius: 12, border: "none", cursor: "pointer", flexShrink: 0,
        background: on ? "rgb(109,40,217)" : "var(--dw12)",
        position: "relative", transition: "background 0.2s",
      }}>
        <span style={{ position: "absolute", top: 4, left: on ? 20 : 4, width: 16, height: 16, borderRadius: "50%", background: "white", transition: "left 0.2s" }} />
      </button>
    </div>
  );
}
