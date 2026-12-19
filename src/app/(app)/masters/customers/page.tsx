import { redirect } from "next/navigation";

/** The customers master now lives in the sales module (contacts, addresses, specifications and history). */
export default function Page() {
  redirect("/sales/customers");
}
