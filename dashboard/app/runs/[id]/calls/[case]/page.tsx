import { Suspense } from "react";
import { CallDetailView } from "@/components/call/CallDetailView";
import { Skeleton } from "@/components/ui/skeleton";
import { DynamicMarker } from "@/components/DynamicMarker";
import type { Metadata } from "next";
import { callParams } from "@/lib/staticParams";
import { runTitle } from "@/lib/labels";

export function generateStaticParams() {
  return callParams();
}

export async function generateMetadata({ params }: PageProps<"/runs/[id]/calls/[case]">): Promise<Metadata> {
  const { id, case: caseId } = await params;
  return { title: `Call ${decodeURIComponent(caseId)} · ${runTitle(decodeURIComponent(id))}` };
}

export default function CallPage() {
  return (
    <>
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <CallDetailView />
      </Suspense>
      <DynamicMarker />
    </>
  );
}
