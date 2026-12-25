"use client";

import { useState, useEffect } from "react";
import { Loader2, Save, CheckCircle2, AlertCircle } from "lucide-react";

interface PricingRule {
  dayType: "WEEKDAY" | "WEEKEND";
  startMinute: number;
  endMinute: number;
  ratePerHourPaise: number;
  label: string;
  isPeak: boolean;
  isActive: boolean;
}

interface TurfPricing {
  id: string;
  code: string;
  name: string;
  fullTurfMultiplier: number;
  rules: PricingRule[];
}

export default function AdminPricingPage() {
  const [turfs, setTurfs] = useState<TurfPricing[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    fetch("/api/admin/pricing", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Forbidden");
        setTurfs(d.turfs || []);
      })
      .catch((e) => setMsg({ type: "err", text: e.message }))
      .finally(() => setLoading(false));
  }, []);

  function updateRuleRate(turfId: string, ruleIdx: number, rupees: number) {
    setTurfs((prev) =>
      prev.map((t) =>
        t.id === turfId
          ? {
              ...t,
              rules: t.rules.map((r, i) =>
                i === ruleIdx ? { ...r, ratePerHourPaise: Math.round(rupees * 100) } : r
              ),
            }
          : t
      )
    );
  }

  function updateMultiplier(turfId: string, mult: number) {
    setTurfs((prev) =>
      prev.map((t) => (t.id === turfId ? { ...t, fullTurfMultiplier: mult } : t))
    );
  }

  async function saveTurf(t: TurfPricing) {
    setSavingId(t.id);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/pricing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turfId: t.id,
          fullTurfMultiplier: t.fullTurfMultiplier,
          rules: t.rules,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setMsg({ type: "ok", text: `Updated pricing for Turf ${t.code}. Live immediately!` });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setSavingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-7 w-7 animate-spin text-emerald-700" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-slate-900">Pricing Rules</h1>
        <p className="text-sm text-slate-500">
          Super Admin only. Configure hourly rates per ground (₹/hr) for daylight (05:30–18:00), floodlight peak (18:00–01:30), weekends, and full-turf bundle multiplier.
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

      <div className="grid gap-5">
        {turfs.map((t) => (
          <div key={t.id} className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{t.name}</h2>
                <p className="text-xs text-slate-500">
                  Full Turf Multiplier: {t.fullTurfMultiplier}× single ground rate
                </p>
              </div>
              <div className="flex items-center gap-3">
                <label className="text-xs font-medium text-slate-600">
                  Full Turf ×
                  <input
                    type="number"
                    step="0.05"
                    min="1.0"
                    max="2.5"
                    value={t.fullTurfMultiplier}
                    onChange={(e) => updateMultiplier(t.id, Number(e.target.value))}
                    className="ml-2 w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm font-semibold tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  disabled={savingId === t.id}
                  onClick={() => saveTurf(t)}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {savingId === t.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Turf {t.code}
                </button>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {t.rules.map((r, idx) => (
                <div
                  key={`${r.dayType}-${idx}`}
                  className={`rounded-xl border p-3.5 ${
                    r.isPeak
                      ? "border-amber-200 bg-amber-50/50"
                      : "border-slate-200 bg-slate-50/50"
                  }`}
                >
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {r.dayType} {r.isPeak ? "• PEAK" : "• DAY"}
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-slate-800">{r.label}</p>
                  <div className="mt-2.5 flex items-center gap-1">
                    <span className="text-sm font-bold text-slate-600">₹</span>
                    <input
                      type="number"
                      min={100}
                      step={50}
                      value={Math.round(r.ratePerHourPaise / 100)}
                      onChange={(e) =>
                        updateRuleRate(t.id, idx, Number(e.target.value))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-bold text-slate-900 tabular-nums"
                    />
                    <span className="text-xs text-slate-500">/hr</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
