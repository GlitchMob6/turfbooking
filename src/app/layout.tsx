import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { APP_CONFIG } from "@/lib/config";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#15803d",
};

export const metadata: Metadata = {
  title: `${APP_CONFIG.brandName} — Cricket Turf Booking`,
  description:
    "Book Turfs A, B, and C (6 grounds) in 30-minute slots from 5:30 AM to 1:30 AM IST. 5-day rolling pre-booking, instant Razorpay & Pay-at-Turf confirmation.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-[#f6f8f7] text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
