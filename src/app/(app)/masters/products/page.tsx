import type { Metadata } from "next";
import { MasterPage } from "@/components/masters/master-page";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage() {
  return <MasterPage moduleKey="products" />;
}
