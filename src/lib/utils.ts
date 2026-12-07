import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNow } from "date-fns";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const IST = "Asia/Kolkata";

/** Format a timestamptz for display in India Standard Time. */
export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return format(new Date(value), "dd MMM yyyy");
}

export function timeAgo(value: string | null | undefined) {
  if (!value) return "—";
  return formatDistanceToNow(new Date(value), { addSuffix: true });
}

export function formatNumber(value: number | string | null | undefined, digits = 2) {
  if (value === null || value === undefined || value === "") return "—";
  const n = typeof value === "string" ? Number(value) : value;
  if (Number.isNaN(n)) return String(value);
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: digits }).format(n);
}

/** "HH:MM:SS" → "08:00 AM" */
export function formatTime(value: string | null | undefined) {
  if (!value) return "—";
  const [h, m] = value.split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  const hh = ((h + 11) % 12) + 1;
  return `${String(hh).padStart(2, "0")}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Turn Postgres / PostgREST error messages into something a shop-floor user understands. */
export function friendlyDbError(err: { code?: string; message?: string; details?: string } | null | undefined): string {
  if (!err) return "Unknown error";
  const msg = err.message ?? "";
  if (err.code === "23505") {
    if (/gst/i.test(msg)) return "Another customer already has this GST number.";
    return "A record with this code already exists.";
  }
  if (err.code === "23514") {
    if (/gst/i.test(msg)) return "GST number format is invalid (e.g. 27ABCDE1234F1Z5).";
    if (/mobile/i.test(msg)) return "Mobile number format is invalid.";
    if (/email/i.test(msg)) return "Email format is invalid.";
    if (/code|employee_id/i.test(msg)) return "Code may only contain letters, numbers, - / _ and must be within the length limit.";
    return "One of the values is not allowed. Please check the form.";
  }
  if (err.code === "23503") return "This record is linked to other data and cannot be changed this way.";
  if (err.code === "42501" || /row-level security|permission denied/i.test(msg)) {
    return msg && !/row-level security|permission denied/i.test(msg) ? msg : "You do not have permission to perform this action.";
  }
  return msg || "Something went wrong.";
}
