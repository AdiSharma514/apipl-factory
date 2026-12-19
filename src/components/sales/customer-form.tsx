"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SearchSelect } from "@/components/ui/search-select";
import { Textarea } from "@/components/ui/textarea";
import { saveCustomer } from "@/app/(app)/sales/actions";
import { customerCategories, freightTerms, indianStates } from "@/lib/sales/meta";

export type Contact = { id?: string; contact_name: string; designation: string; mobile: string; email: string; is_primary: boolean; remarks: string };
export type Address = { id?: string; address_type: "billing" | "shipping"; label: string; address: string; city: string; state: string; pin_code: string; gstin: string; is_default: boolean };
export type CustomerValues = Record<string, string> & { contacts?: never; addresses?: never };

const blankContact = (primary = false): Contact => ({ contact_name: "", designation: "", mobile: "", email: "", is_primary: primary, remarks: "" });
const blankAddress = (t: "billing" | "shipping", def = false): Address => ({ address_type: t, label: "", address: "", city: "", state: "", pin_code: "", gstin: "", is_default: def });
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function Field({ label, children, className, req }: { label: string; children: React.ReactNode; className?: string; req?: boolean }) {
  return <div className={`space-y-1.5 ${className ?? ""}`}><Label className="text-xs">{label}{req && <span className="text-primary">*</span>}</Label>{children}</div>;
}

