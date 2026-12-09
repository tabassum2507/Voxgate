import { Suspense } from "react";
import { connection } from "next/server";

/**
 * Lets a page's generateMetadata() read URL params under Cache Components: the page
 * shell still prerenders and the metadata (e.g. "Run <id>") streams in per request.
 * Pattern from Next's "migrating to Cache Components" guide.
 */
export function DynamicMarker() {
  return (
    <Suspense>
      <Connection />
    </Suspense>
  );
}

async function Connection() {
  await connection();
  return null;
}
