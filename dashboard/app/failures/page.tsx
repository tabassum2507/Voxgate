import type { Metadata } from "next";
import { Failures } from "@/components/vg/Failures";

export const metadata: Metadata = { title: "Failure analysis" };

export default function FailuresPage() {
  return <Failures />;
}
