"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarOff, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import {
  formatBookingDate,
  formatTimestampInTz,
} from "@/components/marketplace/bookings/bookingStatusMeta";
import {
  DAY_OF_WEEK_LABELS,
  formatActionErrorMessage,
  formatMinuteLabel12h,
  safeParseJson,
} from "./ownerUtils";
import type { HolidayDto, ScheduleDto } from "./types";

interface SchedulesHolidaysTabProps {
  venueId: string;
  timezone: string;
  slotStepMinutes: number;
}

export function SchedulesHolidaysTab({
  venueId,
  timezone,
  slotStepMinutes,
}: SchedulesHolidaysTabProps) {
  const [schedules, setSchedules] = useState<ScheduleDto[]>([]);
  const [holidays, setHolidays] = useState<HolidayDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Schedule form
  const [schedDay, setSchedDay] = useState<string>("DEFAULT");
  const [openMin, setOpenMin] = useState("300");
  const [totalMin, setTotalMin] = useState("1200");
  const [isClosed, setIsClosed] = useState(false);
  const [savingSched, setSavingSched] = useState(false);

  // Holiday modal
  const [holidayModalOpen, setHolidayModalOpen] = useState(false);
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayReason, setHolidayReason] = useState("");
  const [holidayFullDay, setHolidayFullDay] = useState(true);
  const [blockStartMin, setBlockStartMin] = useState("600");
  const [blockEndMin, setBlockEndMin] = useState("780");
  const [deleteTarget, setDeleteTarget] = useState<HolidayDto | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!venueId) return;
    setLoading(true);
    setError(null);
    try {
      const [sRes, hRes] = await Promise.all([
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/schedules`, {
          cache: "no-store",
        }),
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/holidays`, {
          cache: "no-store",
        }),
      ]);
      const sData = await sRes.json();
      const hData = await hRes.json();
      if (!sRes.ok) throw new Error(sData.error || "Failed to load schedules.");
      if (!hRes.ok) throw new Error(hData.error || "Failed to load holidays.");
      setSchedules((sData.items || []) as ScheduleDto[]);
      setHolidays((hData.items || []) as HolidayDto[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error loading schedule data.");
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

  async function saveSchedule(e: React.FormEvent) {
    e.preventDefault();
    setSavingSched(true);
    setError(null);
    setNotice(null);
    try {
      const dayOfWeek = schedDay === "DEFAULT" ? null : Number(schedDay);
      const res = await fetch(
        `/api/owner/venues/${encodeURIComponent(venueId)}/schedules`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dayOfWeek,
            openMinuteOfDay: Number(openMin),
            totalOperatingMinutes: Number(totalMin),
            isClosed,
          }),
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Failed to save schedule."
        );
        return;
      }
      setNotice("Operating schedule saved.");
      await loadData();
    } catch (err) {
      setError(formatActionErrorMessage(err, "Failed to save schedule."));
    } finally {
      setSavingSched(false);
    }
  }

  async function createHoliday() {
    setModalBusy(true);
    setModalError(null);
    setError(null);
    setNotice(null);
    try {
      const payload = holidayFullDay
        ? {
            holidayDate,
            reason: holidayReason.trim(),
            isFullDay: true,
          }
        : {
            holidayDate,
            reason: holidayReason.trim(),
            isFullDay: false,
            startMinute: Number(blockStartMin),
            endMinute: Number(blockEndMin),
          };
      const res = await fetch(
        `/api/owner/venues/${encodeURIComponent(venueId)}/holidays`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Failed to add holiday block."
        );
        return;
      }
      setHolidayModalOpen(false);
      setHolidayReason("");
      setNotice("Holiday / maintenance block added.");
      await loadData();
    } catch (err) {
      setModalError(
        formatActionErrorMessage(err, "Failed to add holiday block.")
      );
    } finally {
      setModalBusy(false);
    }
  }

  async function confirmDeleteHoliday() {
    if (!deleteTarget) return;
    setModalBusy(true);
    setModalError(null);
    try {
      const res = await fetch(
        `/api/owner/venues/${encodeURIComponent(venueId)}/holidays?holidayId=${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" }
      );
      const data = await safeParseJson(res);
      if (!res.ok) {
        setModalError(
          typeof data.error === "string"
            ? data.error
            : "Failed to delete holiday."
        );
        return;
      }
      setDeleteTarget(null);
      setNotice("Holiday / block removed.");
      await loadData();
    } catch (err) {
      setModalError(
        formatActionErrorMessage(err, "Failed to delete holiday.")
      );
    } finally {
      setModalBusy(false);
    }
  }

  const previewOpen = Number(openMin);
  const previewEnd = previewOpen + Number(totalMin);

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

      {/* Operating Schedules */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="font-display text-base font-extrabold text-[#0F172A]">
          Operating Schedules ({timezone})
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          When open, total operating minutes must be divisible by the venue slot step ({slotStepMinutes} min). Supports overnight hours (e.g. 5:00am to 1:00am (+1d)).
        </p>

        <form
          onSubmit={(e) => void saveSchedule(e)}
          className="mt-4 grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-5"
        >
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Day
            <select
              value={schedDay}
              onChange={(e) => setSchedDay(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs"
            >
              <option value="DEFAULT">Default (All Days)</option>
              {Object.entries(DAY_OF_WEEK_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Open Minute (0–1439)
            <input
              type="number"
              min={0}
              max={1439}
              value={openMin}
              onChange={(e) => setOpenMin(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums"
            />
          </label>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Duration (60–1440 min)
            <input
              type="number"
              min={60}
              max={1440}
              value={totalMin}
              onChange={(e) => setTotalMin(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs tabular-nums"
            />
          </label>
          <div className="flex flex-col justify-between">
            <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={isClosed}
                onChange={(e) => setIsClosed(e.target.checked)}
              />
              Closed
            </label>
            {!isClosed && Number.isFinite(previewOpen) && Number.isFinite(previewEnd) && (
              <p className="text-[11px] text-slate-500">
                {formatMinuteLabel12h(previewOpen)} – {formatMinuteLabel12h(previewEnd)}
              </p>
            )}
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingSched}
              className="min-h-[40px] w-full rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
            >
              {savingSched ? "Saving..." : "Save Schedule"}
            </button>
          </div>
        </form>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-3">Day</th>
                <th className="py-2 pr-3">Hours</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {schedules.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 pr-3 font-bold text-[#0F172A]">
                    {s.dayOfWeek === null
                      ? "Default (All Days)"
                      : (DAY_OF_WEEK_LABELS[s.dayOfWeek] ?? `Day ${s.dayOfWeek}`)}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-700">
                    {s.isClosed
                      ? "—"
                      : `${formatMinuteLabel12h(s.openMinuteOfDay)} to ${formatMinuteLabel12h(s.openMinuteOfDay + s.totalOperatingMinutes)} (${s.totalOperatingMinutes} min)`}
                  </td>
                  <td className="py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        s.isClosed
                          ? "bg-rose-100 text-rose-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {s.isClosed ? "Closed" : "Open"}
                    </span>
                  </td>
                </tr>
              ))}
              {!loading && schedules.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-6 text-center text-slate-500">
                    No custom schedules saved yet (defaults to 5:00am to 1:00am).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Holidays & Maintenance Blocks */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Holidays &amp; Maintenance Blocks ({holidays.length})
            </h2>
            <p className="text-xs text-slate-500">
              Full-day or partial-day/overnight blocks immediately prevent customer slot selection and booking submission.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setHolidayDate("");
              setHolidayReason("");
              setHolidayFullDay(true);
              setModalError(null);
              setHolidayModalOpen(true);
            }}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Block
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          {holidays.map((h) => (
            <div
              key={h.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5"
            >
              <div className="flex items-start gap-2.5">
                <CalendarOff className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                <div>
                  <p className="text-sm font-bold text-[#0F172A]">
                    {formatBookingDate(h.holidayDate)} · {h.reason}
                  </p>
                  <p className="text-xs text-slate-600">
                    {h.isFullDay
                      ? "Full day closure"
                      : h.startAt && h.endAt
                        ? `${formatTimestampInTz(h.startAt, timezone)} → ${formatTimestampInTz(h.endAt, timezone)}`
                        : "Partial day block"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDeleteTarget(h);
                  setModalError(null);
                }}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            </div>
          ))}
          {!loading && holidays.length === 0 && (
            <p className="py-6 text-center text-sm text-slate-500">
              No holidays or maintenance blocks scheduled.
            </p>
          )}
        </div>
      </section>

      <Modal
        open={holidayModalOpen}
        onClose={() => {
          if (!modalBusy) setHolidayModalOpen(false);
        }}
        title="Add Holiday / Maintenance Block"
        description={`Times are interpreted in ${timezone}. End minute may exceed 1440 for overnight blocks.`}
      >
        <div className="space-y-3">
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Date
            <input
              type="date"
              value={holidayDate}
              onChange={(e) => setHolidayDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block space-y-1 text-xs font-semibold text-slate-700">
            Reason
            <input
              value={holidayReason}
              onChange={(e) => setHolidayReason(e.target.value)}
              placeholder="e.g. Turf brushing or Diwali closure"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={holidayFullDay}
              onChange={(e) => setHolidayFullDay(e.target.checked)}
            />
            Full day closure
          </label>
          {!holidayFullDay && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                Start Minute ({formatMinuteLabel12h(Number(blockStartMin) || 0)})
                <input
                  type="number"
                  min={0}
                  max={1439}
                  value={blockStartMin}
                  onChange={(e) => setBlockStartMin(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </label>
              <label className="block space-y-1 text-xs font-semibold text-slate-700">
                End Minute ({formatMinuteLabel12h(Number(blockEndMin) || 0)})
                <input
                  type="number"
                  min={1}
                  max={2880}
                  value={blockEndMin}
                  onChange={(e) => setBlockEndMin(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
                />
              </label>
            </div>
          )}
          {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => setHolidayModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={modalBusy || !holidayDate || holidayReason.trim().length < 2}
              onClick={() => void createHoliday()}
              className="min-h-[42px] rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A] disabled:opacity-50"
            >
              {modalBusy ? "Saving..." : "Add Block"}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove holiday / block?"
        description={
          deleteTarget
            ? `Slots on ${formatBookingDate(deleteTarget.holidayDate)} (${deleteTarget.reason}) will become bookable again.`
            : ""
        }
        confirmLabel="Remove Block"
        cancelLabel="Keep"
        tone="danger"
        busy={modalBusy}
        onConfirm={() => void confirmDeleteHoliday()}
        onCancel={() => {
          setDeleteTarget(null);
          setModalError(null);
        }}
      >
        {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
      </ConfirmDialog>
    </div>
  );
}
