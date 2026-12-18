// Reel widths: the factory talks in inches (32", 44"), the database keeps millimetres.
export const MM_PER_INCH = 25.4;

const num = (v: unknown) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/["'″”\s]|in(ch(es)?)?$/gi, ""));
  return Number.isFinite(n) ? n : null;
};

/** "44", 44, '44"' or "44'" → millimetres (2 decimals), or null. */
export function inchesToMm(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : Math.round(n * MM_PER_INCH * 100) / 100;
}

/** millimetres → inches, to 2 decimals, trailing zeros dropped ("44", "36.5"). */
export function mmToInches(mm: unknown): string {
  const n = num(mm);
  if (n === null) return "";
  return String(Math.round((n / MM_PER_INCH) * 100) / 100);
}

/** 1117.6 → 44" (1118 mm). */
export function fmtWidth(mm: unknown): string {
  const n = num(mm);
  if (n === null || n <= 0) return "";
  return `${mmToInches(n)}" (${Math.round(n).toLocaleString("en-IN")} mm)`;
}

/** A short label for small cells: 44". */
export function fmtInches(mm: unknown): string {
  const n = num(mm);
  return n === null || n <= 0 ? "" : `${mmToInches(n)}"`;
}

export const PAPER_KINDS = [
  { value: "SK", label: "Semi Kraft (SK)" },
  { value: "VK", label: "Virgin Kraft (VK)" },
  { value: "LWC", label: "LWC (no BF)" },
] as const;
export const paperKindName = (k: unknown) => (k === "SK" ? "Semi Kraft" : k === "VK" ? "Virgin Kraft" : k === "LWC" ? "LWC" : "");
/** order used everywhere: SK, VK, LWC, then not set */
export const kindOrder = (k: unknown) => (k === "SK" ? 0 : k === "VK" ? 1 : k === "LWC" ? 2 : 3);
