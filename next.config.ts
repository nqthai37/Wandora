import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingExcludes: {
    "/*": ["./ACCESS.md", "./.env*", "./.data/**/*", "./.git/**/*"],
  },
  outputFileTracingIncludes: { "/api/planner": ["./data/*.json"] },
  cacheComponents: true,
  partialPrefetching: true,
};

export default nextConfig;
