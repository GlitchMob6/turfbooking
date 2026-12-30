"use client";

import { useCallback, useEffect, useState } from "react";
import { VenueBuilderPanel } from "./VenueBuilderPanel";

interface OwnerRow {
  id: string;
  businessName: string;
  email?: string;
  ownerName?: string;
  status?: "ACTIVE" | "SUSPENDED" | "INACTIVE";
  isActive?: boolean;
  venueCount?: number;
  commissionRateBps: number;
  commissionBalance: {
    accruedPaise: number;
    settledPaise: number;
    balanceDuePaise: number;
  };
}

interface VenueRow {
  id: string;
  name: string;
  slug: string;
  city: string;
  timezone: string;
  status: "ACTIVE" | "PAUSED" | "INACTIVE";
  reservationFeeMode: string;
  ownerBusinessName?: string;
  readiness?: {
    resourceCount: number;
    packageCount: number;
    scheduleCount: number;
    pricingRuleCount: number;
    readyToPublish: boolean;
  };
}

interface DisputeRow {
  id: string;
  bookingId: string;
  category: string;
  description: string;
  status: string;
}

function inr(paise: number) {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

export function SuperAdminMarketplaceClient() {
  const [owners, setOwners] = useState<OwnerRow[]>([]);
  const [venues, setVenues] = useState<VenueRow[]>([]);
  const [disputes, setDisputes] = useState<DisputeRow[]>([]);
  const [editingVenueId, setEditingVenueId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Create Owner Credentials form
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [ownerBusiness, setOwnerBusiness] = useState("");
  const [creatingOwner, setCreatingOwner] = useState(false);

  // Register Venue draft form
  const [venueOwnerId, setVenueOwnerId] = useState("");
  const [venueName, setVenueName] = useState("");
  const [venueSlug, setVenueSlug] = useState("");
  const [venueCity, setVenueCity] = useState("");
  const [creatingVenue, setCreatingVenue] = useState(false);

  const loadAll = useCallback(async () => {
    const [oRes, vRes, dRes] = await Promise.all([
      fetch("/api/admin/owners"),
      fetch("/api/admin/venues"),
      fetch("/api/admin/disputes"),
    ]);
    if (oRes.ok) setOwners(((await oRes.json()).items || []) as OwnerRow[]);
    if (vRes.ok) setVenues(((await vRes.json()).items || []) as VenueRow[]);
    if (dRes.ok) setDisputes(((await dRes.json()).items || []) as DisputeRow[]);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      const [oRes, vRes, dRes] = await Promise.all([
        fetch("/api/admin/owners"),
        fetch("/api/admin/venues"),
        fetch("/api/admin/disputes"),
      ]);
      if (!active) return;
      if (oRes.ok) setOwners(((await oRes.json()).items || []) as OwnerRow[]);
      if (vRes.ok) setVenues(((await vRes.json()).items || []) as VenueRow[]);
      if (dRes.ok) setDisputes(((await dRes.json()).items || []) as DisputeRow[]);
    })();
    return () => {
      active = false;
    };
  }, []);

  async function createOwner(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (ownerName.trim().length < 2) {
      setMsg({ type: "err", text: "Owner full name must be at least 2 characters." });
      return;
    }
    if (ownerBusiness.trim().length < 2) {
      setMsg({ type: "err", text: "Business name must be at least 2 characters." });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail.trim())) {
      setMsg({ type: "err", text: "Enter a valid owner email address." });
      return;
    }
    if (ownerPassword.length < 10) {
      setMsg({ type: "err", text: "Owner password must be at least 10 characters." });
      return;
    }
    setCreatingOwner(true);
    try {
      const res = await fetch("/api/admin/owners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: ownerName.trim(),
          email: ownerEmail.trim(),
          password: ownerPassword,
          businessName: ownerBusiness.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Failed to create owner credentials." });
        return;
      }
      setOwnerName("");
      setOwnerEmail("");
      setOwnerPassword("");
      setOwnerBusiness("");
      setVenueOwnerId(data.owner.id);
      setMsg({
        type: "ok",
        text: `Owner credentials created for ${ownerEmail.trim()}. Now register their venue below.`,
      });
      await loadAll();
    } finally {
      setCreatingOwner(false);
    }
  }

  async function registerVenue(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    const trimmedSlug = venueSlug.trim().toLowerCase();
    if (!venueOwnerId) {
      setMsg({ type: "err", text: "Select an owner before creating a venue." });
      return;
    }
    if (venueName.trim().length < 2) {
      setMsg({ type: "err", text: "Venue name must be at least 2 characters." });
      return;
    }
    if (
      trimmedSlug.length < 3 ||
      trimmedSlug.length > 80 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug)
    ) {
      setMsg({
        type: "err",
        text: "URL slug must be 3–80 chars using lowercase letters, numbers, and hyphens only (e.g. sai-sports-turf). Photo URLs belong inside the Card Builder.",
      });
      return;
    }
    if (venueCity.trim() && venueCity.trim().length < 2) {
      setMsg({ type: "err", text: "City must be at least 2 characters if provided." });
      return;
    }
    setCreatingVenue(true);
    try {
      const res = await fetch("/api/admin/venues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerId: venueOwnerId,
          name: venueName.trim(),
          slug: venueSlug.trim().toLowerCase(),
          city: venueCity.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Failed to register venue." });
        return;
      }
      setVenueName("");
      setVenueSlug("");
      setVenueCity("");
      setEditingVenueId(data.venue.id);
      setMsg({
        type: "ok",
        text: `Created draft venue "${data.venue.name}" (/${data.venue.slug}). Fill out the card, grounds, hours & pricing below to publish live.`,
      });
      await loadAll();
    } finally {
      setCreatingVenue(false);
    }
  }

  async function toggleOwnerStatus(o: OwnerRow) {
    const nextStatus = o.status === "ACTIVE" || o.isActive ? "SUSPENDED" : "ACTIVE";
    const res = await fetch(`/api/admin/owners/${o.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Could not update owner status." });
      return;
    }
    setMsg({
      type: "ok",
      text: `${o.businessName} is now ${nextStatus === "ACTIVE" ? "active" : "disabled (sessions revoked)"}.`,
    });
    await loadAll();
  }

  async function deleteOwner(o: OwnerRow) {
    const ok = window.confirm(
      `Permanently delete owner "${o.businessName}"? Empty draft venues (${o.venueCount ?? 0}) will also be cascade-deleted. Owners with historical bookings/ledgers must be disabled instead.`
    );
    if (!ok) return;
    const res = await fetch(`/api/admin/owners/${o.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setMsg({ type: "err", text: data.error || "Could not delete owner." });
      return;
    }
    setMsg({
      type: "ok",
      text: `Deleted owner "${o.businessName}"${data.deletedVenues?.length ? ` and ${data.deletedVenues.length} empty venue(s)` : ""}.`,
    });
    await loadAll();
  }

  async function resolveDispute(disputeId: string) {
    const note = window.prompt("Resolution note (min 5 chars):");
    if (!note || note.trim().length < 5) return;
    const res = await fetch(`/api/admin/disputes/${disputeId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outcome: "RESOLVED_NO_ADJUSTMENT",
        resolutionNote: note.trim(),
      }),
    });
    if (res.ok) {
      setMsg({ type: "ok", text: "Dispute resolved and recorded in audit trail." });
      await loadAll();
    }
  }

  return (
    <div className="space-y-6">
      <header className="rounded-2xl bg-[#0F172A] px-6 py-5 text-white">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#A3E635]">
          BookYourPlay (BYP) · Super Admin Marketplace Console
        </p>
        <h1 className="mt-1 text-2xl font-bold">
          Owners, Venues, Disputes &amp; Commission Ledger
        </h1>
      </header>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "border-lime-300 bg-lime-50 text-lime-900"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <form
          onSubmit={createOwner}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5"
        >
          <h2 className="text-base font-bold text-slate-900">
            Step 1 · Create Owner Credentials
          </h2>
          <p className="text-xs text-slate-500">
            Creates an Owner portal account (email + password; Google login is Customer-only).
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              required
              placeholder="Owner full name"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Business name"
              value={ownerBusiness}
              onChange={(e) => setOwnerBusiness(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              type="email"
              placeholder="Owner email"
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              minLength={10}
              type="password"
              placeholder="Password (min 10 chars)"
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={creatingOwner}
            className="rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-bold text-[#A3E635] hover:bg-slate-800 disabled:opacity-50"
          >
            {creatingOwner ? "Creating..." : "Create Owner Account"}
          </button>
        </form>

        <form
          onSubmit={registerVenue}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5"
        >
          <h2 className="text-base font-bold text-slate-900">
            Step 2 · Create Venue ID (Starts as Draft)
          </h2>
          <p className="text-xs text-slate-500">
            Creates the venue ID &amp; slug in <strong>PAUSED</strong> draft mode until its card, grounds, hours &amp; pricing are complete.
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="text-xs font-medium text-slate-600">
              Owner
              <select
                required
                value={venueOwnerId}
                onChange={(e) => setVenueOwnerId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              >
                <option value="">Select Owner</option>
                {owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.businessName}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Venue Name
              <input
                required
                placeholder="e.g. Sai Sports Turf"
                value={venueName}
                onChange={(e) => {
                  setVenueName(e.target.value);
                  if (!venueSlug) {
                    setVenueSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-|-$/g, "")
                    );
                  }
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>
            <label className="text-xs font-medium text-slate-600">
              URL Slug (no URL / no spaces)
              <input
                required
                pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                title="Lowercase letters, numbers, and hyphens only (e.g. sai-sports-turf)"
                placeholder="e.g. sai-sports-turf"
                value={venueSlug}
                onChange={(e) => setVenueSlug(e.target.value.toLowerCase().trim())}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
              />
              <span className="mt-0.5 block text-[10px] text-slate-400">
                Add photo URLs in the next step inside the Venue Card Builder.
              </span>
            </label>
            <label className="text-xs font-medium text-slate-600">
              City
              <input
                placeholder="e.g. Nashik"
                value={venueCity}
                onChange={(e) => setVenueCity(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={creatingVenue || !venueOwnerId}
            className="rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#84CC16] disabled:opacity-50"
          >
            {creatingVenue ? "Creating Draft..." : "Create Draft Venue"}
          </button>
        </form>
      </div>

      {editingVenueId && (
        <VenueBuilderPanel
          venueId={editingVenueId}
          onClose={() => setEditingVenueId(null)}
          onUpdated={loadAll}
        />
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">
          Registered Owners ({owners.length})
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-4">Business / Login</th>
                <th className="py-2 pr-4">Venues</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Commission %</th>
                <th className="py-2 pr-4 text-right">Balance Due</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {owners.map((o) => {
                const active = o.status ? o.status === "ACTIVE" : o.isActive !== false;
                return (
                  <tr key={o.id}>
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold text-slate-900">{o.businessName}</p>
                      <p className="text-[11px] text-slate-500">{o.email || "—"}</p>
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums">{o.venueCount ?? 0}</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {active ? "ACTIVE" : "DISABLED"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums">
                      {(o.commissionRateBps / 100).toFixed(2)}%
                    </td>
                    <td className="py-2.5 pr-4 text-right font-bold tabular-nums text-slate-900">
                      {inr(o.commissionBalance.balanceDuePaise)}
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void toggleOwnerStatus(o)}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {active ? "Disable" : "Re-enable"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteOwner(o)}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {owners.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-sm text-slate-500">
                    No owners yet. Create your first real owner account above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">
          Registered Venues ({venues.length})
        </h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {venues.map((v) => (
            <div key={v.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900">{v.name}</p>
                  <p className="font-mono text-[11px] text-slate-500">/{v.slug}</p>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    v.status === "ACTIVE"
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {v.status === "ACTIVE" ? "LIVE" : "DRAFT"}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                {v.ownerBusinessName ? `${v.ownerBusinessName} · ` : ""}
                {v.city || "City unset"} · {v.reservationFeeMode}
              </p>
              {v.readiness && (
                <p className="mt-2 text-[11px] text-slate-600 tabular-nums">
                  {v.readiness.resourceCount}G · {v.readiness.packageCount}P ·{" "}
                  {v.readiness.scheduleCount}H · {v.readiness.pricingRuleCount}R
                </p>
              )}
              <button
                type="button"
                onClick={() => setEditingVenueId(v.id)}
                className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:border-[#0F172A] hover:bg-slate-50"
              >
                Configure Card &amp; Publish
              </button>
            </div>
          ))}
          {venues.length === 0 && (
            <p className="py-4 text-sm text-slate-500">
              No venues yet. Create an owner above, then register a draft venue.
            </p>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">
          Disputes Queue ({disputes.length})
        </h2>
        <div className="mt-3 space-y-2">
          {disputes.map((d) => (
            <div
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-sm"
            >
              <div>
                <p className="font-semibold text-slate-900">
                  {d.category} · {d.status}
                </p>
                <p className="text-xs text-slate-600">{d.description}</p>
              </div>
              {d.status !== "RESOLVED_NO_ADJUSTMENT" &&
                d.status !== "RESOLVED_ADJUSTED" && (
                  <button
                    type="button"
                    onClick={() => void resolveDispute(d.id)}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Resolve
                  </button>
                )}
            </div>
          ))}
          {disputes.length === 0 && (
            <p className="text-sm text-slate-500">No open disputes.</p>
          )}
        </div>
      </section>
    </div>
  );
}
