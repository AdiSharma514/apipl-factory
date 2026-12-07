import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Operators" };

export default function OperatorsPage() {
  return <MasterPage moduleKey="operators" />;
}
