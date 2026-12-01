import { Suspense } from "react";
import { FindingView } from "@/components/finding/FindingView";
import { Skeleton } from "@/components/ui/skeleton";

// /finding (newest run with a finding) or /finding?id=<run_id>
export default function FindingPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
      <FindingView />
    </Suspense>
  );
}
