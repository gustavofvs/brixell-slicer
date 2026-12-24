import { join } from "node:path";
import type { NextConfig } from "next";
import { LAUNCHED } from "./src/lib/launch";

const repo = join(import.meta.dirname, "../..");
const supabase = "https://kaejkonnbnhciplaakxq.supabase.co";
const dev = process.env.NODE_ENV === "development";

const csp = [
  "default-src 'self'",
  // Next writes small inline scripts into each static page; the engine is WebAssembly.
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // The account's picture comes from Google.
  "img-src 'self' data: blob: https://lh3.googleusercontent.com",
  "media-src 'self'",
  "font-src 'self'",
  `connect-src 'self' blob: ${supabase}${dev ? " ws:" : ""}`,
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export default {
  // Shares Brix's movements with the desktop app.
  turbopack: { root: repo },
  outputFileTracingRoot: repo,
  // One page for lost addresses, since each language has its own layout.
  experimental: { globalNotFound: true },
  poweredByHeader: false,
  reactStrictMode: true,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        ...(LAUNCHED ? [] : [{ key: "X-Robots-Tag", value: "noindex" }]),
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    },
    { source: "/app/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] },
    { source: "/media/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }] },
  ],
} satisfies NextConfig;
