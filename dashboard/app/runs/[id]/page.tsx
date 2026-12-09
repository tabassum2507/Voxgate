import { Suspense } from "react";
import { RunDetailView } from "@/components/run/RunDetailView";
import { Skeleton } from "@/components/ui/skeleton";
import { DynamicMarker } from "@/components/DynamicMarker";
import type { Metadata } from "next";
import { runParams } from "@/lib/staticParams";
import { runTitle } from "@/lib/labels";

export function generateStaticParams() {
  return runParams();
}

export async function generateMetadata({ params }: PageProps<"/runs/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: runTitle(decodeURIComponent(id)) };
}

export default function RunPage() {
  return (
    <>
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <RunDetailView />
      </Suspense>
      <DynamicMarker />
    </>
  );
}
