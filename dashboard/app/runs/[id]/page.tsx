import { Suspense } from "react";
import { RunDetailView } from "@/components/run/RunDetailView";
import { Skeleton } from "@/components/ui/skeleton";
import { runParams } from "@/lib/staticParams";

export function generateStaticParams() {
  return runParams();
}

export default function RunPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
      <RunDetailView />
    </Suspense>
  );
}
