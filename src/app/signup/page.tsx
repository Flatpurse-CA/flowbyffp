"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { AuthImagePanel } from "@/components/AuthImagePanel";
import { FlatPurseLogo } from "@/components/FlatPurseLogo";
import { SubmitButton } from "@/components/SubmitButton";
import { ThemeToggle } from "@/components/ThemeToggle";
import { createAccount } from "./actions";
import PasswordStrength from "@/components/PasswordStrength";

const easing = "cubic-bezier(0.16, 1, 0.3, 1)";
const fadeUp = (delay: number) =>
  `0.5s ${easing} ${delay}ms 1 normal both running fp-fade-up`;

export default function SignupPage() {
  return (
    <Suspense>
      <SignupStep1 />
    </Suspense>
  );
}

function SignupStep1() {
  const searchParams = useSearchParams();
  const error = searchParams.get("error");
  // Pricing page links carry ?plan=starter|pro|proplus&billing=monthly|annual.
  // Keep them in cookies so the plan and card steps can preselect them.
  useEffect(() => {
    const raw = searchParams.get("plan");
    const plan = raw === "proplus" ? "pro_plus" : raw;
    const billing = searchParams.get("billing");
    const keep = "; path=/; max-age=86400; samesite=lax";
    if (plan && ["starter", "pro", "pro_plus"].includes(plan)) document.cookie = `fp_plan=${plan}${keep}`;
    if (billing === "monthly" || billing === "annual") document.cookie = `fp_billing=${billing}${keep}`;
  }, [searchParams]);
  const [showPassword, setShowPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [isExiting, setIsExiting] = useState(false);

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: "var(--auth-bg)", position: "relative" }}>
      {/* Mobile purple gradient */}
      <div className="auth-mobile-gradient" />

      {/* Logo — mobile only, padded below the iOS status bar/notch */}
      <div className="absolute left-5 z-10 lg:hidden" style={{ top: "calc(max(env(safe-area-inset-top, 0px), 44px) + 20px)" }}>
        <FlatPurseLogo className="h-6 w-auto" />
      </div>

      {/* Theme toggle */}
      <div className="absolute right-5 z-10" style={{ top: "calc(max(env(safe-area-inset-top, 0px), 44px) + 20px)" }}>
        <ThemeToggle />
      </div>

      <AuthImagePanel isExiting={isExiting} />

      <div
        className="flex w-full items-center justify-center px-8 lg:w-1/2"
        style={{
          position: "relative",
          zIndex: 1,
          transition: "transform 0.44s cubic-bezier(0.16,1,0.3,1)",
          transform: isExiting ? "scale(1.015)" : "scale(1)",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 400,
            animation: `0.42s ${easing} 0s 1 normal both running fp-slide-in-r`,
          }}
        >
          {/* Heading */}
          <h1
            style={{
              color: "var(--auth-text)",
              fontSize: 26,
              fontWeight: 700,
              letterSpacing: "-0.025em",
              margin: 0,
              animation: fadeUp(30),
            }}
          >
            Create an Account
          </h1>

          {/* Subtitle */}
          <p
            style={{
              color: "rgb(113,113,122)",
              fontSize: 14,
              marginBottom: 32,
              marginTop: 6,
              lineHeight: 1.6,
              animation: fadeUp(60),
            }}
          >
            Most shops are live in under a day.
          </p>
          <p style={{ margin: "-20px 0 28px", fontSize: 13, lineHeight: 1.5, color: "rgb(196,181,253)", animation: fadeUp(70) }}>
            14 days of Pro+ free. Founders pricing is applied automatically.
          </p>

          {error && (
            <p className="mb-4 rounded-lg bg-red-950 px-3 py-2 text-sm text-red-300">
              {error}
            </p>
          )}

          <form action={createAccount} style={{ display: "flex", flexDirection: "column", animation: fadeUp(80) }}>
            {/* First / Last name */}
            <div
              style={{
                display: "flex",
                gap: 12,
                marginBottom: 18,
                animation: fadeUp(160),
              }}
            >
              <Field
                label="First Name"
                name="firstName"
                placeholder="eg. John"
                autoComplete="given-name"
              />
              <Field
                label="Last Name"
                name="lastName"
                placeholder="eg. Francisco"
                autoComplete="family-name"
              />
            </div>

            {/* Email */}
            <div style={{ marginBottom: 18, animation: fadeUp(200) }}>
              <Field
                label="Email"
                name="email"
                type="email"
                placeholder="eg. johnfrans@gmail.com"
                autoComplete="email"
              />
            </div>

            {/* Password */}
            <div style={{ marginBottom: 18, animation: fadeUp(280) }}>
              <label style={labelStyle}>Password</label>
              <div style={{ position: "relative" }}>
                <input
                  name="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={10}
                  autoComplete="new-password"
                  placeholder="Enter your password"
                  style={{ ...inputStyle, paddingRight: 44 }}
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((v) => !v)}
                  style={{
                    position: "absolute",
                    right: 14,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    color: "var(--auth-text-sub)",
                    display: "flex",
                    alignItems: "center",
                    padding: 4,
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <PasswordStrength password={password} />
            </div>

            {/* CTA */}
            <div style={{ animation: fadeUp(320) }}>
              <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12.5, color: "var(--auth-text-sub)", margin: "0 0 12px", lineHeight: 1.5, cursor: "pointer" }}>
                <input type="checkbox" name="marketingOptIn" style={{ marginTop: 3 }} />
                Send me tips and product news by email (optional, unsubscribe anytime).
              </label>
              <SubmitButton
                onClick={() => setIsExiting(true)}
                pendingText="Creating account…"
                style={{
                  width: "100%",
                  background: "var(--auth-btn-bg)",
                  color: "var(--auth-btn-text)",
                  border: "none",
                  borderRadius: 12,
                  padding: 14,
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                }}
              >
                Next Step <ArrowRight />
              </SubmitButton>
            </div>
          </form>
          <p style={{ margin: "14px 0 0", fontSize: 12, lineHeight: 1.55, color: "rgb(113,113,122)", textAlign: "center" }}>
            By creating an account you agree to the <Link href="/terms" style={{ color: "rgb(212,212,216)", textDecoration: "underline" }}>Terms of Service</Link> and <Link href="/privacy" style={{ color: "rgb(212,212,216)", textDecoration: "underline" }}>Privacy Policy</Link>.
          </p>

          {/* Footer */}
          <p
            style={{
              color: "rgb(113,113,122)",
              fontSize: 13,
              textAlign: "center",
              marginTop: 20,
              animation: fadeUp(360),
            }}
          >
            Already have an account?{" "}
            <Link
              href="/login"
              style={{ color: "rgb(107,99,232)", fontWeight: 600 }}
            >
              Log in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  display: "block",
  color: "var(--auth-text-sub)",
  fontSize: 13,
  fontWeight: 500,
  marginBottom: 8,
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--auth-input-bg)",
  border: "1px solid var(--auth-input-border)",
  borderRadius: 10,
  padding: "13px 14px",
  color: "var(--auth-text)",
  // 16px minimum — anything smaller makes iOS Safari zoom the page in on focus
  fontSize: 16,
  outline: "none",
  transition: "border-color 0.15s",
  boxSizing: "border-box",
};

function Field({
  label,
  name,
  type = "text",
  placeholder,
  autoComplete,
}: {
  label: string;
  name: string;
  type?: string;
  placeholder: string;
  autoComplete?: string;
}) {
  return (
    <div style={{ flex: 1 }}>
      <label style={labelStyle}>{label}</label>
      <input
        name={name}
        type={type}
        required
        placeholder={placeholder}
        autoComplete={autoComplete}
        style={inputStyle}
      />
    </div>
  );
}

function ArrowRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <path
        d="M5 12h14M12 5l7 7-7 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
