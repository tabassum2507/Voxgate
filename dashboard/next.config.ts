import type { NextConfig } from "next";

// NEXT_PUBLIC_STATIC=1: build a static site (out/) that reads public/data/*.json,
// written by `python scripts/export_static.py`. Otherwise the app reads the API.
const isStatic = process.env.NEXT_PUBLIC_STATIC === "1";

const nextConfig: NextConfig = {
  // Cache Components (and Partial Prefetching, which needs it) cannot be used with
  // output: "export" ("PPR cannot be enabled in export mode"). The pages fetch their
  // data in the browser, so the static build loses nothing without them.
  ...(isStatic ? { output: "export" as const } : { cacheComponents: true, partialPrefetching: true }),
  // The live demo's API routes (app/api/**/route.ts) need a server. A static export
  // cannot have them, so static builds only pick up .tsx files (pages/layouts); the
  // /call page then shows a "needs the server version" note instead.
  pageExtensions: isStatic ? ["tsx"] : ["tsx", "ts"],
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
