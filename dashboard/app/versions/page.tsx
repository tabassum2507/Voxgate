import type { Metadata } from "next";
import { Versions } from "@/components/vg/Versions";

export const metadata: Metadata = { title: "Prompt versions" };

export default function VersionsPage() {
  return <Versions />;
}
