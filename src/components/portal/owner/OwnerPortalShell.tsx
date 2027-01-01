"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  CalendarClock,
  ClipboardList,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  Tag,
  Users,
} from "lucide-react";
import { OverviewTab } from "./OverviewTab";
import { BookingsTab } from "./BookingsTab";
import { VenueSettingsTab } from "./VenueSettingsTab";
import { SchedulesHolidaysTab } from "./SchedulesHolidaysTab";
import { PricingTab } from "./PricingTab";
import { TeamTab } from "./TeamTab";
import { FinanceTab } from "./FinanceTab";
import {
  formatActionErrorMessage,
  resolveOwnerPortalPermissions,
  safeParseJson,
  shouldApplyScopedResponse,
} from "./ownerUtils";
import type {
  AssignedVenuePermission,
  OwnerDashboardDto,
  OwnerPortalTab,
  OwnerVenueListItem,
} from "./types";

interface OwnerPortalShellProps {
  actorName: string;
  role: "OWNER" | "MANAGER" | "SUPER_ADMIN";
}

export function OwnerPortalShell({ actorName, role }: OwnerPortalShellProps) {
  const router = useRouter();

  const [venues, setVenues] = useState<OwnerVenueListItem[]>([]);
  const [venuesLoading, setVenuesLoading] = useState(true);
  const [venuesError, setVenuesError] = useState<string | null>(null);
  const [venueId, setVenueId] = useState("");
  const [assignedVenues, setAssignedVenues] = useState<
    AssignedVenuePermission[] | null
  >(null);

  const [tab, setTab] = useState<OwnerPortalTab>("overview");
  const [dashboard, setDashboard] = useState<OwnerDashboardDto | null>(null);
  const [dashLoading, setDashLoading] = useState(false);
  const [dashError, setDashError] = useState<string | null>(null);

  const activeVenueIdRef = useRef(venueId);
  const dashReqIdRef = useRef(0);
  const dashAbortRef = useRef<AbortController | null>(null);
  const venuesReqIdRef = useRef(0);
  const venuesAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    activeVenueIdRef.current = venueId;
  }, [venueId]);

  const selectedVenue = useMemo(
    () => venues.find((v) => v.id === venueId) ?? null,
    [venues, venueId]
  );

  const permissions = useMemo(
    () =>
      resolveOwnerPortalPermissions({
        role,
        venueId,
        assignedVenues,
        canViewOwnerFinance: selectedVenue?.canViewOwnerFinance,
      }),
    [role, venueId, assignedVenues, selectedVenue?.canViewOwnerFinance]
  );

  const loadVenuesAndMe = useCallback(async () => {
    venuesAbortRef.current?.abort();
    const controller = new AbortController();
    venuesAbortRef.current = controller;
    const reqId = ++venuesReqIdRef.current;

    setVenuesLoading(true);
    setVenuesError(null);
    try {
      const [vRes, meRes] = await Promise.all([
        fetch("/api/owner/venues", {
          cache: "no-store",
          signal: controller.signal,
        }),
        role === "MANAGER"
          ? fetch("/api/staff/me", {
              cache: "no-store",
              signal: controller.signal,
            })
          : Promise.resolve(null),
      ]);

      const vData = await safeParseJson(vRes);
      if (reqId !== venuesReqIdRef.current) return;
      if (!vRes.ok) {
        throw new Error(
          typeof vData.error === "string"
            ? vData.error
            : "Could not load your assigned venues."
        );
      }
      const list = (Array.isArray(vData.items) ? vData.items : []) as OwnerVenueListItem[];
      setVenues(list);
      setVenueId((prev) =>
        prev && list.some((v) => v.id === prev) ? prev : (list[0]?.id ?? "")
      );

      if (meRes) {
        if (meRes.ok) {
          const meData = await safeParseJson(meRes);
          if (reqId !== venuesReqIdRef.current) return;
          const userObj = meData.user as Record<string, unknown> | undefined;
          const assigned = userObj?.assignedVenues;
          setAssignedVenues(Array.isArray(assigned) ? assigned : null);
        } else {
          setAssignedVenues(null);
        }
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (reqId !== venuesReqIdRef.current) return;
      setVenuesError(
        formatActionErrorMessage(e, "Failed to initialize portal.")
      );
    } finally {
      if (reqId === venuesReqIdRef.current) {
        setVenuesLoading(false);
      }
    }
  }, [role]);

  const loadDashboard = useCallback(async (vId: string) => {
    dashAbortRef.current?.abort();
    if (!vId) {
      setDashboard(null);
      setDashLoading(false);
      setDashError(null);
      return;
    }
    const controller = new AbortController();
    dashAbortRef.current = controller;
    const reqId = ++dashReqIdRef.current;

    setDashLoading(true);
    setDashError(null);
    try {
      const res = await fetch(
        `/api/owner/dashboard?venueId=${encodeURIComponent(vId)}`,
        { cache: "no-store", signal: controller.signal }
      );
      const data = await safeParseJson(res);
      if (
        !shouldApplyScopedResponse({
          requestId: reqId,
          latestRequestId: dashReqIdRef.current,
          requestedVenueId: vId,
          activeVenueId: activeVenueIdRef.current,
        })
      ) {
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : "Failed to load dashboard."
        );
      }
      setDashboard(data as unknown as OwnerDashboardDto);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (
        !shouldApplyScopedResponse({
          requestId: reqId,
          latestRequestId: dashReqIdRef.current,
          requestedVenueId: vId,
          activeVenueId: activeVenueIdRef.current,
        })
      ) {
        return;
      }
      setDashError(formatActionErrorMessage(e, "Error loading dashboard."));
    } finally {
      if (reqId === dashReqIdRef.current) {
        setDashLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadVenuesAndMe();
    }, 0);
    return () => {
      window.clearTimeout(t);
      venuesAbortRef.current?.abort();
    };
  }, [loadVenuesAndMe]);

  useEffect(() => {
    if (!venueId) return;
    const t = window.setTimeout(() => {
      void loadDashboard(venueId);
    }, 0);
    const poll = window.setInterval(() => {
      void loadDashboard(venueId);
    }, 30_000);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(poll);
      dashAbortRef.current?.abort();
    };
  }, [venueId, loadDashboard]);

  const visibleTabs = useMemo(() => {
    const all: Array<{
      id: OwnerPortalTab;
      label: string;
      icon: React.ReactNode;
      visible: boolean;
    }> = [
      {
        id: "overview",
        label: "Overview",
        icon: <LayoutDashboard className="h-4 w-4" />,
        visible: true,
      },
      {
        id: "bookings",
        label: "Bookings",
        icon: <ClipboardList className="h-4 w-4" />,
        visible: true,
      },
      {
        id: "venue",
        label: "Venue & Policies",
        icon: <Building2 className="h-4 w-4" />,
        visible: permissions.canManageVenue,
      },
      {
        id: "schedules",
        label: "Schedules & Holidays",
        icon: <CalendarClock className="h-4 w-4" />,
        visible: permissions.canManageSchedules,
      },
      {
        id: "pricing",
        label: "Pricing",
        icon: <Tag className="h-4 w-4" />,
        visible: permissions.canManagePricing,
      },
      {
        id: "team",
        label: "Team",
        icon: <Users className="h-4 w-4" />,
        visible: permissions.canViewTeam,
      },
      {
        id: "finance",
        label: "Finance & Exports",
        icon: <IndianRupee className="h-4 w-4" />,
        visible: permissions.canViewFinance,
      },
    ];
    return all.filter((t) => t.visible);
  }, [permissions]);

  const activeTab: OwnerPortalTab = visibleTabs.some((t) => t.id === tab)
    ? tab
    : "overview";

  async function handleLogout() {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#0F172A] px-6 py-5 text-white">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#A3E635]">
            BookYourPlay (BYP) · {role} Portal
          </p>
          <h1 className="mt-1 font-display text-2xl font-extrabold">
            Welcome, {actorName}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {venues.length > 0 && (
            <select
              aria-label="Select venue"
              value={venueId}
              onChange={(e) => {
                const nextId = e.target.value;
                dashAbortRef.current?.abort();
                dashReqIdRef.current += 1;
                activeVenueIdRef.current = nextId;
                setDashboard(null);
                setDashError(null);
                setVenueId(nextId);
              }}
              className="min-h-[42px] rounded-xl bg-[#1E293B] px-3 py-2 text-sm text-white outline-none"
            >
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.status})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => {
              void loadVenuesAndMe();
              if (venueId) void loadDashboard(venueId);
            }}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#A3E635] px-4 py-2 text-xs font-extrabold text-[#0F172A] hover:bg-[#84CC16]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <Link
            href="/"
            className="inline-flex min-h-[42px] items-center rounded-xl border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            Live Site
          </Link>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-rose-400/50 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950/50"
          >
            <LogOut className="h-3.5 w-3.5" /> Logout
          </button>
        </div>
      </header>

      {venuesError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-800"
        >
          <p className="font-bold">Unable to load venues</p>
          <p className="mt-1">{venuesError}</p>
        </div>
      )}

      {!venuesLoading && !venuesError && venues.length === 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-950">
          No venues are assigned to your account yet. Venue onboarding and team assignments are managed centrally by BookYourPlay Super Admin.
        </div>
      )}

      {venues.length > 0 && selectedVenue && (
        <>
          <nav
            aria-label="Owner portal sections"
            className="flex gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5"
          >
            {visibleTabs.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                    active
                      ? "bg-[#0F172A] text-[#A3E635]"
                      : "text-slate-600 hover:bg-slate-100 hover:text-[#0F172A]"
                  }`}
                >
                  {item.icon}
                  {item.label}
                  {item.id === "bookings" &&
                    (dashboard?.bookings.pendingApprovalCount ?? 0) > 0 && (
                      <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-[#0F172A]">
                        {dashboard?.bookings.pendingApprovalCount}
                      </span>
                    )}
                </button>
              );
            })}
          </nav>

          {activeTab === "overview" && (
            <OverviewTab
              dashboard={dashboard}
              loading={dashLoading}
              error={dashError}
              onRefresh={() => void loadDashboard(venueId)}
              onNavigateTab={setTab}
              canViewFinance={permissions.canViewFinance}
            />
          )}

          {activeTab === "bookings" && (
            <BookingsTab
              key={venueId}
              venueId={venueId}
              permissions={permissions}
              onDataChanged={() => void loadDashboard(venueId)}
            />
          )}

          {activeTab === "venue" && permissions.canManageVenue && (
            <VenueSettingsTab
              key={venueId}
              venueId={venueId}
              isSuperAdmin={permissions.isSuperAdmin}
              onVenueUpdated={() => {
                void loadVenuesAndMe();
                void loadDashboard(venueId);
              }}
            />
          )}

          {activeTab === "schedules" && permissions.canManageSchedules && (
            <SchedulesHolidaysTab
              key={venueId}
              venueId={venueId}
              timezone={selectedVenue.timezone}
              slotStepMinutes={selectedVenue.slotStepMinutes}
            />
          )}

          {activeTab === "pricing" && permissions.canManagePricing && (
            <PricingTab key={venueId} venueId={venueId} />
          )}

          {activeTab === "team" && permissions.canViewTeam && (
            <TeamTab key={venueId} venueId={venueId} />
          )}

          {activeTab === "finance" && permissions.canViewFinance && (
            <FinanceTab
              key={`${selectedVenue.ownerId}:${venueId}`}
              ownerId={selectedVenue.ownerId}
              venueId={venueId}
              venueSlug={selectedVenue.slug}
            />
          )}
        </>
      )}
    </div>
  );
}
