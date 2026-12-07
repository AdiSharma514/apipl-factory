import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Customers" };

export default function CustomersPage() {
  return <MasterPage moduleKey="customers" />;
}
