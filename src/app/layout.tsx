import type { Metadata, Viewport } from "next";
import { Inter, Manrope } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#0F172A",
};

export const metadata: Metadata = {
  title: "Bookyourplace (BYT) — Multi-Vendor Cricket Turf & Ground Marketplace",
  description:
    "Discover top-rated cricket grounds and sports venues, request single or combined-ground packages with manual venue approval, transparent postpaid receipts, and verified reviews.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${manrope.variable}`}>
      <body className="min-h-screen bg-[#F4F6F9] text-[#0F172A] antialiased">
        {children}
      </body>
    </html>
  );
}
