import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Machines" };

export default function MachinesPage() {
  return <MasterPage moduleKey="machines" />;
}
