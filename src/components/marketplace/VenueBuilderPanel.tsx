"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Circle, X, ExternalLink } from "lucide-react";

interface Readiness {
  resourceCount: number;
  packageCount: number;
  scheduleCount: number;
  pricingRuleCount: number;
  readyToPublish: boolean;
  missing: string[];
}

interface VenueDetail {
  id: string;
  slug: string;
  name: string;
  description: string;
  address: string;
  city: string;
  locality: string;
  googleMapsUrl: string | null;
  lat: string | null;
  lng: string | null;
  timezone: string;
  supportPhone: string;
  photos: string[];
  amenities: string[];
  status: "ACTIVE" | "PAUSED" | "INACTIVE";
  advanceBookingDays: number;
  slotStepMinutes: number;
  minBookingMinutes: number;
  maxBookingMinutes: number;
  lateArrivalGraceMinutes: number;
  reservationFeeMode: "MANDATORY" | "OPTIONAL" | "NONE";
  approvalDeadlineMinutes: number;
}

interface ResourceRow {
  id: string;
  code: string;
  name: string;
  surfaceType: string;
  dimensions: string;
}

interface PackageRow {
  id: string;
  code: string;
  name: string;
  isWholeVenue: boolean;
  bundleMultiplier: string;
}

interface ScheduleRow {
  id: string;
  dayOfWeek: number | null;
  openMinuteOfDay: number;
  totalOperatingMinutes: number;
  isClosed: boolean;
}

interface PricingRuleRow {
  id: string;
  dayType: "WEEKDAY" | "WEEKEND";
  startMinute: number;
  endMinute: number;
  ratePerHourPaise: number;
  label: string;
  isPeak: boolean;
}

