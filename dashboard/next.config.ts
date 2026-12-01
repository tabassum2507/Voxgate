import type { NextConfig } from "next";

// One server build in every mode (so the live demo's API routes work on Vercel).
// NEXT_PUBLIC_STATIC=1 only changes where run data is read from: the JSON files in
// public/data (written by `python scripts/export_static.py`) instead of the Python API.
// The live demo (/call) is on whenever the server has GROQ_API_KEY.
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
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
