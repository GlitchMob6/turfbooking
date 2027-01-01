"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  Loader2,
  LogOut,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserCircle2,
} from "lucide-react";
import { BytHeader } from "@/components/marketplace/BytHeader";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";
import { ConfirmDialog } from "@/components/ui/Modal";

interface AccountUser extends ClientUser {
  warningCount?: number;
  freeBookingRestricted?: boolean;
}

export default function AccountPage() {
  const router = useRouter();
  const [user, setUser] = useState<AccountUser | null | undefined>(undefined);
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginStep, setLoginStep] = useState<"PHONE" | "LINK_PHONE">("PHONE");
  const [message, setMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load your account. Please retry.");
      const data = await res.json();
      const loaded = (data.user as AccountUser | null) ?? null;
      setUser(loaded);
      setUsername(loaded?.username ?? "");
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Could not load account."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadProfile();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadProfile]);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = username.trim();
    if (trimmed.length < 2) {
      setMessage({
        type: "err",
        text: "Display name must be at least 2 characters.",
      });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update profile.");
      setUser((prev) => ({ ...(prev ?? {}), ...(data.user as AccountUser) }));
      setMessage({ type: "ok", text: "Profile updated." });
      router.refresh();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save profile.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    setMessage(null);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(
          (data as { error?: string } | null)?.error || "Could not sign out. Please try again."
        );
      }
      setUser(null);
      router.push("/");
      router.refresh();
    } catch (err) {
      setMessage({
        type: "err",
        text: err instanceof Error ? err.message : "Could not sign out.",
      });
    }
  }

  async function handleDeleteAccount() {
    setDeleting(true);
    setDeleteError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/account", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "ACTIVE_BOOKINGS_EXIST") {
          const bookingCount = Array.isArray(data.blockingBookings)
            ? data.blockingBookings.length
            : 0;
          const disputeCount = Number(data.openDisputeCount ?? 0);
          setDeleteError(
            `Cannot delete account yet: ${bookingCount} active/unpaid booking${bookingCount === 1 ? "" : "s"} and ${disputeCount} open dispute${disputeCount === 1 ? "" : "s"} must be resolved first.`
          );
          return;
        }
        setDeleteError(data.error || "Could not delete account. Please try again.");
        return;
      }
      setDeleteOpen(false);
      setDeleteError(null);
      setDeleteConfirmText("");
      setUser(null);
      router.push("/");
      router.refresh();
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : "Network error while deleting account. Please retry."
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BytHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-[#0F172A]"
        >
          <ArrowLeft className="h-4 w-4" /> Back to venues
        </Link>

        <h1 className="mt-3 font-display text-2xl font-extrabold text-[#0F172A]">
          Account &amp; Profile
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage your player profile, verified mobile number, and privacy settings.
        </p>

        {message && (
          <div
            role="status"
            className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
              message.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-700"
            }`}
          >
            {message.type === "ok" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadProfile()}
              className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin text-[#0F172A]" />
          </div>
        ) : !user ? (
          <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-10 text-center">
            <UserCircle2 className="mx-auto h-10 w-10 text-slate-400" />
            <h2 className="mt-3 font-display text-lg font-bold text-[#0F172A]">
              Sign in to manage your account
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Update your profile, verify your mobile number, or manage your data.
            </p>
            <button
              type="button"
              onClick={() => {
                setLoginStep("PHONE");
                setLoginOpen(true);
              }}
              className="mt-5 min-h-[44px] rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0F172A]"
            >
              Sign in with Google
            </button>
          </div>
        ) : (
          <div className="mt-6 space-y-5">
            {/* Profile Details */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                Player Profile
              </h2>
              <form
                onSubmit={(e) => void handleSaveProfile(e)}
                className="mt-4 space-y-4"
              >
                <div>
                  <label
                    htmlFor="account-display-name"
                    className="block text-xs font-bold text-slate-700"
                  >
                    Display name
                  </label>
                  <input
                    id="account-display-name"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={80}
                    className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 text-sm text-[#0F172A] focus:border-[#0F172A] focus:outline-none"
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-bold text-slate-700">Email</p>
                    <p className="mt-1 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                      {user.email || "Not linked"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-700">
                      Sign-in method
                    </p>
                    <p className="mt-1 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
                      {user.authProvider === "BOTH"
                        ? "Google + Verified Mobile"
                        : user.authProvider === "GOOGLE"
                          ? "Google"
                          : "Mobile OTP"}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2 text-sm font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-60"
                  >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Save Profile
                  </button>
                  <Link
                    href="/bookings"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-[#0F172A] hover:bg-slate-50"
                  >
                    <CalendarCheck className="h-4 w-4 text-[#4D7C0F]" />
                    My Bookings
                  </Link>
                </div>
              </form>
            </section>

            {/* Mobile Verification */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 font-display text-base font-extrabold text-[#0F172A]">
                    <Smartphone className="h-4 w-4 text-[#4D7C0F]" />
                    Mobile Number Verification
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    A verified mobile number is required to submit booking requests.
                  </p>
                </div>
                {user.phoneE164 && !user.needsPhone ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {user.phoneE164}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setLoginStep("LINK_PHONE");
                      setLoginOpen(true);
                    }}
                    className="min-h-[44px] rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
                  >
                    Verify Mobile Number
                  </button>
                )}
              </div>
            </section>

            {/* Account Standing */}
            {(Boolean(user.warningCount) || user.freeBookingRestricted) && (
              <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
                <h2 className="flex items-center gap-2 font-display text-sm font-extrabold">
                  <ShieldAlert className="h-4 w-4 text-amber-700" />
                  Account Standing
                </h2>
                <p className="mt-1 text-xs">
                  No-confirmation / no-show warnings:{" "}
                  <strong className="tabular-nums">{user.warningCount ?? 0}</strong>.
                  {user.freeBookingRestricted
                    ? " Free (no-advance) bookings are temporarily restricted. Bookings with an advance fee remain available."
                    : ""}
                </p>
              </section>
            )}

            {/* Session & Account Deletion */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
              <h2 className="font-display text-base font-extrabold text-[#0F172A]">
                Session &amp; Data Privacy
              </h2>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <p className="text-xs text-slate-600">
                  Sign out from this browser session.
                </p>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#0F172A] hover:bg-slate-50"
                >
                  <LogOut className="h-4 w-4" />
                  Log Out
                </button>
              </div>
              <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-md">
                  <p className="text-sm font-bold text-rose-800">
                    Delete Account
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Personal identifiers (name, email, phone, tokens) are anonymized immediately and active sessions are revoked. Statutory financial and booking records remain anonymized for compliance. Active bookings or open disputes must be resolved first.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteConfirmText("");
                    setDeleteError(null);
                    setDeleteOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete Account
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={deleteOpen}
        title="Permanently delete your account?"
        description="Your personal details will be anonymized and all sessions signed out. Historical booking ledger entries remain anonymized for legal compliance."
        confirmLabel="Delete My Account"
        cancelLabel="Cancel"
        tone="danger"
        busy={deleting}
        confirmDisabled={deleteConfirmText.trim().toUpperCase() !== "DELETE"}
        onCancel={() => {
          setDeleteOpen(false);
          setDeleteError(null);
          setDeleteConfirmText("");
        }}
        onConfirm={() => void handleDeleteAccount()}
      >
        <div className="space-y-3">
          {deleteError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              {deleteError}
            </div>
          )}
          <div>
            <label
              htmlFor="delete-confirm-input"
              className="block text-xs font-bold text-slate-700"
            >
              Type <span className="font-mono">DELETE</span> to confirm
            </label>
            <input
              id="delete-confirm-input"
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              className="mt-1 h-11 w-full rounded-xl border border-slate-300 px-3 font-mono text-sm text-[#0F172A] focus:border-rose-600 focus:outline-none"
            />
          </div>
        </div>
      </ConfirmDialog>

      <MobileLoginModal
        open={loginOpen}
        initialStep={loginStep}
        onClose={() => setLoginOpen(false)}
        onSuccess={() => {
          setLoginOpen(false);
          void loadProfile();
        }}
      />
    </div>
  );
}
