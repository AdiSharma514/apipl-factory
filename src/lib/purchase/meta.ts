import { fmtWidth } from "@/lib/units";
/** Labels and badge colours for purchase and inventory documents (shared by server pages and client views). */
type V = "running" | "pending" | "breakdown" | "idle" | "maintenance" | "navy" | "purple" | "changeover" | "service" | "stopped" | "outline" | "default";
export type StatusMeta = Record<string, { label: string; variant: V }>;

export const indentStatus: StatusMeta = {
  draft: { label: "Draft", variant: "outline" },
  submitted: { label: "Submitted", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  rejected: { label: "Rejected", variant: "breakdown" },
  converted: { label: "Converted to PO", variant: "navy" },
  closed: { label: "Closed", variant: "idle" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const poStatus: StatusMeta = {
  draft: { label: "Draft", variant: "outline" },
  pending_approval: { label: "Pending approval", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  partially_received: { label: "Partially received", variant: "maintenance" },
  fully_received: { label: "Fully received", variant: "navy" },
  closed: { label: "Closed", variant: "idle" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const grnStatus: StatusMeta = {
  draft: { label: "Draft", variant: "outline" },
  received: { label: "Quality inspection", variant: "pending" },
  accepted: { label: "Accepted · stock updated", variant: "running" },
  partially_accepted: { label: "Partially accepted · stock updated", variant: "maintenance" },
  rejected: { label: "Rejected", variant: "breakdown" },
  cancelled: { label: "Cancelled", variant: "stopped" },
};
export const reelStatus: StatusMeta = {
  available: { label: "Available", variant: "running" },
  reserved: { label: "Reserved", variant: "purple" },
  issued: { label: "Issued", variant: "maintenance" },
  partially_consumed: { label: "Partially consumed", variant: "changeover" },
  consumed: { label: "Consumed", variant: "idle" },
  on_hold: { label: "On hold", variant: "pending" },
  rejected: { label: "Rejected", variant: "breakdown" },
};
export const qualityStatus: StatusMeta = {
  pending: { label: "Pending", variant: "outline" },
  accepted: { label: "Accepted", variant: "running" },
  on_hold: { label: "On hold", variant: "pending" },
  rejected: { label: "Rejected", variant: "breakdown" },
};
export const adjustmentStatus: StatusMeta = {
  pending: { label: "Waiting for approval", variant: "pending" },
  approved: { label: "Approved", variant: "running" },
  rejected: { label: "Rejected", variant: "breakdown" },
};
export const priorityMeta: StatusMeta = {
  low: { label: "Low", variant: "outline" },
  normal: { label: "Normal", variant: "default" },
  high: { label: "High", variant: "pending" },
  urgent: { label: "Urgent", variant: "breakdown" },
};
export const paymentModes = [
  { value: "bank_transfer", label: "Bank transfer (NEFT / RTGS)" }, { value: "cheque", label: "Cheque" }, { value: "upi", label: "UPI" },
  { value: "cash", label: "Cash" }, { value: "other", label: "Other" },
];
export const ledgerTypeLabels: Record<string, string> = {
  receipt: "Purchase receipt", reservation: "Reservation", unreservation: "Reservation released", issue: "Material issue",
  consumption: "Consumption", return: "Material return", wastage: "Wastage", adjustment: "Stock adjustment",
};
export const indianStates = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir",
  "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Lakshadweep", "Andaman and Nicobar Islands",
];
export const inr = (v: unknown, d = 2) =>
  v === null || v === undefined || v === "" ? "—" : `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(v))}`;
export const qty = (v: unknown, unit?: unknown) =>
  v === null || v === undefined || v === "" ? "—" : `${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(v))}${unit ? ` ${String(unit)}` : ""}`;
export const istDate = (v: unknown) => {
  if (!v) return "—";
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00+05:30`) : new Date(s);
  return Number.isNaN(d.getTime()) ? s : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);
};
export const istDateTime = (v: unknown) => {
  if (!v) return "—";
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" }).format(d);
};
export const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
/** GSM / BF / width summary for a reel or paper line */
export const paperSpec = (r: Record<string, unknown>, widthKey = "reel_size_mm") =>
  [(r.paper_type ?? r.paper_kind) as string, r.gsm && `${Number(r.gsm)} GSM`, r.bf && `${Number(r.bf)} BF`, r[widthKey] && fmtWidth(r[widthKey])].filter(Boolean).join(" · ");
