import { z } from "zod";

export type LookupKey = "customers" | "units" | "processes" | "operators" | "machines" | "shifts" | "transporters";

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldDef {
  name: string;
  label: string;
  type: "text" | "code" | "textarea" | "email" | "tel" | "number" | "select" | "time";
  required?: boolean;
  placeholder?: string;
  help?: string;
  options?: FieldOption[];
  lookup?: LookupKey;
  span?: 1 | 2 | 3;
  step?: string;
  /** Section heading shown above this field in the form */
  section?: string;
  uppercase?: boolean;
  /** Display suffix after number in details view */
  suffix?: string;
}

export type ColumnKind = "code" | "text" | "number" | "active" | "machineStatus" | "time" | "enum" | "dimensions";

export interface ColumnDef {
  key: string;
  label: string;
  kind?: ColumnKind;
  /** dotted path into the row, e.g. customer.customer_name */
  path?: string;
  sortable?: boolean;
  hideOnMobile?: boolean;
  enumLabels?: Record<string, string>;
  align?: "right";
}

export interface FilterDef {
  name: string;
  label: string;
  /** Static options, or derived from distinct values in loaded rows when omitted */
  options?: FieldOption[];
  /** dotted path to compare against */
  path?: string;
}

export interface MasterConfig {
  key: "customers" | "products" | "machines" | "processes" | "operators" | "shifts" | "units" | "locations" | "transporters" | "vehicles";
  table: string;
  title: string;
  singular: string;
  description: string;
  viewPermission: string;
  managePermission: string;
  /** PostgREST select string (may embed related tables) */
  select: string;
  orderBy: { column: string; ascending?: boolean };
  codeField: string;
  nameField: string;
  searchPaths: string[];
  fields: FieldDef[];
  columns: ColumnDef[];
  filters: FilterDef[];
  schema: z.ZodType<Record<string, unknown>>;
  /** Writable DB columns — anything else in the payload is dropped */
  writable: string[];
}

// -----------------------------------------------------------------------------
// Zod helpers. HTML forms send strings; these normalise "" → null and parse numbers.
// -----------------------------------------------------------------------------
const emptyToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : typeof v === "string" ? v.trim() : v);

export const req = (label: string, max = 200) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string({ error: `${label} is required` }).min(1, `${label} is required`).max(max, `${label} is too long (max ${max})`),
  );

export const opt = (label: string, max = 500) =>
  z.preprocess(emptyToNull, z.string().max(max, `${label} is too long (max ${max})`).nullable());

export const code = (label: string, max = 20, pattern = /^[A-Z0-9_/-]+$/) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    z
      .string({ error: `${label} is required` })
      .min(1, `${label} is required`)
      .max(max, `${label} must be at most ${max} characters`)
      .regex(pattern, `${label} may only contain letters, numbers, - / _`),
  );

export const optUuid = () =>
  z.preprocess(emptyToNull, z.uuid("Invalid selection").nullable());

export const reqUuid = (label: string) =>
  z.preprocess(emptyToNull, z.uuid(`${label} is required`));

export const optNumber = (label: string, { min, max }: { min?: number; max?: number } = {}) =>
  z.preprocess(
    (v) => {
      const e = emptyToNull(v);
      return e === null || e === undefined ? null : Number(e);
    },
    z
      .number({ error: `${label} must be a number` })
      .refine((n) => Number.isFinite(n), `${label} must be a number`)
      .refine((n) => min === undefined || n >= min, `${label} must be at least ${min}`)
      .refine((n) => max === undefined || n <= max, `${label} must be at most ${max}`)
      .nullable(),
  );

export const optMobile = () =>
  z.preprocess(emptyToNull, z.string().regex(/^\+?[0-9 -]{7,15}$/, "Enter a valid mobile number").nullable());

export const optEmail = () => z.preprocess(emptyToNull, z.email("Enter a valid email").nullable());

export const optGst = () =>
  z.preprocess(
    (v) => {
      const e = emptyToNull(v);
      return typeof e === "string" ? e.toUpperCase() : e;
    },
    z
      .string()
      .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "GST number must be 15 characters, e.g. 27ABCDE1234F1Z5")
      .nullable(),
  );

export const time = (label: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string({ error: `${label} is required` }).regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, `${label} must be a valid time`),
  );

export function getPath(row: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined), row);
}
