import { execSync } from "node:child_process";
import type { NextConfig } from "next";

let buildSha = "";
try {
  buildSha = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
} catch {
  buildSha = "";
}

const nextConfig: NextConfig = {
  env: {
    BUILD_SHA: buildSha,
  },
  /* config options here */
  async redirects() {
    return [
      { source: "/log", destination: "/", permanent: false },
      { source: "/body", destination: "/", permanent: false },
      { source: "/recovery", destination: "/", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-cache, no-store, max-age=0, must-revalidate",
          },
        ],
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Keep the Next.js dev indicator off the page.
  devIndicators: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
