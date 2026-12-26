"use client";

import { useCallback, useEffect, useState } from "react";

interface OwnerRow {
  id: string;
  businessName: string;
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
  reservationFeeMode: string;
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
  const [msg, setMsg] = useState<string | null>(null);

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
      setMsg("Dispute resolved and recorded in audit trail.");
      await loadAll();
    }
  }

  return (
    <div className="space-y-6">
      <header className="rounded-2xl bg-[#0F172A] px-6 py-5 text-white">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#A3E635]">
          Bookyourplace (BYT) · Super Admin Marketplace Console
        </p>
        <h1 className="mt-1 text-2xl font-bold">
          Owners, Venues, Disputes & Commission Ledger
        </h1>
      </header>

      {msg && (
        <div className="rounded-xl border border-lime-300 bg-lime-50 px-4 py-3 text-sm text-lime-900">
          {msg}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">
          Registered Owners ({owners.length})
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2 pr-4">Business</th>
                <th className="py-2 pr-4">Commission %</th>
                <th className="py-2 pr-4 text-right">Accrued</th>
                <th className="py-2 pr-4 text-right">Settled</th>
                <th className="py-2 text-right">Balance Due</th>
              </tr>
            </thead>
            <tbody>
              {owners.map((o) => (
                <tr key={o.id} className="border-b border-slate-100">
                  <td className="py-2.5 pr-4 font-semibold">{o.businessName}</td>
                  <td className="py-2.5 pr-4">{o.commissionRateBps / 100}%</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">
                    {inr(o.commissionBalance.accruedPaise)}
                  </td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">
                    {inr(o.commissionBalance.settledPaise)}
                  </td>
                  <td className="py-2.5 text-right font-bold tabular-nums">
                    {inr(o.commissionBalance.balanceDuePaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">
          Registered Venues ({venues.length})
        </h2>
        <ul className="mt-3 space-y-2 text-sm">
          {venues.map((v) => (
            <li
              key={v.id}
              className="flex flex-wrap items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-4 py-2.5"
            >
              <span className="font-semibold text-slate-900">{v.name}</span>
              <span className="text-xs text-slate-600">
                {v.city || "—"} · {v.timezone} · Fee: {v.reservationFeeMode}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-slate-900">
          Disputes Inbox ({disputes.length})
        </h2>
        {disputes.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No disputes reported.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {disputes.map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-orange-200 bg-orange-50/70 p-4"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {d.category} · {d.status}
                  </p>
                  <p className="text-xs text-slate-700">{d.description}</p>
                </div>
                {(d.status === "OPEN" || d.status === "UNDER_REVIEW") && (
                  <button
                    onClick={() => void resolveDispute(d.id)}
                    className="rounded-xl bg-[#0F172A] px-4 py-2 text-xs font-bold text-[#A3E635]"
                  >
                    Resolve Dispute
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
