"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Building2,
  ChevronDown,
  LogOut,
  Smartphone,
  UserCircle2,
  CalendarCheck,
} from "lucide-react";
import {
  MobileLoginModal,
  type ClientUser,
} from "@/components/auth/MobileLoginModal";

export function BytHeader() {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalStep, setModalStep] = useState<"PHONE" | "LINK_PHONE">("PHONE");
  const [user, setUser] = useState<ClientUser | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setUser((data.user as ClientUser | null) ?? null);
        }
      })
      .catch(() => {
        // Ignore silent auth check failures on public pages
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    if (menuOpen) {
      document.addEventListener("mousedown", handleOutside);
      document.addEventListener("keydown", handleEsc);
    }
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [menuOpen]);

  async function handleLogout() {
    setMenuOpen(false);
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    router.refresh();
  }

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="inline-flex h-8 items-center justify-center rounded-lg bg-[#0F172A] px-2">
              <Image
                src="/brand/byp-logo.png"
                alt="BYP"
                width={40}
                height={19}
                priority
                className="h-[18px] w-auto object-contain"
              />
            </span>
            <span className="font-display text-[17px] font-extrabold tracking-[-0.025em] text-[#0F172A]">
              BookYourPlay
            </span>
          </Link>

          <nav className="flex items-center gap-1 sm:gap-2">
            <Link
              href="/"
              className="hidden rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-[#0F172A] sm:inline-flex"
            >
              Grounds
            </Link>
            <Link
              href="/bookings"
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-[#0F172A]"
            >
              My Bookings
            </Link>

            <div className="relative ml-1" ref={dropdownRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                  user
                    ? "border border-slate-300 bg-white text-[#0F172A] hover:border-[#0F172A] hover:bg-slate-50"
                    : "bg-[#A3E635] text-[#0F172A] hover:bg-[#84CC16]"
                }`}
              >
                {user ? (
                  <>
                    <UserCircle2 className="h-4 w-4 text-[#3F6212]" />
                    <span className="max-w-[110px] truncate">
                      {user.username || user.email || "Player"}
                    </span>
                  </>
                ) : (
                  <span>Sign In</span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${menuOpen ? "rotate-180" : ""}`}
                />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl"
                >
                  {user ? (
                    <>
                      <div className="border-b border-slate-100 px-3.5 py-2.5">
                        <p className="truncate text-sm font-semibold text-[#0F172A]">
                          {user.username || "Player"}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {user.phoneE164 || user.email || ""}
                        </p>
                      </div>
                      <Link
                        href="/bookings"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-[#0F172A]"
                      >
                        <CalendarCheck className="h-4 w-4 text-slate-500" />
                        My Bookings
                      </Link>
                      <Link
                        href="/account"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-[#0F172A]"
                      >
                        <UserCircle2 className="h-4 w-4 text-slate-500" />
                        Account &amp; Profile
                      </Link>
                      {user.needsPhone && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            setModalStep("LINK_PHONE");
                            setModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-medium text-[#3F6212] hover:bg-lime-50"
                        >
                          <Smartphone className="h-4 w-4" />
                          Verify Mobile Number
                        </button>
                      )}
                      <Link
                        href="/portal"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-[#0F172A]"
                      >
                        <Building2 className="h-4 w-4 text-slate-500" />
                        Portal Login
                      </Link>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleLogout()}
                        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-medium text-rose-600 hover:bg-rose-50"
                      >
                        <LogOut className="h-4 w-4" />
                        Log Out
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          setModalStep("PHONE");
                          setModalOpen(true);
                        }}
                        className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-slate-50"
                      >
                        <UserCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#3F6212]" />
                        <div>
                          <p className="text-sm font-semibold text-[#0F172A]">
                            Marketplace Login
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Players · Sign in with Google
                          </p>
                        </div>
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <Link
                        href="/portal"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-start gap-2.5 px-3.5 py-2.5 transition hover:bg-slate-50"
                      >
                        <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                        <div>
                          <p className="text-sm font-semibold text-[#0F172A]">
                            Portal Login
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Owners, Managers, Staff &amp; Admin
                          </p>
                        </div>
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
          </nav>
        </div>
      </header>

      <MobileLoginModal
        open={modalOpen}
        initialStep={modalStep}
        onClose={() => setModalOpen(false)}
        onSuccess={(loggedIn) => {
          setUser(loggedIn);
          setModalOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}
