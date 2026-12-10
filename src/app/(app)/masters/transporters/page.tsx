import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Transporters" };

export default function TransportersPage() {
  return <MasterPage moduleKey="transporters" />;
}
