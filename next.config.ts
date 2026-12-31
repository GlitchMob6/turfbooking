import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";
const isCloudflareBuild = process.env.CLOUDFLARE_BUILD === "1";

const cspHeader = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://accounts.google.com https://sdk.cashfree.com https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://accounts.google.com https://api.cashfree.com https://sandbox.cashfree.com https://api.razorpay.com https://lumberjack.razorpay.com",
  "frame-src https://accounts.google.com https://api.cashfree.com https://sandbox.cashfree.com https://api.razorpay.com https://checkout.razorpay.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self)" },
  { key: "Content-Security-Policy", value: cspHeader },
  ...(isProd
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  ...(isCloudflareBuild ? {} : { output: "standalone" }),
  poweredByHeader: false,
  images: {
    unoptimized: isCloudflareBuild,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
    ],
  },
  serverExternalPackages: isCloudflareBuild
    ? ["postgres"]
    : ["@electric-sql/pglite", "postgres"],
  ...(isCloudflareBuild
    ? {
        turbopack: {
          resolveAlias: {
            "./pglite-runtime": "./src/db/pglite-stub.ts",
          },
        },
      }
    : {}),
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
