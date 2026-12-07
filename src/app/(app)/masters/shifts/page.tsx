import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Shifts" };

export default function ShiftsPage() {
  return <MasterPage moduleKey="shifts" />;
}
