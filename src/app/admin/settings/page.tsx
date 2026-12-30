"use client";

import { useState, useEffect } from "react";
import { Loader2, Save, CheckCircle2, AlertCircle } from "lucide-react";

interface SettingsData {
  brand_name: string;
  support_phone: string;
  booking_days_ahead: number;
  hold_duration_minutes: number;
  max_unpaid_bookings_per_user: number;
  cancel_cutoff_hours: number;
  refund_fee_percent: number;
  pay_at_turf_enabled: boolean;
}

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/admin/settings", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Forbidden");
        setSettings(d.settings);
      })
      .catch((e) => setMsg({ type: "err", text: e.message }));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setMsg(null);
    if (settings.brand_name.trim().length < 2 || settings.brand_name.trim().length > 60) {
      setMsg({ type: "err", text: "Brand name must be between 2 and 60 characters." });
      return;
    }
    if (
      settings.support_phone.trim() &&
      !/^\+?[\d\s-]{8,20}$/.test(settings.support_phone.trim())
    ) {
      setMsg({ type: "err", text: "Enter a valid support phone number (8–20 digits)." });
      return;
    }
    if (settings.booking_days_ahead < 1 || settings.booking_days_ahead > 30) {
      setMsg({ type: "err", text: "Pre-booking days ahead must be between 1 and 30." });
      return;
    }
    if (settings.hold_duration_minutes < 3 || settings.hold_duration_minutes > 30) {
      setMsg({ type: "err", text: "Hold duration must be between 3 and 30 minutes." });
      return;
    }
    if (
      settings.max_unpaid_bookings_per_user < 1 ||
      settings.max_unpaid_bookings_per_user > 10
    ) {
      setMsg({ type: "err", text: "Max unpaid bookings per user must be between 1 and 10." });
      return;
    }
    if (settings.cancel_cutoff_hours < 0 || settings.cancel_cutoff_hours > 72) {
      setMsg({ type: "err", text: "Cancel cutoff must be between 0 and 72 hours." });
      return;
    }
    if (settings.refund_fee_percent < 0 || settings.refund_fee_percent > 50) {
      setMsg({ type: "err", text: "Refund fee percent must be between 0 and 50%." });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save");
      setSettings(data.settings);
      setMsg({ type: "ok", text: "System settings saved." });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setSaving(false);
    }
  }

  if (!settings) {
    return (
      <div className="flex justify-center py-20">
        {msg?.type === "err" ? (
          <p className="text-sm text-rose-600">{msg.text}</p>
        ) : (
          <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
        )}
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900">Arena Settings</h1>
        <p className="text-sm text-slate-500">
          Super Admin only. Control booking rules, checkout hold timers, Pay-at-Turf limits, and refund policies.
        </p>
      </div>

      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {msg.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          {msg.text}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Brand Name
            </label>
            <input
              value={settings.brand_name}
              onChange={(e) => setSettings({ ...settings, brand_name: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Support Phone
            </label>
            <input
              value={settings.support_phone}
              onChange={(e) =>
                setSettings({ ...settings, support_phone: e.target.value })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Pre-Booking Days Ahead (4 = 5 days total)
            </label>
            <input
              type="number"
              min={1}
              max={30}
              value={settings.booking_days_ahead}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  booking_days_ahead: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Razorpay Hold Duration (mins)
            </label>
            <input
              type="number"
              min={3}
              max={30}
              value={settings.hold_duration_minutes}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  hold_duration_minutes: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Max Unpaid Pay-at-Turf Bookings / User
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={settings.max_unpaid_bookings_per_user}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  max_unpaid_bookings_per_user: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Self-Cancel Cutoff (hours before start)
            </label>
            <input
              type="number"
              min={0}
              max={72}
              value={settings.cancel_cutoff_hours}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  cancel_cutoff_hours: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Cancellation Refund Fee Deduction (%)
            </label>
            <input
              type="number"
              min={0}
              max={50}
              step={0.5}
              value={settings.refund_fee_percent}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  refund_fee_percent: Number(e.target.value),
                })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </div>
        </div>

        <label className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-800">
          <input
            type="checkbox"
            checked={settings.pay_at_turf_enabled}
            onChange={(e) =>
              setSettings({ ...settings, pay_at_turf_enabled: e.target.checked })
            }
            className="h-4 w-4 accent-emerald-700"
          />
          Allow &quot;Pay at Turf&quot; online reservations
        </label>

        <button
          type="submit"
          disabled={saving}
          className="flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Settings
        </button>
      </form>
    </div>
  );
}