export function CustomerForm({ id, initial, contacts: c0, addresses: a0, transporters }: {
  id?: string; initial?: Record<string, string>; contacts?: Contact[]; addresses?: Address[]; transporters: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [v, setV] = useState<Record<string, string>>({
    customer_name: "", company_name: "", gst_number: "", pan: "", city: "", state: "", pin_code: "", customer_category: "", payment_terms: "",
    credit_period_days: "", credit_limit: "", default_gst_pct: "", freight_terms: "", preferred_transporter_id: "", special_instructions: "",
    opening_balance: "", opening_balance_date: "", alt_mobile: "", ...initial,
  });
  const [contacts, setContacts] = useState<Contact[]>(c0?.length ? c0 : [blankContact(true)]);
  const [addresses, setAddresses] = useState<Address[]>(a0?.length ? a0 : [blankAddress("billing", true), blankAddress("shipping", true)]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: string, val: string) => setV((x) => ({ ...x, [k]: val }));
  const setC = (i: number, patch: Partial<Contact>) => setContacts((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : patch.is_primary ? { ...c, is_primary: false } : c)));
  const setA = (i: number, patch: Partial<Address>) => setAddresses((as) => as.map((a, j) => {
    if (j === i) return { ...a, ...patch };
    if (patch.is_default && a.address_type === (patch.address_type ?? as[i].address_type)) return { ...a, is_default: false };
    return a;
  }));

  function save() {
    setError(null);
    if (!v.customer_name.trim()) return setError("Enter the customer name.");
    const g = v.gst_number.trim().toUpperCase();
    if (g && !GSTIN.test(g)) return setError(`GSTIN ${g} is not valid (15 characters, e.g. 08AAACA1234A1Z5).`);
    if (v.pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v.pan.trim().toUpperCase())) return setError("PAN is not valid (e.g. AAACA1234A).");
    if (v.pin_code && !/^[1-9][0-9]{5}$/.test(v.pin_code.trim())) return setError("PIN code must be 6 digits.");
    for (const a of addresses) if (a.address.trim() && a.pin_code && !/^[1-9][0-9]{5}$/.test(a.pin_code.trim())) return setError(`PIN code ${a.pin_code} must be 6 digits.`);
    start(async () => {
      const r = await saveCustomer(id ?? null, {
        ...v, gst_number: g,
        contacts: contacts.filter((c) => c.contact_name.trim()),
        addresses: addresses.filter((a) => a.address.trim()),
      });
      if (!r.ok) return setError(r.error);
      toast.success(id ? "Customer updated" : "Customer created");
      router.push(`/sales/customers/${r.data}`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader><CardTitle>Basic information</CardTitle><CardDescription>The customer number is generated automatically — nothing to type.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Customer name" req className="sm:col-span-2"><Input aria-label="Customer name" value={v.customer_name} onChange={(e) => set("customer_name", e.target.value)} /></Field>
          <Field label="Company / legal name" className="sm:col-span-2"><Input aria-label="Company name" value={v.company_name} onChange={(e) => set("company_name", e.target.value)} /></Field>
          <Field label="GSTIN"><Input aria-label="GSTIN" value={v.gst_number} maxLength={15} onChange={(e) => set("gst_number", e.target.value.toUpperCase())} placeholder="08AAACA1234A1Z5" /></Field>
          <Field label="PAN"><Input aria-label="PAN" value={v.pan} maxLength={10} onChange={(e) => set("pan", e.target.value.toUpperCase())} /></Field>
          <Field label="Category"><Input aria-label="Category" list="cust-cats" value={v.customer_category} onChange={(e) => set("customer_category", e.target.value)} />
            <datalist id="cust-cats">{customerCategories.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Alternate mobile"><Input aria-label="Alternate mobile" inputMode="tel" value={v.alt_mobile} onChange={(e) => set("alt_mobile", e.target.value)} /></Field>
          <Field label="City"><Input aria-label="City" value={v.city} onChange={(e) => set("city", e.target.value)} /></Field>
          <Field label="State"><NativeSelect aria-label="State" value={v.state} onChange={(e) => set("state", e.target.value)}><option value="">Select…</option>{indianStates.map((s) => <option key={s}>{s}</option>)}</NativeSelect></Field>
          <Field label="PIN code"><Input aria-label="PIN code" inputMode="numeric" maxLength={6} value={v.pin_code} onChange={(e) => set("pin_code", e.target.value)} /></Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Commercial terms</CardTitle><CardDescription>Used as defaults on quotations and orders. Credit limit and period drive the credit check at order approval.</CardDescription></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Payment terms"><Input aria-label="Payment terms" value={v.payment_terms} onChange={(e) => set("payment_terms", e.target.value)} placeholder="e.g. 30 days from invoice" /></Field>
          <Field label="Credit period (days)"><Input aria-label="Credit period" type="number" min={0} value={v.credit_period_days} onChange={(e) => set("credit_period_days", e.target.value)} /></Field>
          <Field label="Credit limit ₹"><Input aria-label="Credit limit" type="number" min={0} value={v.credit_limit} onChange={(e) => set("credit_limit", e.target.value)} placeholder="Blank = no limit" /></Field>
          <Field label="Default GST %"><NativeSelect aria-label="Default GST" value={v.default_gst_pct} onChange={(e) => set("default_gst_pct", e.target.value)}>
            <option value="">By product type</option>{["0", "5", "12", "18", "28"].map((g) => <option key={g} value={g}>{g}%</option>)}</NativeSelect></Field>
          <Field label="Freight terms"><Input aria-label="Freight terms" list="freight-terms" value={v.freight_terms} onChange={(e) => set("freight_terms", e.target.value)} />
            <datalist id="freight-terms">{freightTerms.map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Preferred transporter"><SearchSelect aria-label="Preferred transporter" value={v.preferred_transporter_id} onChange={(x) => set("preferred_transporter_id", x)} allowClear options={transporters} placeholder="None" /></Field>
          <Field label="Opening balance ₹"><Input aria-label="Opening balance" type="number" value={v.opening_balance} onChange={(e) => set("opening_balance", e.target.value)} /></Field>
          <Field label="Opening balance as on"><Input aria-label="Opening balance date" type="date" value={v.opening_balance_date} onChange={(e) => set("opening_balance_date", e.target.value)} /></Field>
          <Field label="Special instructions" className="sm:col-span-2 lg:col-span-4"><Textarea aria-label="Special instructions" rows={2} value={v.special_instructions} onChange={(e) => set("special_instructions", e.target.value)} placeholder="Packing, labelling, documents, delivery timing…" /></Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between"><div><CardTitle>Contacts</CardTitle><CardDescription>The primary contact appears on quotations and orders.</CardDescription></div>
          <Button type="button" variant="outline" size="sm" onClick={() => setContacts([...contacts, blankContact(contacts.length === 0)])}><Plus /> Contact</Button></CardHeader>
        <CardContent className="space-y-2">
          {contacts.map((c, i) => (
            <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-12 sm:items-end">
              <Field label="Name" className="sm:col-span-3"><Input aria-label={`Contact ${i + 1} name`} value={c.contact_name} onChange={(e) => setC(i, { contact_name: e.target.value })} /></Field>
              <Field label="Designation" className="sm:col-span-2"><Input aria-label={`Contact ${i + 1} designation`} value={c.designation} onChange={(e) => setC(i, { designation: e.target.value })} /></Field>
              <Field label="Mobile" className="sm:col-span-2"><Input aria-label={`Contact ${i + 1} mobile`} inputMode="tel" value={c.mobile} onChange={(e) => setC(i, { mobile: e.target.value })} /></Field>
              <Field label="Email" className="sm:col-span-3"><Input aria-label={`Contact ${i + 1} email`} type="email" value={c.email} onChange={(e) => setC(i, { email: e.target.value })} /></Field>
              <label className="flex items-center gap-1.5 pb-2 text-xs sm:col-span-1"><input type="radio" name="primary" checked={c.is_primary} onChange={() => setC(i, { is_primary: true })} /> Primary</label>
              <div className="flex justify-end sm:col-span-1"><Button type="button" size="icon" variant="ghost" aria-label="Remove contact" onClick={() => setContacts(contacts.filter((_, j) => j !== i))}><Trash2 className="text-breakdown" /></Button></div>
            </div>))}
          {!contacts.length && <p className="text-xs text-muted-foreground">No contacts.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between"><div><CardTitle>Addresses</CardTitle><CardDescription>Default billing and shipping addresses are copied onto new quotations and orders. Removed addresses are kept for old documents.</CardDescription></div>
          <div className="flex gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setAddresses([...addresses, blankAddress("billing")])}><Plus /> Billing</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setAddresses([...addresses, blankAddress("shipping")])}><Plus /> Shipping</Button></div></CardHeader>
        <CardContent className="space-y-2">
          {addresses.map((a, i) => (
            <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-12">
              <div className="flex items-center gap-2 text-xs font-semibold capitalize text-muted-foreground sm:col-span-12">{a.address_type} address
                <label className="ml-auto flex items-center gap-1 font-normal normal-case"><input type="checkbox" checked={a.is_default} onChange={(e) => setA(i, { is_default: e.target.checked })} /> Default</label>
                <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Remove address" onClick={() => setAddresses(addresses.filter((_, j) => j !== i))}><Trash2 className="text-breakdown" /></Button></div>
              <Field label="Label" className="sm:col-span-2"><Input aria-label={`Address ${i + 1} label`} value={a.label} onChange={(e) => setA(i, { label: e.target.value })} placeholder="Plant 2" /></Field>
              <Field label="Address" className="sm:col-span-4"><Input aria-label={`${a.address_type} address ${i + 1}`} value={a.address} onChange={(e) => setA(i, { address: e.target.value })} /></Field>
              <Field label="City" className="sm:col-span-2"><Input aria-label={`Address ${i + 1} city`} value={a.city} onChange={(e) => setA(i, { city: e.target.value })} /></Field>
              <Field label="State" className="sm:col-span-2"><NativeSelect aria-label={`Address ${i + 1} state`} value={a.state} onChange={(e) => setA(i, { state: e.target.value })}><option value="">—</option>{indianStates.map((s) => <option key={s}>{s}</option>)}</NativeSelect></Field>
              <Field label="PIN" className="sm:col-span-1"><Input aria-label={`Address ${i + 1} PIN`} inputMode="numeric" maxLength={6} value={a.pin_code} onChange={(e) => setA(i, { pin_code: e.target.value })} /></Field>
              <Field label="GSTIN" className="sm:col-span-1"><Input aria-label={`Address ${i + 1} GSTIN`} value={a.gstin} maxLength={15} onChange={(e) => setA(i, { gstin: e.target.value.toUpperCase() })} /></Field>
            </div>))}
        </CardContent>
      </Card>

      {error && <p role="alert" className="rounded-md border border-breakdown/30 bg-breakdown-bg px-3 py-2 text-sm text-breakdown">{error}</p>}
      <div className="sticky bottom-0 -mx-4 flex justify-end gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <Button variant="outline" onClick={() => router.back()} disabled={pending}>Cancel</Button>
        <Button onClick={save} disabled={pending}>{pending ? <Loader2 className="animate-spin" /> : <Save />}{id ? "Save changes" : "Create customer"}</Button>
      </div>
    </div>
  );
}
