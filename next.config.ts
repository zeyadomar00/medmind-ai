import type { NextConfig } from "next";

/** Where the Django API runs in development (proxied under /api so cookies stay same-origin). */
const DJANGO_URL = process.env.DJANGO_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Docker image: minimal self-contained server (.next/standalone). Dev and `npm run build` are unchanged.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // Don't advertise the framework in response headers
  poweredByHeader: false,
  // DRF routes end with "/" — don't let Next redirect them away
  skipTrailingSlashRedirect: true,
  async redirects() {
    return [{ source: "/", destination: "/dashboard", permanent: false }];
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${DJANGO_URL}/api/:path*` }];
  },
};

export default nextConfig;
