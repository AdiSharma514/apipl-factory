import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "FG Storage Locations" };

export default function LocationsPage() {
  return <MasterPage moduleKey="locations" />;
}
