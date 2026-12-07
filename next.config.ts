import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  // @sentry/node pulls in OpenTelemetry, which relies on Node built-ins
  // (e.g. diagnostics_channel). Keep it unbundled on the server so the build
  // never tries to resolve those in a non-Node graph.
  serverExternalPackages: ["@sentry/node"],
};

export default nextConfig;