function minuteToTimeLabel(min: number): string {
  const norm = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function VenueBuilderPanel({
  venueId,
  onClose,
  onUpdated,
}: {
  venueId: string;
  onClose: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [tab, setTab] = useState<"card" | "grounds" | "hours">("card");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [venue, setVenue] = useState<VenueDetail | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [pricingRules, setPricingRules] = useState<PricingRuleRow[]>([]);

  // Card form state
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [locality, setLocality] = useState("");
  const [googleMapsUrl, setGoogleMapsUrl] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [resolvingMaps, setResolvingMaps] = useState(false);
  const [supportPhone, setSupportPhone] = useState("");
  const [amenitiesText, setAmenitiesText] = useState("");
  const [photosText, setPhotosText] = useState("");
  const [feeMode, setFeeMode] = useState<"MANDATORY" | "OPTIONAL" | "NONE">("OPTIONAL");
  const [approvalMin, setApprovalMin] = useState("15");
  const [advanceDays, setAdvanceDays] = useState("7");
  const [slotStep, setSlotStep] = useState("60");
  const [minBooking, setMinBooking] = useState("60");
  const [maxBooking, setMaxBooking] = useState("360");

  // Ground form
  const [resCode, setResCode] = useState("");
  const [resName, setResName] = useState("");
  const [resSurface, setResSurface] = useState("");
  const [resDims, setResDims] = useState("");

  // Package form
  const [pkgCode, setPkgCode] = useState("");
  const [pkgName, setPkgName] = useState("");
  const [pkgWhole, setPkgWhole] = useState(false);
  const [pkgMultiplier, setPkgMultiplier] = useState("1.0");
  const [pkgResourceIds, setPkgResourceIds] = useState<string[]>([]);

  // Schedule form (common default: 05:00 AM -> 01:00 AM = 20 x 1-hr slots)
  const [openTime, setOpenTime] = useState("05:00");
  const [hoursOpen, setHoursOpen] = useState("20");

  // Pricing form
  const [dayType, setDayType] = useState<"WEEKDAY" | "WEEKEND">("WEEKDAY");
  const [startOffset, setStartOffset] = useState("0");
  const [endOffset, setEndOffset] = useState("1200");
  const [rateRupees, setRateRupees] = useState("1200");
  const [priceLabel, setPriceLabel] = useState("Standard Rate");
  const [isPeak, setIsPeak] = useState(false);
  const [priceReason, setPriceReason] = useState("Initial real-time rate");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/venues/${venueId}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load venue");
      const v = data.venue as VenueDetail;
      setVenue(v);
      setReadiness(data.readiness as Readiness);
      setResources((data.resources || []) as ResourceRow[]);
      setPackages((data.packages || []) as PackageRow[]);
      setSchedules((data.schedules || []) as ScheduleRow[]);
      setPricingRules((data.pricingRules || []) as PricingRuleRow[]);

      setName(v.name);
      setSlug(v.slug);
      setDescription(v.description || "");
      setAddress(v.address || "");
      setCity(v.city || "");
      setLocality(v.locality || "");
      setGoogleMapsUrl(v.googleMapsUrl || "");
      setLat(v.lat ?? "");
      setLng(v.lng ?? "");
      setSupportPhone(v.supportPhone || "");
      setAmenitiesText((v.amenities || []).join(", "));
      setPhotosText((v.photos || []).join("\n"));
      setFeeMode(v.reservationFeeMode);
      setApprovalMin(String(v.approvalDeadlineMinutes));
      setAdvanceDays(String(v.advanceBookingDays));
      setSlotStep(String(v.slotStepMinutes));
      setMinBooking(String(v.minBookingMinutes));
      setMaxBooking(String(v.maxBookingMinutes));

      const defSched = (data.schedules as ScheduleRow[]).find((s) => s.dayOfWeek === null);
      if (defSched) {
        setOpenTime(minuteToTimeLabel(defSched.openMinuteOfDay));
        setHoursOpen(String(Math.round(defSched.totalOperatingMinutes / 60)));
        setEndOffset(String(defSched.totalOperatingMinutes));
      }
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Load error" });
    } finally {
      setLoading(false);
    }
  }, [venueId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function autoDetectFromMapsUrl(rawUrl?: string) {
    const targetUrl = (rawUrl ?? googleMapsUrl).trim();
    if (!targetUrl) return;
    setResolvingMaps(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/maps/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: targetUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read Google Maps link.");
      setGoogleMapsUrl(targetUrl);
      setLat(String(data.lat));
      setLng(String(data.lng));
      if (data.city) setCity(String(data.city));
      if (data.locality) setLocality(String(data.locality));
      if (data.address) setAddress(String(data.address));
      setMsg({
        type: "ok",
        text: data.geocodeMatched
          ? "Location detected! Review or edit City, Locality, and Address below, then Save."
          : "Coordinates detected from Google Maps link. Please enter/verify City, Locality, and Address below.",
      });
    } catch (err) {
      setMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Auto-detect failed.",
      });
    } finally {
      setResolvingMaps(false);
    }
  }

  async function saveCard(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const trimmedSlug = slug.trim().toLowerCase();
    if (name.trim().length < 2) {
      setMsg({ type: "err", text: "Venue name must be at least 2 characters." });
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug) || trimmedSlug.length < 3) {
      setMsg({
        type: "err",
        text: "URL slug must be at least 3 chars using lowercase letters, numbers, and hyphens only.",
      });
      return;
    }
    if (supportPhone.trim() && !/^\+?[\d\s-]{8,20}$/.test(supportPhone.trim())) {
      setMsg({ type: "err", text: "Enter a valid support phone number (8–20 digits)." });
      return;
    }
    const photosList = photosText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const p of photosList) {
      try {
        const u = new URL(p);
        if (u.protocol !== "https:") throw new Error("not https");
      } catch {
        setMsg({
          type: "err",
          text: `Invalid photo URL "${p}". Every photo URL must start with https://.`,
        });
        return;
      }
    }
    const stepNum = Number(slotStep) || 60;
    const minNum = Number(minBooking) || 60;
    const maxNum = Number(maxBooking) || 360;
    const advNum = Number(advanceDays) || 7;
    const appNum = Number(approvalMin) || 15;
    if (appNum < 5 || appNum > 120) {
      setMsg({ type: "err", text: "Approval deadline must be between 5 and 120 minutes." });
      return;
    }
    if (advNum < 1 || advNum > 60) {
      setMsg({ type: "err", text: "Advance booking window must be between 1 and 60 days." });
      return;
    }
    if (minNum > maxNum) {
      setMsg({ type: "err", text: "Minimum booking duration cannot exceed maximum duration." });
      return;
    }
    if (minNum % stepNum !== 0 || maxNum % stepNum !== 0) {
      setMsg({
        type: "err",
        text: `Min (${minNum}m) and Max (${maxNum}m) durations must be multiples of Slot size (${stepNum}m).`,
      });
      return;
    }
    setBusy(true);
    try {
      const photos = photosText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const amenities = amenitiesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch(`/api/admin/venues/${venueId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim().toLowerCase(),
          description: description.trim(),
          address: address.trim(),
          city: city.trim(),
          locality: locality.trim(),
          googleMapsUrl: googleMapsUrl.trim() || null,
          lat: lat.trim() ? Number(lat.trim()) : null,
          lng: lng.trim() ? Number(lng.trim()) : null,
          supportPhone: supportPhone.trim(),
          amenities,
          photos,
          reservationFeeMode: feeMode,
          approvalDeadlineMinutes: Number(approvalMin) || 15,
          advanceBookingDays: Number(advanceDays) || 7,
          slotStepMinutes: Number(slotStep) || 60,
          minBookingMinutes: Number(minBooking) || 60,
          maxBookingMinutes: Number(maxBooking) || 360,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save venue card");
      setMsg({ type: "ok", text: "Venue card & policies saved." });
      await load();
      await onUpdated();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(target: "ACTIVE" | "PAUSED") {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/venues/${venueId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: target }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Status update failed");
      setMsg({
        type: "ok",
        text: target === "ACTIVE" ? "Venue is now LIVE on Discovery!" : "Venue paused as draft.",
      });
      await load();
      await onUpdated();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Update failed" });
    } finally {
      setBusy(false);
    }
  }

  async function addGround(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (resCode.trim().length < 1 || resCode.trim().length > 20) {
      setMsg({ type: "err", text: "Ground code must be 1–20 characters (e.g. G1)." });
      return;
    }
    if (resName.trim().length < 2) {
      setMsg({ type: "err", text: "Ground name must be at least 2 characters." });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/owner/venues/${venueId}/resources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sportSlug: "cricket",
          code: resCode.trim().toUpperCase(),
          name: resName.trim(),
          surfaceType: resSurface.trim() || undefined,
          dimensions: resDims.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add ground");
      setResCode("");
      setResName("");
      setResSurface("");
      setResDims("");
      setMsg({ type: "ok", text: `Added ground ${data.resource.code}.` });
      await load();
      await onUpdated();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Failed" });
    } finally {
      setBusy(false);
    }
  }

  async function addPackage(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (pkgCode.trim().length < 2) {
      setMsg({ type: "err", text: "Package code must be at least 2 characters." });
      return;
    }
    if (pkgName.trim().length < 2) {
      setMsg({ type: "err", text: "Package name must be at least 2 characters." });
      return;
    }
    const mult = Number(pkgMultiplier);
    if (!Number.isFinite(mult) || mult < 0.5 || mult > 3) {
      setMsg({ type: "err", text: "Bundle multiplier must be between 0.5 and 3.0." });
      return;
    }
    if (!pkgWhole && pkgResourceIds.length === 0) {
      setMsg({ type: "err", text: "Select at least one ground or enable Whole Venue Package." });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/owner/venues/${venueId}/packages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: pkgCode.trim().toUpperCase(),
          name: pkgName.trim(),
          isWholeVenue: pkgWhole,
          bundleMultiplier: Number(pkgMultiplier) || 1.0,
          resourceIds: pkgWhole ? [] : pkgResourceIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create package");
      setPkgCode("");
      setPkgName("");
      setPkgWhole(false);
      setPkgMultiplier("1.0");
      setPkgResourceIds([]);
      setMsg({ type: "ok", text: `Added package ${data.package.name}.` });
      await load();
      await onUpdated();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Failed" });
    } finally {
      setBusy(false);
    }
  }

  async function saveSchedule(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const [hh, mm] = openTime.split(":").map(Number);
      const openMinuteOfDay = (hh || 0) * 60 + (mm || 0);
      const totalOperatingMinutes = Math.min(1440, Math.max(60, Math.round(Number(hoursOpen) * 60)));

      const res = await fetch(`/api/owner/venues/${venueId}/schedules`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dayOfWeek: null,
          openMinuteOfDay,
          totalOperatingMinutes,
          isClosed: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save schedule");
      setMsg({ type: "ok", text: "Operating hours saved." });
      await load();
      await onUpdated();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Failed" });
    } finally {
      setBusy(false);
    }
  }

  async function addPricingRule(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const startNum = Number(startOffset);
    const endNum = Number(endOffset);
    const rateNum = Number(rateRupees);
    if (
      !Number.isFinite(startNum) ||
      !Number.isFinite(endNum) ||
      startNum < 0 ||
      endNum > 1440 ||
      startNum >= endNum
    ) {
      setMsg({
        type: "err",
        text: "Start offset must be less than end offset within 0–1440 minutes (e.g. 0 to 1200).",
      });
      return;
    }
    if (!Number.isFinite(rateNum) || rateNum < 100) {
      setMsg({ type: "err", text: "Hourly rate must be at least ₹100." });
      return;
    }
    if (priceLabel.trim().length < 2) {
      setMsg({ type: "err", text: "Pricing rule label must be at least 2 characters." });
      return;
    }
    if (priceReason.trim().length < 3) {
      setMsg({ type: "err", text: "Enter an audit reason (min 3 characters)." });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/owner/venues/${venueId}/pricing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dayType,
          startMinute: Number(startOffset),
          endMinute: Number(endOffset),
          ratePerHourPaise: Math.round(Number(rateRupees) * 100),
          label: priceLabel.trim(),
          isPeak,
          reason: priceReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add pricing rule");
      setMsg({ type: "ok", text: "Pricing rule added and logged to history." });
      await load();
      await onUpdated();
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Failed" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border-2 border-[#0F172A] bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#3F6212]">
            Venue ID &amp; Card Builder
          </p>
          <h2 className="text-lg font-extrabold text-[#0F172A]">
            {venue ? `${venue.name} ` : "Loading..."}
            {venue && (
              <span className="ml-1 font-mono text-xs font-medium text-slate-500">
                /{venue.slug}
              </span>
            )}
          </h2>
          {venue && (
            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
              ID: {venue.id}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {venue && venue.status === "ACTIVE" && (
            <a
              href={`/venues/${venue.slug}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              View Live Card <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          {venue && venue.status !== "ACTIVE" ? (
            <button
              type="button"
              disabled={busy || !readiness?.readyToPublish}
              onClick={() => void toggleStatus("ACTIVE")}
              className="rounded-lg bg-[#A3E635] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Publish Live
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void toggleStatus("PAUSED")}
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              Pause (Draft)
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close builder"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {readiness && (
        <div className="mt-4 flex flex-wrap gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs">
          {[
            { label: `Grounds (${readiness.resourceCount})`, ok: readiness.resourceCount > 0 },
            { label: `Packages (${readiness.packageCount})`, ok: readiness.packageCount > 0 },
            { label: `Schedule (${readiness.scheduleCount})`, ok: readiness.scheduleCount > 0 },
            { label: `Pricing (${readiness.pricingRuleCount})`, ok: readiness.pricingRuleCount > 0 },
          ].map((item) => (
            <span
              key={item.label}
              className={`inline-flex items-center gap-1.5 font-semibold ${
                item.ok ? "text-emerald-700" : "text-slate-500"
              }`}
            >
              {item.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Circle className="h-3.5 w-3.5" />
              )}
              {item.label}
            </span>
          ))}
        </div>
      )}

      {msg && (
        <div
          className={`mt-3 rounded-xl border px-3.5 py-2 text-xs font-medium ${
            msg.type === "ok"
              ? "border-lime-300 bg-lime-50 text-lime-900"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="mt-4 flex gap-2 border-b border-slate-200">
        {[
          { key: "card" as const, label: "1. Public Card & Policies" },
          { key: "grounds" as const, label: "2. Grounds & Packages" },
          { key: "hours" as const, label: "3. Hours & Pricing" },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-3 py-2 text-xs font-bold transition ${
              tab === t.key
                ? "border-[#0F172A] text-[#0F172A]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="py-8 text-center text-sm text-slate-500">Loading venue setup...</p>
      ) : tab === "card" ? (
        <form onSubmit={saveCard} className="mt-4 space-y-3 text-sm">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Venue name" className="rounded-xl border border-slate-300 px-3 py-2" />
            <input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" title="Lowercase letters, numbers, and hyphens only (e.g. sai-sports-turf)" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().trim())} placeholder="venue-slug" className="rounded-xl border border-slate-300 px-3 py-2 font-mono" />
            <input value={supportPhone} onChange={(e) => setSupportPhone(e.target.value)} placeholder="Support phone (+91...)" className="rounded-xl border border-slate-300 px-3 py-2" />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Google Maps Location Link (auto-detects City, Locality &amp; Address — editable below)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                value={googleMapsUrl}
                onChange={(e) => setGoogleMapsUrl(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (pasted.includes("google") || pasted.includes("goo.gl")) {
                    setTimeout(() => void autoDetectFromMapsUrl(pasted), 50);
                  }
                }}
                placeholder="https://maps.app.goo.gl/... or https://www.google.com/maps/..."
                className="min-w-[240px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={resolvingMaps || !googleMapsUrl.trim()}
                onClick={() => void autoDetectFromMapsUrl()}
                className="rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] hover:bg-slate-800 disabled:opacity-50"
              >
                {resolvingMaps ? "Detecting..." : "Auto-Detect"}
              </button>
            </div>
            {lat && lng && (
              <p className="text-[11px] font-medium text-emerald-700">
                Pin locked: {Number(lat).toFixed(5)}, {Number(lng).toFixed(5)}
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City (auto-filled, editable)" className="rounded-xl border border-slate-300 px-3 py-2" />
            <input value={locality} onChange={(e) => setLocality(e.target.value)} placeholder="Locality / Area (auto-filled, editable)" className="rounded-xl border border-slate-300 px-3 py-2" />
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Full address (auto-filled, editable)" className="rounded-xl border border-slate-300 px-3 py-2" />
            <select value={feeMode} onChange={(e) => setFeeMode(e.target.value as "MANDATORY" | "OPTIONAL" | "NONE")} className="rounded-xl border border-slate-300 px-3 py-2">
              <option value="NONE">Pay at Ground (No Advance)</option>
              <option value="OPTIONAL">Optional Advance Fee</option>
              <option value="MANDATORY">Mandatory Advance Fee</option>
            </select>
          </div>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Venue description shown on the public card" className="w-full rounded-xl border border-slate-300 px-3 py-2" />
          <input value={amenitiesText} onChange={(e) => setAmenitiesText(e.target.value)} placeholder="Amenities (comma-separated, e.g. Floodlights, Parking, Drinking Water, Washrooms)" className="w-full rounded-xl border border-slate-300 px-3 py-2" />
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Card Photo URLs (HTTPS only, one URL per line)
            </label>
            <textarea value={photosText} onChange={(e) => setPhotosText(e.target.value)} rows={2} placeholder="https://example.com/turf-cover.jpg" className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs" />
          </div>
          <div className="grid gap-3 sm:grid-cols-5">
            <label className="text-xs text-slate-600">Approval (min)
              <input type="number" min={5} max={120} value={approvalMin} onChange={(e) => setApprovalMin(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm" />
            </label>
            <label className="text-xs text-slate-600">Advance days
              <input type="number" min={1} max={60} value={advanceDays} onChange={(e) => setAdvanceDays(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm" />
            </label>
            <label className="text-xs text-slate-600">Slot size (min)
              <select value={slotStep} onChange={(e) => setSlotStep(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm">
                <option value="60">60 min (1 slot = 1 hr)</option>
                <option value="30">30 min (half-hour)</option>
              </select>
            </label>
            <label className="text-xs text-slate-600">Min duration
              <input type="number" min={30} max={360} value={minBooking} onChange={(e) => setMinBooking(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm" />
            </label>
            <label className="text-xs text-slate-600">Max duration
              <input type="number" min={30} max={720} value={maxBooking} onChange={(e) => setMaxBooking(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-sm" />
            </label>
          </div>
          <button type="submit" disabled={busy} className="rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-bold text-[#A3E635] hover:bg-slate-800 disabled:opacity-50">
            Save Card &amp; Policies
          </button>
        </form>
      ) : tab === "grounds" ? (
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Physical Grounds ({resources.length})</h3>
            <form onSubmit={addGround} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-2">
              <input required placeholder="Code (e.g. G1)" value={resCode} onChange={(e) => setResCode(e.target.value.toUpperCase())} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono" />
              <input required placeholder="Name (e.g. Ground 1)" value={resName} onChange={(e) => setResName(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
              <input placeholder="Surface (e.g. Box Turf)" value={resSurface} onChange={(e) => setResSurface(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
              <input placeholder="Dimensions (e.g. 100×55 ft)" value={resDims} onChange={(e) => setResDims(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
              <button type="submit" disabled={busy} className="sm:col-span-2 rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-[#A3E635]">
                + Add Ground
              </button>
            </form>
            <ul className="space-y-1.5 text-xs">
              {resources.map((r) => (
                <li key={r.id} className="rounded-lg border border-slate-200 px-3 py-2">
                  <strong className="font-mono">{r.code}</strong> · {r.name}
                  {r.dimensions ? ` · ${r.dimensions}` : ""}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Bookable Packages ({packages.length})</h3>
            <form onSubmit={addPackage} className="space-y-2 rounded-xl border border-slate-200 p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input required placeholder="Code (e.g. SINGLE-G1)" value={pkgCode} onChange={(e) => setPkgCode(e.target.value.toUpperCase())} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono" />
                <input required placeholder="Name (e.g. Ground 1)" value={pkgName} onChange={(e) => setPkgName(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={pkgWhole} onChange={(e) => setPkgWhole(e.target.checked)} />
                  Whole Venue Package
                </label>
                <label className="inline-flex items-center gap-1.5">
                  Multiplier
                  <input type="number" step="0.05" min="0.5" max="3" value={pkgMultiplier} onChange={(e) => setPkgMultiplier(e.target.value)} className="w-16 rounded border border-slate-300 px-1.5 py-0.5" />
                </label>
              </div>
              {!pkgWhole && resources.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  {resources.map((r) => (
                    <label key={r.id} className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1">
                      <input
                        type="checkbox"
                        checked={pkgResourceIds.includes(r.id)}
                        onChange={(e) =>
                          setPkgResourceIds((prev) =>
                            e.target.checked
                              ? [...prev, r.id]
                              : prev.filter((id) => id !== r.id)
                          )
                        }
                      />
                      {r.code}
                    </label>
                  ))}
                </div>
              )}
              <button type="submit" disabled={busy || (!pkgWhole && pkgResourceIds.length === 0)} className="w-full rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-[#A3E635] disabled:opacity-45">
                + Add Package
              </button>
            </form>
            <ul className="space-y-1.5 text-xs">
              {packages.map((p) => (
                <li key={p.id} className="rounded-lg border border-slate-200 px-3 py-2">
                  <strong className="font-mono">{p.code}</strong> · {p.name}
                  {p.isWholeVenue ? " · Whole Venue" : ""} (×{p.bundleMultiplier})
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Operating Hours ({schedules.length})</h3>
            <form onSubmit={saveSchedule} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-slate-600">Opening Time (24h)
                  <input type="time" value={openTime} onChange={(e) => setOpenTime(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
                <label className="text-xs text-slate-600">Hours Open / Day
                  <input type="number" min={1} max={24} value={hoursOpen} onChange={(e) => setHoursOpen(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
                </label>
              </div>
              <button type="submit" disabled={busy} className="w-full rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-[#A3E635]">
                Save Default Schedule (All Days)
              </button>
            </form>
            {schedules.map((s) => (
              <p key={s.id} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                {s.dayOfWeek === null ? "All days" : `Day ${s.dayOfWeek}`}: opens{" "}
                <strong>{minuteToTimeLabel(s.openMinuteOfDay)}</strong> for{" "}
                <strong>{Math.round(s.totalOperatingMinutes / 60)} hrs</strong>
              </p>
            ))}
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Pricing Rules ({pricingRules.length})</h3>
            {(() => {
              const defSched = schedules.find((s) => s.dayOfWeek === null);
              if (!defSched) return null;
              const maxEnd = defSched.totalOperatingMinutes;
              const covered = (dt: "WEEKDAY" | "WEEKEND") => {
                const rules = pricingRules
                  .filter((r) => r.dayType === dt)
                  .sort((a, b) => a.startMinute - b.startMinute);
                let cursor = 0;
                for (const r of rules) {
                  if (r.startMinute > cursor) break;
                  if (r.endMinute > cursor) cursor = r.endMinute;
                }
                return cursor;
              };
              const wdEnd = covered("WEEKDAY");
              const weEnd = covered("WEEKEND");
              if (wdEnd >= maxEnd && weEnd >= maxEnd) return null;
              return (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
                  <strong>Pricing gap detected:</strong> Operating hours run{" "}
                  <strong>0–{maxEnd}m</strong>, but{" "}
                  {wdEnd < maxEnd ? `WEEKDAY stops at ${wdEnd}m ` : ""}
                  {weEnd < maxEnd ? `WEEKEND stops at ${weEnd}m` : ""}. Slots
                  after those offsets will show <em>No rate</em> until covered!
                </div>
              );
            })()}
            <p className="text-[11px] text-slate-500">
              Enter the rate per <strong>full hour (₹/hr)</strong>. With 60-min slots (default), 1 slot = exact hourly rate entered below. (If using 30-min slots, each half-hour slot is automatically half.)
            </p>
            <form onSubmit={addPricingRule} className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs">
              <div className="grid gap-2 sm:grid-cols-3">
                <select value={dayType} onChange={(e) => setDayType(e.target.value as "WEEKDAY" | "WEEKEND")} className="rounded-lg border border-slate-300 px-2 py-1.5">
                  <option value="WEEKDAY">WEEKDAY</option>
                  <option value="WEEKEND">WEEKEND</option>
                </select>
                <input required placeholder="Label" value={priceLabel} onChange={(e) => setPriceLabel(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5" />
                <input required type="number" min={100} placeholder="₹ / hour" value={rateRupees} onChange={(e) => setRateRupees(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5" />
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <input type="number" min={0} max={1410} placeholder="Start offset (min)" value={startOffset} onChange={(e) => setStartOffset(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5" />
                <input type="number" min={30} max={1440} placeholder="End offset (min)" value={endOffset} onChange={(e) => setEndOffset(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5" />
                <label className="inline-flex items-center gap-1.5 px-2">
                  <input type="checkbox" checked={isPeak} onChange={(e) => setIsPeak(e.target.checked)} />
                  Peak hour
                </label>
              </div>
              <input required minLength={3} placeholder="Audit reason (e.g. Initial launch rate)" value={priceReason} onChange={(e) => setPriceReason(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
              <button type="submit" disabled={busy} className="w-full rounded-lg bg-[#0F172A] px-3 py-1.5 text-xs font-bold text-[#A3E635]">
                + Add Pricing Rule
              </button>
            </form>
            <ul className="space-y-1.5 text-xs">
              {pricingRules.map((r) => (
                <li key={r.id} className="rounded-lg border border-slate-200 px-3 py-2">
                  <strong>{r.dayType}</strong> · {r.label} ({r.startMinute}–{r.endMinute}m) ·{" "}
                  <strong>₹{Math.round(r.ratePerHourPaise / 100)}/hr</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
