"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Circle,
  Edit3,
  Layers,
  MapPin,
  Plus,
  Trash2,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { formatCancelTierSummary } from "@/components/marketplace/bookings/bookingStatusMeta";
import { formatActionErrorMessage, safeParseJson } from "./ownerUtils";
import type {
  CancelPolicyTier,
  PackageDto,
  ResourceDto,
  VenueDetailDto,
  VenueReadinessDto,
} from "./types";

interface VenueSettingsTabProps {
  venueId: string;
  isSuperAdmin: boolean;
  onVenueUpdated: () => void;
}

export function VenueSettingsTab({
  venueId,
  isSuperAdmin,
  onVenueUpdated,
}: VenueSettingsTabProps) {
  const [venue, setVenue] = useState<VenueDetailDto | null>(null);
  const [readiness, setReadiness] = useState<VenueReadinessDto | null>(null);
  const [resources, setResources] = useState<ResourceDto[]>([]);
  const [packages, setPackages] = useState<PackageDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Venue form fields
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [locality, setLocality] = useState("");
  const [googleMapsUrl, setGoogleMapsUrl] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [supportPhone, setSupportPhone] = useState("");
  const [photosText, setPhotosText] = useState("");
  const [amenitiesText, setAmenitiesText] = useState("");
  const [advanceDays, setAdvanceDays] = useState("7");
  const [slotStep, setSlotStep] = useState("60");
  const [minBooking, setMinBooking] = useState("60");
  const [maxBooking, setMaxBooking] = useState("360");
  const [graceMin, setGraceMin] = useState("15");
  const [cancelTiers, setCancelTiers] = useState<CancelPolicyTier[]>([]);

  // Resource modal
  const [resModalOpen, setResModalOpen] = useState(false);
  const [editingRes, setEditingRes] = useState<ResourceDto | null>(null);
  const [resCode, setResCode] = useState("");
  const [resName, setResName] = useState("");
  const [resType, setResType] = useState("GROUND");
  const [resSurface, setResSurface] = useState("");
  const [resDimensions, setResDimensions] = useState("");
  const [resActive, setResActive] = useState(true);

  // Package modal
  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<PackageDto | null>(null);
  const [pkgCode, setPkgCode] = useState("");
  const [pkgName, setPkgName] = useState("");
  const [pkgDesc, setPkgDesc] = useState("");
  const [pkgWhole, setPkgWhole] = useState(false);
  const [pkgMultiplier, setPkgMultiplier] = useState("1.00");
  const [pkgActive, setPkgActive] = useState(true);
  const [pkgResourceIds, setPkgResourceIds] = useState<string[]>([]);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  const loadAll = useCallback(async () => {
    if (!venueId) return;
    setLoading(true);
    setError(null);
    try {
      const [detailRes, rRes, pRes] = await Promise.all([
        fetch(`/api/admin/venues/${encodeURIComponent(venueId)}`, {
          cache: "no-store",
        }),
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/resources`, {
          cache: "no-store",
        }),
        fetch(`/api/owner/venues/${encodeURIComponent(venueId)}/packages`, {
          cache: "no-store",
        }),
      ]);

      const [detailData, rData, pData] = await Promise.all([
        safeParseJson(detailRes),
        safeParseJson(rRes),
        safeParseJson(pRes),
      ]);
      if (!detailRes.ok) {
        throw new Error(
          typeof detailData.error === "string"
            ? detailData.error
            : "Failed to load venue details."
        );
      }
      const v = detailData.venue as VenueDetailDto;
      setVenue(v);
      setReadiness((detailData.readiness as VenueReadinessDto) ?? null);
      setName(v.name || "");
      setDescription(v.description || "");
      setAddress(v.address || "");
      setCity(v.city || "");
      setLocality(v.locality || "");
      setGoogleMapsUrl(v.googleMapsUrl || "");
      setTimezone(v.timezone || "Asia/Kolkata");
      setSupportPhone(v.supportPhone || "");
      setPhotosText((v.photos || []).join("\n"));
      setAmenitiesText((v.amenities || []).join(", "));
      setAdvanceDays(String(v.advanceBookingDays));
      setSlotStep(String(v.slotStepMinutes));
      setMinBooking(String(v.minBookingMinutes));
      setMaxBooking(String(v.maxBookingMinutes));
      setGraceMin(String(v.lateArrivalGraceMinutes));
      setCancelTiers(
        Array.isArray(v.cancelPolicyJson) && v.cancelPolicyJson.length > 0
          ? [...v.cancelPolicyJson].sort(
              (a, b) => b.minHoursBefore - a.minHoursBefore
            )
          : [
              { minHoursBefore: 24, refundPercent: 100 },
              { minHoursBefore: 4, refundPercent: 50 },
              { minHoursBefore: 0, refundPercent: 0 },
            ]
      );

      const loadErrors: string[] = [];
      if (rRes.ok) {
        setResources((Array.isArray(rData.items) ? rData.items : []) as ResourceDto[]);
      } else {
        setResources([]);
        loadErrors.push(
          typeof rData.error === "string"
            ? rData.error
            : "Failed to load grounds/resources."
        );
      }
      if (pRes.ok) {
        setPackages((Array.isArray(pData.items) ? pData.items : []) as PackageDto[]);
      } else {
        setPackages([]);
        loadErrors.push(
          typeof pData.error === "string"
            ? pData.error
            : "Failed to load bookable packages."
        );
      }
      if (loadErrors.length > 0) {
        setError(loadErrors.join(" "));
      }
    } catch (e) {
      setError(formatActionErrorMessage(e, "Error loading venue settings."));
    } finally {
      setLoading(false);
    }
  }, [venueId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadAll]);

  async function saveVenue(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const photos = photosText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const amenities = amenitiesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch(`/api/admin/venues/${encodeURIComponent(venueId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          address: address.trim(),
          city: city.trim(),
          locality: locality.trim(),
          googleMapsUrl: googleMapsUrl.trim() || null,
          timezone: timezone.trim(),
          supportPhone: supportPhone.trim(),
          photos,
          amenities,
          advanceBookingDays: Number(advanceDays),
          slotStepMinutes: Number(slotStep),
          minBookingMinutes: Number(minBooking),
          maxBookingMinutes: Number(maxBooking),
          lateArrivalGraceMinutes: Number(graceMin),
          cancelPolicyJson: cancelTiers.map((t) => ({
            minHoursBefore: Math.round(Number(t.minHoursBefore)),
            refundPercent: Math.round(Number(t.refundPercent)),
          })),
        }),
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        setError(
          typeof data.error === "string"
            ? data.error
            : "Failed to save venue settings."
        );
        return;
      }
      setNotice("Venue details and policies saved.");
      await loadAll();
      onVenueUpdated();
    } catch (err) {
      setError(formatActionErrorMessage(err, "Failed to save venue settings."));
    } finally {
      setSaving(false);
    }
  }

  function openResourceModal(existing: ResourceDto | null) {
    setEditingRes(existing);
    setResCode(existing?.code ?? "");
    setResName(existing?.name ?? "");
    setResType(existing?.resourceType ?? "GROUND");
    setResSurface(existing?.surfaceType ?? "");
    setResDimensions(existing?.dimensions ?? "");
    setResActive(existing?.isActive ?? true);
    setModalError(null);
    setResModalOpen(true);
  }

  async function saveResource() {
    setModalBusy(true);
    setModalError(null);
    try {
      const url = editingRes
        ? `/api/owner/venues/${encodeURIComponent(venueId)}/resources/${encodeURIComponent(editingRes.id)}`
        : `/api/owner/venues/${encodeURIComponent(venueId)}/resources`;
      const method = editingRes ? "PATCH" : "POST";
      const payload = editingRes
        ? {
            code: resCode.trim().toUpperCase(),
            name: resName.trim(),
            resourceType: resType.trim(),
            surfaceType: resSurface.trim(),
            dimensions: resDimensions.trim(),
            isActive: resActive,
          }
        : {
            sportSlug: "cricket",
            code: resCode.trim().toUpperCase(),
            name: resName.trim(),
            resourceType: resType.trim(),
            surfaceType: resSurface.trim() || undefined,
            dimensions: resDimensions.trim() || undefined,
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
            : "Could not save resource."
        );
        return;
      }
      setResModalOpen(false);
      setNotice(editingRes ? "Ground updated." : "Ground added.");
      await loadAll();
      onVenueUpdated();
    } catch (err) {
      setModalError(formatActionErrorMessage(err, "Could not save resource."));
    } finally {
      setModalBusy(false);
    }
  }

  function openPackageModal(existing: PackageDto | null) {
    setEditingPkg(existing);
    setPkgCode(existing?.code ?? "");
    setPkgName(existing?.name ?? "");
    setPkgDesc(existing?.description ?? "");
    setPkgWhole(existing?.isWholeVenue ?? false);
    setPkgMultiplier(existing?.bundleMultiplier ?? "1.00");
    setPkgActive(existing?.isActive ?? true);
    // Pre-populated accurately from additive GET /api/owner/venues/[id]/packages resourceIds[]
    setPkgResourceIds(
      existing && Array.isArray(existing.resourceIds)
        ? [...existing.resourceIds]
        : []
    );
    setModalError(null);
    setPkgModalOpen(true);
  }

  async function savePackage() {
    if (!pkgWhole && pkgResourceIds.length === 0) {
      setModalError("Select at least one ground or enable Whole Venue.");
      return;
    }
    setModalBusy(true);
    setModalError(null);
    try {
      const url = editingPkg
        ? `/api/owner/venues/${encodeURIComponent(venueId)}/packages/${encodeURIComponent(editingPkg.id)}`
        : `/api/owner/venues/${encodeURIComponent(venueId)}/packages`;
      const method = editingPkg ? "PATCH" : "POST";
      const payload = {
        code: pkgCode.trim().toUpperCase(),
        name: pkgName.trim(),
        description: pkgDesc.trim() || undefined,
        isWholeVenue: pkgWhole,
        bundleMultiplier: Number(pkgMultiplier),
        resourceIds: pkgWhole ? [] : pkgResourceIds,
        ...(editingPkg ? { isActive: pkgActive } : {}),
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
            : "Could not save package."
        );
        return;
      }
      setPkgModalOpen(false);
      setNotice(editingPkg ? "Package updated." : "Package created.");
      await loadAll();
      onVenueUpdated();
    } catch (err) {
      setModalError(formatActionErrorMessage(err, "Could not save package."));
    } finally {
      setModalBusy(false);
    }
  }

  function togglePkgResource(id: string) {
    setPkgResourceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  if (loading && !venue) {
    return (
      <div className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white" />
    );
  }

  if (!venue) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        {error || "Venue details could not be loaded."}
      </div>
    );
  }

  const resById = new Map(resources.map((r) => [r.id, r]));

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

      {/* Platform-controlled read-only fields & readiness */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Platform Configuration &amp; Readiness
            </h2>
            <p className="text-xs text-slate-500">
              Slug, publish status, fee mode, and approval deadline are managed centrally by Super Admin.
            </p>
          </div>
          {readiness && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                readiness.readyToPublish
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              {readiness.readyToPublish ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Circle className="h-3.5 w-3.5" />
              )}
              {readiness.readyToPublish ? "Ready for listings" : "Setup incomplete"}
            </span>
          )}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {[
            ["URL Slug", venue.slug],
            ["Status", venue.status],
            ["Reservation Fee Mode", venue.reservationFeeMode],
            ["Approval Deadline", `${venue.approvalDeadlineMinutes} min`],
          ].map(([label, val]) => (
            <div
              key={label}
              className="rounded-xl border border-slate-100 bg-slate-50 p-3"
            >
              <p className="text-[11px] font-medium text-slate-500">
                {label} {!isSuperAdmin && "(Read-only)"}
              </p>
              <p className="mt-0.5 font-mono text-xs font-bold text-[#0F172A]">
                {val}
              </p>
            </div>
          ))}
        </div>
        {readiness && !readiness.readyToPublish && (
          <p className="mt-3 text-xs text-amber-800">
            Missing: {readiness.missing.join(", ")}.
          </p>
        )}
      </section>

      {/* Venue Profile & Policies Form */}
      <form
        onSubmit={(e) => void saveVenue(e)}
        className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Venue Profile &amp; Booking Policies
            </h2>
            <p className="text-xs text-slate-500">
              Cancellation tiers can be more generous than platform minimums (24h+: 100%, 4h+: 50%, Under 4h: 0%), never weaker.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] rounded-xl bg-[#A3E635] px-5 py-2 text-xs font-extrabold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Venue Name">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <Field label="Support Phone">
            <input
              value={supportPhone}
              onChange={(e) => setSupportPhone(e.target.value)}
              placeholder="+91..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <Field label="City">
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <Field label="Locality">
            <input
              value={locality}
              onChange={(e) => setLocality(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Address">
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </Field>
          </div>
          <Field label="Google Maps HTTPS URL">
            <div className="relative">
              <MapPin className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={googleMapsUrl}
                onChange={(e) => setGoogleMapsUrl(e.target.value)}
                placeholder="https://maps.app.goo.gl/..."
                className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm"
              />
            </div>
          </Field>
          <Field label="IANA Timezone">
            <input
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Asia/Kolkata"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Description">
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </Field>
          </div>
          <Field label="Amenities (comma-separated)">
            <input
              value={amenitiesText}
              onChange={(e) => setAmenitiesText(e.target.value)}
              placeholder="Floodlights, Parking, Washrooms"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <Field label="Photo HTTPS URLs (one per line)">
            <textarea
              rows={2}
              value={photosText}
              onChange={(e) => setPhotosText(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </Field>
        </div>

        <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-5">
          <Field label="Advance Days">
            <input
              type="number"
              min={1}
              max={60}
              value={advanceDays}
              onChange={(e) => setAdvanceDays(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </Field>
          <Field label="Slot Step (min)">
            <input
              type="number"
              min={15}
              max={120}
              value={slotStep}
              onChange={(e) => setSlotStep(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </Field>
          <Field label="Min Duration (min)">
            <input
              type="number"
              min={30}
              max={360}
              value={minBooking}
              onChange={(e) => setMinBooking(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </Field>
          <Field label="Max Duration (min)">
            <input
              type="number"
              min={30}
              max={720}
              value={maxBooking}
              onChange={(e) => setMaxBooking(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </Field>
          <Field label="Late Grace (min)">
            <input
              type="number"
              min={0}
              max={60}
              value={graceMin}
              onChange={(e) => setGraceMin(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
            />
          </Field>
        </div>

        {/* Cancellation Policy Tiers */}
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A]">
                Customer Cancellation Policy
              </h3>
              <p className="text-xs text-slate-500">
                Preview: {formatCancelTierSummary(cancelTiers)}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setCancelTiers((prev) => [
                  ...prev,
                  { minHoursBefore: 12, refundPercent: 75 },
                ])
              }
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" /> Add Tier
            </button>
          </div>
          <div className="space-y-2">
            {cancelTiers.map((tier, idx) => (
              <div key={idx} className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-600">
                  Hours before ≥
                  <input
                    type="number"
                    min={0}
                    max={720}
                    value={tier.minHoursBefore}
                    onChange={(e) =>
                      setCancelTiers((prev) =>
                        prev.map((t, i) =>
                          i === idx
                            ? { ...t, minHoursBefore: Number(e.target.value) }
                            : t
                        )
                      )
                    }
                    className="ml-2 w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs tabular-nums"
                  />
                </label>
                <label className="text-xs text-slate-600">
                  Refund %
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={tier.refundPercent}
                    onChange={(e) =>
                      setCancelTiers((prev) =>
                        prev.map((t, i) =>
                          i === idx
                            ? { ...t, refundPercent: Number(e.target.value) }
                            : t
                        )
                      )
                    }
                    className="ml-2 w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs tabular-nums"
                  />
                </label>
                {cancelTiers.length > 1 && (
                  <button
                    type="button"
                    aria-label="Remove cancellation tier"
                    onClick={() =>
                      setCancelTiers((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </form>

      {/* Physical Resources */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Physical Grounds / Resources ({resources.length})
            </h2>
            <p className="text-xs text-slate-500">
              Deactivating a ground hides any non-whole-venue package that depends on it without deleting package associations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openResourceModal(null)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
          >
            <Plus className="h-3.5 w-3.5" /> Add Ground
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {resources.map((r) => (
            <div
              key={r.id}
              className={`rounded-xl border p-4 ${
                r.isActive
                  ? "border-slate-200 bg-white"
                  : "border-slate-200 bg-slate-50 opacity-75"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-bold text-slate-500">
                    {r.code}
                  </span>
                  <h3 className="font-bold text-[#0F172A]">{r.name}</h3>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    r.isActive
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {r.isActive ? "Active" : "Inactive"}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                {r.resourceType}
                {r.surfaceType ? ` · ${r.surfaceType}` : ""}
                {r.dimensions ? ` · ${r.dimensions}` : ""}
              </p>
              <button
                type="button"
                onClick={() => openResourceModal(r)}
                className="mt-3 inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3 w-3" /> Edit
              </button>
            </div>
          ))}
          {resources.length === 0 && (
            <p className="text-sm text-slate-500">No grounds added yet.</p>
          )}
        </div>
      </section>

      {/* Bookable Packages */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#0F172A]">
              Bookable Packages ({packages.length})
            </h2>
            <p className="text-xs text-slate-500">
              Combine one or more grounds (or entire venue). Bookings lock every underlying ground atomically.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openPackageModal(null)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-[#1E293B]"
          >
            <Layers className="h-3.5 w-3.5" /> Add Package
          </button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {packages.map((p) => {
            const mappedNames = p.isWholeVenue
              ? "All active grounds"
              : (p.resourceIds || [])
                  .map((rid) => resById.get(rid)?.name ?? rid.slice(0, 8))
                  .join(", ") || "No grounds linked";
            return (
              <div
                key={p.id}
                className={`rounded-xl border p-4 ${
                  p.isActive
                    ? "border-slate-200 bg-white"
                    : "border-slate-200 bg-slate-50 opacity-75"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs font-bold text-slate-500">
                      {p.code}
                    </span>
                    <h3 className="font-bold text-[#0F172A]">{p.name}</h3>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      p.isActive
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {p.isActive ? "Active" : "Inactive"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {p.isWholeVenue ? "Whole Venue" : "Bundle"} · ×{p.bundleMultiplier}
                </p>
                <p className="mt-1 text-xs text-slate-500">{mappedNames}</p>
                <button
                  type="button"
                  onClick={() => openPackageModal(p)}
                  className="mt-3 inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3 w-3" /> Edit
                </button>
              </div>
            );
          })}
          {packages.length === 0 && (
            <p className="text-sm text-slate-500">No packages created yet.</p>
          )}
        </div>
      </section>

      {/* Resource Create/Edit Modal */}
      <Modal
        open={resModalOpen}
        onClose={() => {
          if (!modalBusy) setResModalOpen(false);
        }}
        title={editingRes ? `Edit ${editingRes.name}` : "Add Ground / Resource"}
      >
        <div className="space-y-3">
          <Field label="Code (e.g. G1)">
            <input
              value={resCode}
              onChange={(e) => setResCode(e.target.value.toUpperCase())}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </Field>
          <Field label="Name">
            <input
              value={resName}
              onChange={(e) => setResName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Type">
              <input
                value={resType}
                onChange={(e) => setResType(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </Field>
            <Field label="Surface">
              <input
                value={resSurface}
                onChange={(e) => setResSurface(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </Field>
          </div>
          <Field label="Dimensions">
            <input
              value={resDimensions}
              onChange={(e) => setResDimensions(e.target.value)}
              placeholder="e.g. 100×60 ft"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          {editingRes && (
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={resActive}
                onChange={(e) => setResActive(e.target.checked)}
              />
              Active for bookings
            </label>
          )}
          {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => setResModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => void saveResource()}
              className="min-h-[42px] rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A]"
            >
              {modalBusy ? "Saving..." : "Save Ground"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Package Create/Edit Modal */}
      <Modal
        open={pkgModalOpen}
        onClose={() => {
          if (!modalBusy) setPkgModalOpen(false);
        }}
        title={editingPkg ? `Edit ${editingPkg.name}` : "Add Bookable Package"}
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Code (e.g. PKG-G1)">
              <input
                value={pkgCode}
                onChange={(e) => setPkgCode(e.target.value.toUpperCase())}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </Field>
            <Field label="Bundle Multiplier (0.5–3.0)">
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="3"
                value={pkgMultiplier}
                onChange={(e) => setPkgMultiplier(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </Field>
          </div>
          <Field label="Name">
            <input
              value={pkgName}
              onChange={(e) => setPkgName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <Field label="Description">
            <input
              value={pkgDesc}
              onChange={(e) => setPkgDesc(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </Field>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={pkgWhole}
              onChange={(e) => setPkgWhole(e.target.checked)}
            />
            Whole-venue package (reserves all active grounds)
          </label>
          {!pkgWhole && (
            <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-700">
                Included Grounds (pre-populated from current links)
              </p>
              <div className="flex flex-wrap gap-2">
                {resources.map((r) => {
                  const checked = pkgResourceIds.includes(r.id);
                  return (
                    <label
                      key={r.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                        checked
                          ? "border-[#4D7C0F] bg-[#ECFCCB] text-[#3F6212]"
                          : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePkgResource(r.id)}
                      />
                      {r.name} {!r.isActive && "(Inactive)"}
                    </label>
                  );
                })}
              </div>
            </div>
          )}
          {editingPkg && (
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={pkgActive}
                onChange={(e) => setPkgActive(e.target.checked)}
              />
              Active for bookings
            </label>
          )}
          {modalError && <p className="text-xs font-medium text-rose-700">{modalError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => setPkgModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={modalBusy}
              onClick={() => void savePackage()}
              className="min-h-[42px] rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A]"
            >
              {modalBusy ? "Saving..." : "Save Package"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-slate-700">{label}</span>
      {children}
    </label>
  );
}
