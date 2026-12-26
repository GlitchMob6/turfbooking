import Link from "next/link";

export function BytHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-11 items-center justify-center rounded-xl bg-[#0F172A] text-xs font-extrabold tracking-tight text-[#A3E635]">
            BYT
          </span>
          <span className="font-display text-lg font-extrabold tracking-tight text-[#0F172A]">
            Bookyourplace
          </span>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/"
            className="hidden rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 sm:inline-flex"
          >
            Discover
          </Link>
          <Link
            href="/bookings"
            className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
          >
            My Bookings
          </Link>
          <Link
            href="/portal"
            className="rounded-xl bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-[#A3E635] transition hover:bg-[#1E293B] sm:text-sm"
          >
            Partner Portal
          </Link>
        </nav>
      </div>
    </header>
  );
}
