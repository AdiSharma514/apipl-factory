import type { DispatchStatus, DocType, FgStockStatus, LoadingStatus } from "./types";

type Variant = "default" | "running" | "pending" | "breakdown" | "idle" | "maintenance" | "navy" | "outline" | "purple" | "changeover" | "service" | "stopped";

export const stockStatusMeta: Record<FgStockStatus, { label: string; variant: Variant; bar: string }> = {
  available: { label: "Available", variant: "running", bar: "bg-running" },
  reserved: { label: "Reserved", variant: "maintenance", bar: "bg-maintenance" },
  loading: { label: "Loading", variant: "changeover", bar: "bg-changeover" },
  dispatched: { label: "Dispatched", variant: "purple", bar: "bg-[#7c3aed]" },
  quality_hold: { label: "Quality Hold", variant: "pending", bar: "bg-pending" },
  damaged: { label: "Damaged", variant: "breakdown", bar: "bg-breakdown" },
  returned_pending: { label: "Returned – Pending Inspection", variant: "stopped", bar: "bg-stopped" },
};

export const dispatchStatusMeta: Record<DispatchStatus, { label: string; variant: Variant }> = {
  draft: { label: "Awaiting approval", variant: "pending" },
  approved: { label: "Approved · stock reserved", variant: "maintenance" },
  loading: { label: "Loading", variant: "changeover" },
  partially_dispatched: { label: "Partially dispatched", variant: "navy" },
  dispatched: { label: "Dispatched", variant: "purple" },
  closed: { label: "Closed", variant: "outline" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
};

export const loadingStatusMeta: Record<LoadingStatus, { label: string; variant: Variant }> = {
  pending: { label: "Pending loading", variant: "idle" },
  in_progress: { label: "Loading in progress", variant: "changeover" },
  completed: { label: "Loading completed", variant: "maintenance" },
  dispatched: { label: "Dispatched", variant: "purple" },
  cancelled: { label: "Cancelled", variant: "breakdown" },
};

export const vehicleStatusMeta: Record<string, { label: string; variant: Variant }> = {
  available: { label: "Available", variant: "running" },
  loading: { label: "Loading", variant: "changeover" },
  dispatched: { label: "Dispatched", variant: "purple" },
  maintenance: { label: "Under Maintenance", variant: "service" },
  inactive: { label: "Inactive", variant: "stopped" },
};

export const docTypeLabel: Record<DocType, string> = {
  delivery_challan: "Delivery Challan", tax_invoice: "Tax Invoice", eway_bill: "E-Way Bill", lorry_receipt: "LR / Lorry Receipt",
  transport_copy: "Transport Copy", packing_list: "Packing List", other: "Other",
};

export const txnTypeLabel: Record<string, string> = {
  FG_RECEIPT: "FG receipt", STOCK_RESERVATION: "Reservation", RESERVATION_RELEASE: "Reservation released", LOADING_START: "Loaded",
  LOADING_REVERSAL: "Unloaded", LOADING_COMPLETED: "Loading completed", DISPATCH: "Dispatch", STOCK_ADJUSTMENT: "Adjustment",
  QUALITY_HOLD: "Quality hold", QUALITY_RELEASE: "Hold released", DISPATCH_REVERSAL: "Dispatch reversal", RETURN_RECEIPT: "Customer return",
  RETURN_INSPECTION: "Return inspected", STOCK_TRANSFER: "Location transfer",
};
