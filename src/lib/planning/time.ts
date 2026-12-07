/** All planning times are entered and shown in India Standard Time. */
const IST_OFFSET_MIN = 330;

/** ISO timestamp → value for <input type="datetime-local"> in IST ("2026-12-10T10:00") */
export function toIstInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + IST_OFFSET_MIN * 60000);
  return d.toISOString().slice(0, 16);
}

/** datetime-local value (IST) → ISO string with offset */
export function fromIstInput(value: string): string | null {
  if (!value) return null;
  return `${value.length === 16 ? value + ":00" : value}+05:30`;
}

/** IST calendar date (YYYY-MM-DD) for a timestamp */
export function istDate(iso: string | Date): string {
  const t = typeof iso === "string" ? new Date(iso).getTime() : iso.getTime();
  return new Date(t + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}

/** Start of an IST day as a Date */
export function istDayStart(ymd: string): Date {
  return new Date(`${ymd}T00:00:00+05:30`);
}

export function addDays(ymd: string, n: number): string {
  const d = istDayStart(ymd);
  return istDate(new Date(d.getTime() + n * 86400000));
}

export function todayIst(): string {
  return istDate(new Date());
}

/** Monday of the IST week containing ymd */
export function weekStart(ymd: string): string {
  const dow = new Date(`${ymd}T12:00:00+05:30`).getUTCDay(); // 0=Sun
  return addDays(ymd, dow === 0 ? -6 : 1 - dow);
}

export function monthStart(ymd: string): string {
  return ymd.slice(0, 8) + "01";
}

export function fmtIst(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...opts }).format(new Date(iso));
}

export function fmtDay(ymd: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...opts }).format(istDayStart(ymd));
}

export function hoursBetween(a: string, b: string) {
  return (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
}
