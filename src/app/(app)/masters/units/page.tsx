import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Units" };

export default function UnitsPage() {
  return <MasterPage moduleKey="units" />;
}
