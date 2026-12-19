import { redirect } from "next/navigation";

/** The products master now lives in the sales module (contacts, addresses, specifications and history). */
export default function Page() {
  redirect("/sales/products");
}
