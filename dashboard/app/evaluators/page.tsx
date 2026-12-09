import type { Metadata } from "next";
import { Evaluators } from "@/components/vg/Evaluators";

export const metadata: Metadata = { title: "Evaluators" };

export default function EvaluatorsPage() {
  return <Evaluators />;
}
