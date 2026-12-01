import { Suspense } from "react";
import { CallDetailView } from "@/components/call/CallDetailView";
import { Skeleton } from "@/components/ui/skeleton";
import { callParams } from "@/lib/staticParams";

export function generateStaticParams() {
  return callParams();
}

export default function CallPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
      <CallDetailView />
    </Suspense>
  );
}
