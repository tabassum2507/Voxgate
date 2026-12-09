import type { Metadata } from "next";
import { Scenarios } from "@/components/vg/Scenarios";

export const metadata: Metadata = { title: "Test scenarios" };

export default function ScenariosPage() {
  return <Scenarios />;
}
