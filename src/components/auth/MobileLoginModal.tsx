"use client";

import { useState, useEffect } from "react";
import { X, Smartphone, ShieldCheck, User, ArrowRight, Loader2 } from "lucide-react";
import { GoogleSignInButton } from "./GoogleSignInButton";

export interface ClientUser {
  id: string;
  phoneE164: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  authProvider?: "PHONE_OTP" | "GOOGLE" | "BOTH";
  username: string | null;
  needsUsername?: boolean;
  needsPhone?: boolean;
  activeUnpaidCount?: number;
  maxUnpaidAllowed?: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: (user: ClientUser) => void;
  initialStep?: "PHONE" | "USERNAME" | "LINK_PHONE";
  existingPhone?: string;
}

export function MobileLoginModal(props: Props) {
  if (!props.open) return null;
  const resetKey = `${props.initialStep ?? "PHONE"}:${props.existingPhone ?? ""}`;
  return <MobileLoginModalInner key={resetKey} {...props} />;
}

function MobileLoginModalInner({
  onClose,
  onSuccess,
  initialStep = "PHONE",
  existingPhone = "",
}: Props) {
  const isLinkingMode = initialStep === "LINK_PHONE";
  const [step, setStep] = useState<"SIGN_IN" | "LINK_PHONE" | "OTP" | "USERNAME">(
    initialStep === "USERNAME"
      ? "USERNAME"
      : isLinkingMode
        ? "LINK_PHONE"
        : "SIGN_IN"
  );
  const [phone, setPhone] = useState(existingPhone.replace(/^\+91/, ""));
  const [otp, setOtp] = useState("");
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleClientId, setGoogleClientId] = useState(
    () => process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() || ""
  );

  useEffect(() => {
    if (googleClientId) return;
    let active = true;
    fetch("/api/config", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.auth?.googleEnabled && data?.auth?.googleWebClientId) {
          setGoogleClientId(String(data.auth.googleWebClientId));
        }
      })
      .catch(() => {
        // Ignore silent config lookup failure
      });
    return () => {
      active = false;
    };
  }, [googleClientId]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  async function handleGoogleCredential(idToken: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Google sign-in failed");
      if (data.user.needsUsername) {
        setStep("USERNAME");
      } else {
        onSuccess(data.user);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  }

  async function requestOtp(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send OTP");
      setDevOtp(data.devOtp || null);
      setCooldown(data.resendAfterSeconds || 60);
      setOtp("");
      setStep("OTP");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send OTP");
    } finally {
      setLoading(false);
    }
  }

  async function verifyAndLinkPhone(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/phone/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim(), code: otp.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid OTP");
      if (data.user.needsUsername) {
        setStep("USERNAME");
      } else {
        onSuccess(data.user);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  }

  async function saveUsername(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save name");
      onSuccess({ ...data.user, needsUsername: false });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mobile-modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]">
      <div className="mobile-modal-sheet w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-lime-100 text-[#3F6212]">
              {step === "USERNAME" ? (
                <User className="h-5 w-5" />
              ) : step === "OTP" ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <Smartphone className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {step === "SIGN_IN" && "Player Sign In"}
                {step === "LINK_PHONE" && "Verify Mobile Number"}
                {step === "OTP" && "Verify OTP Code"}
                {step === "USERNAME" && "Choose Your Player Name"}
              </h2>
              <p className="text-xs text-slate-500">
                {step === "SIGN_IN" && "Continue with your Google account"}
                {step === "LINK_PHONE" && "Mandatory before booking a spot or paying via Cashfree UPI"}
                {step === "OTP" && `Sent to +91 ${phone}`}
                {step === "USERNAME" && "This is how staff and screens will greet you"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
              {error}
            </div>
          )}

          {step === "SIGN_IN" && (
            <div className="space-y-4">
              {googleClientId ? (
                <GoogleSignInButton
                  clientId={googleClientId}
                  disabled={loading}
                  onCredential={(idToken) => void handleGoogleCredential(idToken)}
                  onError={(msg) => setError(msg)}
                />
              ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800">
                  Google Sign-In is not configured on this environment yet.
                </div>
              )}
              <p className="text-center text-xs text-slate-500">
                After signing in, you&apos;ll verify your mobile number once before booking a spot.
              </p>
            </div>
          )}

          {step === "LINK_PHONE" && (
            <form onSubmit={requestOtp} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Mobile Number
                </label>
                <div className="flex overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-[#0F172A] focus-within:ring-2 focus-within:ring-lime-200">
                  <span className="flex items-center border-r border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-600">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    autoFocus
                    placeholder="9876543210"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                    className="w-full px-3.5 py-2.5 text-base tracking-wide text-slate-900 outline-none tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || phone.length < 10}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-3 text-sm font-bold text-[#0F172A] transition hover:bg-[#84CC16] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Send 6-Digit OTP
                <ArrowRight className="h-4 w-4" />
              </button>
              <p className="text-center text-xs text-slate-400">
                Required for booking confirmation, venue contact, and Cashfree UPI checkout.
              </p>
            </form>
          )}

          {step === "OTP" && (
            <form onSubmit={verifyAndLinkPhone} className="space-y-4">
              {devOtp && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  <span className="font-semibold">Dev Mode OTP:</span>{" "}
                  <span className="font-mono text-sm font-bold tracking-widest">
                    {devOtp}
                  </span>{" "}
                  (SMS mock active — auto-hidden in production)
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Enter 6-digit OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  autoFocus
                  placeholder="••••••"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.45em] text-slate-900 outline-none focus:border-[#0F172A] focus:ring-2 focus:ring-lime-200"
                />
              </div>

              <button
                type="submit"
                disabled={loading || otp.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-3 text-sm font-bold text-[#0F172A] transition hover:bg-[#84CC16] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Verify &amp; Link Number
              </button>

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setStep("LINK_PHONE")}
                  className="font-medium text-slate-500 hover:text-slate-800"
                >
                  Change number
                </button>
                <button
                  type="button"
                  disabled={cooldown > 0 || loading}
                  onClick={() => requestOtp()}
                  className="font-semibold text-[#3F6212] hover:text-[#4D7C0F] disabled:text-slate-400"
                >
                  {cooldown > 0 ? `Resend OTP in ${cooldown}s` : "Resend OTP"}
                </button>
              </div>
            </form>
          )}

          {step === "USERNAME" && (
            <form onSubmit={saveUsername} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Display Name / Username
                </label>
                <input
                  type="text"
                  maxLength={40}
                  required
                  autoFocus
                  placeholder="e.g. Virat, RohitXI, Aarav"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 outline-none focus:border-[#0F172A] focus:ring-2 focus:ring-lime-200"
                />
              </div>

              <button
                type="submit"
                disabled={loading || username.trim().length < 2}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A3E635] px-4 py-3 text-sm font-bold text-[#0F172A] transition hover:bg-[#84CC16] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Save &amp; Start Booking
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
