import { Suspense } from "react";
import { RunDetailView } from "@/components/run/RunDetailView";
import { Skeleton } from "@/components/ui/skeleton";
import { DynamicMarker } from "@/components/DynamicMarker";
import type { Metadata } from "next";
import { runParams } from "@/lib/staticParams";

export function generateStaticParams() {
  return runParams();
}

export async function generateMetadata({ params }: PageProps<"/runs/[id]">): Promise<Metadata> {
  const { id } = await params;
  return { title: `Run ${decodeURIComponent(id)}` };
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
