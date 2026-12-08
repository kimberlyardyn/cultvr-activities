import type { NextConfig } from "next";

// Security headers for every page and API route. The Content-Security-Policy
// is deliberately limited to rules that can't break the app's own scripts:
// no embedding in other sites, no plugins, no foreign <base> or form targets.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Microphone is used by voice sessions on this site only; nothing else.
  { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  // Keep PDF + DOCX parsers as external CJS at runtime — they ship Node-only
  // bindings (canvas, fs streams, etc.) that don't play well with the
  // bundler. Bundling them in causes obscure runtime errors on Vercel.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "mammoth"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
