import type { Metadata } from "next";
import { Release } from "@/components/vg/Release";

export const metadata: Metadata = { title: "Release readiness" };

export default function ReleasePage() {
  return <Release />;
}
