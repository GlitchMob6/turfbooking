"use client";

import { useCallback, useEffect, useState } from "react";
import { Edit3, History, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import {
  formatActionErrorMessage,
  formatMinuteLabel12h,
  formatPaiseInr,
  parseRupeesToPaise,
  safeParseJson,
} from "./ownerUtils";
import type {
  PackageDto,
  PricingHistoryDto,
  PricingRuleDto,
  ResourceDto,
} from "./types";

interface PricingTabProps {
  venueId: string;
}

export function PricingTab({ venueId }: PricingTabProps) {
  const [rules, setRules] = useState<PricingRuleDto[]>([]);
  const [history, setHistory] = useState<PricingHistoryDto[]>([]);
  const [resources, setResources] = useState<ResourceDto[]>([]);
  const [packages, setPackages] = useState<PackageDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PricingRuleDto | null>(null);
  const [dayType, setDayType] = useState<"WEEKDAY" | "WEEKEND">("WEEKDAY");
  const [startMin, setStartMin] = useState("300");
  const [endMin, setEndMin] = useState("1080");
  const [rateRupees, setRateRupees] = useState("1200");
  const [label, setLabel] = useState("");
  const [isPeak, setIsPeak] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [scopeType, setScopeType] = useState<"DEFAULT" | "RESOURCE" | "PACKAGE">(
    "DEFAULT"
  );
  const [scopeId, setScopeId] = useState("");
  const [reason, setReason] = useState("");
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Deactivate confirm modal
  const [deleteTarget, setDeleteTarget] = useState<PricingRuleDto | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  const loadData = useCallback(async () => {
    if (!venueId) return;
    setLoading(true);
    setError(null);
    try {
      const [pRes, rRes, pkgRes] = await Promise.all([
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/pricing`, {
          cache: "no-store",
        }),
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/resources`, {
          cache: "no-store",
        }),
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/packages`, {
          cache: "no-store",
        }),
      ]);
      const pData = await pRes.json();
      if (!pRes.ok) throw new Error(pData.error || "Failed to load pricing.");
      setRules((pData.rules || []) as PricingRuleDto[]);
      setHistory((pData.history || []) as PricingHistoryDto[]);
      if (rRes.ok) setResources(((await rRes.json()).items || []) as ResourceDto[]);
      if (pkgRes.ok) setPackages(((await pkgRes.json()).items || []) as PackageDto[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading pricing.");
    } finally {
      setLoading(false);
    }
  }, [venueId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  function openModal(rule: PricingRuleDto | null) {
    setEditing(rule);
    setDayType(rule?.dayType ?? "WEEKDAY");
    setStartMin(String(rule?.startMinute ?? 300));
    setEndMin(String(rule?.endMinute ?? 1080));
    setRateRupees(rule ? String(rule.ratePerHourPaise / 100) : "1200");
    setLabel(rule?.label ?? "");
    setIsPeak(rule?.isPeak ?? false);
    setIsActive(rule?.isActive ?? true);
    if (rule?.resourceId) {
      setScopeType("RESOURCE");
      setScopeId(rule.resourceId);
    } else if (rule?.packageId) {
      setScopeType("PACKAGE");
      setScopeId(rule.packageId);
    } else {
      setScopeType("DEFAULT");
      setScopeId("");
    }
    setReason("");
    setModalError(null);
    setModalOpen(true);
  }

  async function saveRule() {
    const ratePaise = parseRupeesToPaise(rateRupees);
    if (ratePaise === null || ratePaise < 10000) {
      setModalError("Hourly rate must be at least ₹100.");
      return;
    }
    if (reason.trim().length < 3) {
      setModalError("Reason is required (min 3 characters) for pricing history.");
      return;
    }
    if (scopeType !== "DEFAULT" && !scopeId) {
      setModalError("Select a target resource or package for this scoped rule.");
      return;
    }

    setModalBusy(true);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const url = editing
        ? `/api/owner/venues/${encodeURIComponent(venueId)}/pricing/${encodeURIComponent(editing.id)}`
        : `/api/owner/venues/${encodeURIComponent(venueId)}/pricing`;
      const method = editing ? "PATCH" : "POST";
      const payload = {
        dayType,
        startMinute: Number(startMin),
        endMinute: Number(endMin),
        ratePerHourPaise: ratePaise,
        label: label.trim(),
        isPeak,
        resourceId: scopeType === "RESOURCE" ? scopeId : null,
        packageId: scopeType === "PACKAGE" ? scopeId : null,
        reason: reason.trim(),
        ...(editing ? { isActive } : {}),
      };
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Could not save pricing rule."
        );
        return;
      }
      setModalOpen(false);
      setNotice(editing ? "Pricing rule updated." : "Pricing rule added.");
      await loadData();
    } catch (err) {
      setModalError(
        formatActionErrorMessage(err, "Could not save pricing rule.")
      );
    } finally {
      setModalBusy(false);
    }
  }

  async function confirmDeactivate() {
    if (!deleteTarget) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const res = await fetch(
        `/api/owner/venues/${encodeURIComponent(venueId)}/pricing/${encodeURIComponent(deleteTarget.id)}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reason: deleteReason.trim() || "Deactivated by venue owner",
          }),
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Could not deactivate rule."
        );
        return;
      }
      setDeleteTarget(null);
      setDeleteReason("");
      setNotice("Pricing rule deactivated (audit history preserved).");
      await loadData();
    } catch (err) {
      setModalError(
        formatActionErrorMessage(err, "Could not deactivate rule.")
      );
    } finally {
      setModalBusy(false);
    }
  }

  const resName = new Map(resources.map((r) => [r.id, r.name]));
  const pkgName = new Map(packages.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-xl border border-lime-300 bg-lime-50 px-4 py-3 text-sm font-medium text-[#3F6212]"
        >
          {notice}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Hourly Pricing Rules ({rules.length})
            </h2>
            <p className="text-xs text-slate-500">
              Overlapping active rules within the same day type and scope are rejected automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openModal(null)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Rule
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-3">Label</th>
                <th className="py-2 pr-3">Day</th>
                <th className="py-2 pr-3">Window</th>
                <th className="py-2 pr-3">Scope</th>
                <th className="py-2 pr-3 text-right">Rate / hr</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {rules.map((r) => (
                <tr key={r.id} className={!r.isActive ? "opacity-60" : ""}>
                  <td className="py-3 pr-3 font-bold text-[#0F172A]">
                    {r.label}{" "}
                    {r.isPeak && (
                      <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                        Peak
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-3">{r.dayType}</td>
                  <td className="py-3 pr-3">
                    {formatMinuteLabel12h(r.startMinute)} to{" "}
                    {formatMinuteLabel12h(r.endMinute)}
                  </td>
                  <td className="py-3 pr-3 text-slate-600">
                    {r.resourceId
                      ? `Ground: ${resName.get(r.resourceId) ?? r.resourceId.slice(0, 8)}`
                      : r.packageId
                        ? `Package: ${pkgName.get(r.packageId) ?? r.packageId.slice(0, 8)}`
                        : "Venue Default"}
                  </td>
                  <td className="py-3 pr-3 text-right font-bold tabular-nums text-[#0F172A]">
                    {formatPaiseInr(r.ratePerHourPaise)}
                  </td>
                  <td className="py-3 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        r.isActive
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {r.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => openModal(r)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3 w-3" /> Edit
                      </button>
                      {r.isActive && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTarget(r);
                            setDeleteReason("");
                            setModalError(null);
                          }}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3 w-3" /> Deactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && rules.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-sm text-slate-500">
                    No pricing rules configured yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immutable Pricing History */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-slate-600" />
          <h2 className="font-display text-base font-extrabold text-[#0F172A]">
            Pricing History (Latest {history.length})
          </h2>
        </div>
        <div className="mt-3 space-y-2">
          {history.map((h) => (
            <div
              key={h.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs"
            >
              <div>
                <span className="font-bold text-[#0F172A]">{h.actorRole}</span>
                <span className="mx-1.5 text-slate-400">·</span>
                <span className="text-slate-700">{h.reason || "Updated"}</span>
              </div>
              <span className="text-slate-500">
                {new Date(h.createdAt).toLocaleString("en-IN")}
              </span>
            </div>
          ))}
          {!loading && history.length === 0 && (
            <p className="text-xs text-slate-500">No pricing changes recorded yet.</p>
          )}
        </div>
      </section>

      {/* Create / Edit Rule Modal */}
      <Modal
        open={modalOpen}
        onClose={() => {
          if (!modalBusy) setModalOpen(false);
        }}
        title={editing ? `Edit "${editing.label}"` : "Add Pricing Rule"}
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-semibold text-slate-700">
              Label
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Evening Peak"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block space-y-1 text-xs font-semibold text-slate-700">
              Day Type
              <select
                value={dayType}
                onChange={(e) =>
                  setDayType(e.target.value as "WEEKDAY" | "WEEKEND")
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="WEEKDAY">WEEKDAY</option>
                <option value="WEEKEND">WEEKEND</option>
              </select>
            </label>
            <label className="block space-y-1 text-xs font-semibold text-slate-700">
              Start Minute ({formatMinuteLabel12h(Number(startMin) || 0)})
              <input
                type="number"
                min={0}
                max={1410}
                value={startMin}
                onChange={(e) => setStartMin(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </label>
            <label className="block space-y-1 text-xs font-semibold text-slate-700">
              End Minute ({formatMinuteLabel12h(Number(endMin) || 0)})
              <input
                type="number"
                min={30}
                max={1440}
                value={endMin}
                onChange={(e) => setEndMin(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Rate per hour (₹)
            <input
              type="number"
              min={100}
              step="1"
              value={rateRupees}
              onChange={(e) => setRateRupees(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-semibold text-slate-700">
              Scope
              <select
                value={scopeType}
                onChange={(e) => {
                  setScopeType(
                    e.target.value as "DEFAULT" | "RESOURCE" | "PACKAGE"
                  );
                  setScopeId("");
                }}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="DEFAULT">Venue Default</option>
                <option value="RESOURCE">Specific Ground</option>
                <option value="PACKAGE">Specific Package</option>
              </select>
            </label>
            {scopeType !== "DEFAULT" && (
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                Target {scopeType === "RESOURCE" ? "Ground" : "Package"}
                <select
                  value={scopeId}
                  onChange={(e) => setScopeId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Select…</option>
                  {(scopeType === "RESOURCE" ? resources : packages).map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({x.code})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={isPeak}
                onChange={(e) => setIsPeak(e.target.checked)}
              />
              Mark as peak rate
            </label>
            {editing && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                Active
              </label>
            )}
          </div>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Change reason (required for audit log)
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Weekend tournament pricing"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => setModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => void saveRule()}
              className="min-h-[42px] rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A]"
            >
              {modalBusy ? "Saving..." : "Save Rule"}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Deactivate "${deleteTarget?.label ?? ""}"?`}
        description="The rule will be soft-deactivated immediately and preserved in pricing history."
        confirmLabel="Deactivate"
        cancelLabel="Keep Active"
        tone="danger"
        busy={modalBusy}
        onConfirm={() => void confirmDeactivate()}
        onCancel={() => {
          setDeleteTarget(null);
          setModalError(null);
        }}
      >
        <label className="block space-y-1 text-xs font-semibold text-slate-700">
          Reason (optional)
          <input
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
            placeholder="Retiring seasonal rate"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        {modalError && <p className="mt-2 text-xs font-medium text-rose-700">{modalError}</p>}
      </ConfirmDialog>
    </div>
  );
}
