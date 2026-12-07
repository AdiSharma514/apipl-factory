/** Helpers to suggest customers / PO numbers from free-text item names on the planning sheet. */
export const normalize = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

/** "DEEP JYOTI- 500ML X 24POUCH" → "DEEP JYOTI"; names without a dash are returned whole. */
export function guessCustomerName(itemName: string): string {
  const i = itemName.indexOf("-");
  return (i > 0 ? itemName.slice(0, i) : itemName).trim().replace(/\s+/g, " ");
}

/** Use the shortest other guess that this name starts with ("ACME BOTTOM SHEETS" → "ACME"). */
export function refineCustomerGuesses(guesses: string[]): string[] {
  return guesses.map((g) => {
    const n = normalize(g);
    const shorter = guesses.map(normalize).filter((o) => o !== n && n.startsWith(o + " ")).sort((a, b) => a.length - b.length)[0];
    return shorter ? guesses.find((x) => normalize(x) === shorter)! : g;
  });
}

export function extractPo(texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const m = t?.match(/\bP\.?\s*O\.?\s*[-:#]?\s*(\d{2,})/i);
    if (m) return `PO-${m[1]}`;
  }
  return null;
}

export function customerCodeFrom(name: string): string {
  const words = normalize(name).split(" ").filter(Boolean);
  const code = words.length > 1 ? words.map((w) => w.slice(0, 4)).join("").slice(0, 10) : (words[0] ?? "CUST").slice(0, 10);
  return code.length >= 2 ? code : `${code}X`;
}
