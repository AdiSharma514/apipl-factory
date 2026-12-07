import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Processes" };

export default function ProcessesPage() {
  return <MasterPage moduleKey="processes" />;
}
