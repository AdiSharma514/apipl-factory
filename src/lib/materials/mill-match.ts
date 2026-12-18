/**
 * Mill names in the Excel register are typed by hand, so one mill appears as
 * "JAY SOMNATH", "Jay Somnath Paper Mills", "JAI SOMNATH PAPER" …
 *  - same name apart from case, spaces, punctuation and words such as
 *    "paper", "mills", "pvt ltd" → merged automatically (certain)
 *  - similar spelling, sound-alike or initials → listed as doubtful; the store
 *    decides before anything is saved.
 */
export type MillVariant = { name: string; count: number };
export type MillSuggestion = { kind: "supplier" | "group"; target: string; name: string; reason: string };
export type MillGroup = {
  key: string; name: string; variants: MillVariant[]; reels: number;
  /** existing supplier with the same name — merged automatically */
  supplier: { id: string; name: string } | null;
  /** possible matches the store must confirm or reject */
  suggestions: MillSuggestion[];
};

const FILLER = new Set(["paper", "papers", "mill", "mills", "pvt", "private", "ltd", "limited", "llp", "industries", "industry", "inds", "ind", "co", "company", "corp",
  "corporation", "and", "the", "kraft", "board", "boards", "ms", "m/s", "pulp", "products", "product", "enterprises", "enterprise", "mfg", "manufacturing", "&"]);

// words that say little on their own: a name reduced to only these is never merged automatically
const GENERIC = new Set(["india", "indian", "bharat", "hindustan", "national", "new", "shree", "shri", "sri", "om", "jai", "jay", "maa", "ma", "guru", "global", "royal", "star", "super", "best", "a", "b", "s"]);

const words = (name: string) => name.toLowerCase().replace(/[&$]/g, " and ").replace(/m\/s\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
export function millTokens(name: string): string[] {
  return words(name).filter((t) => !FILLER.has(t));
}
// "papers" = "paper", "pvt. ltd." = "private limited" … for comparing whole names
const SAME: Record<string, string> = { papers: "paper", mills: "mill", boards: "board", limited: "ltd", private: "pvt", industry: "industries", inds: "industries", ind: "industries",
  product: "products", company: "co", corporation: "corp", enterprise: "enterprises", "&": "and" };
/** whole name with spelling of the common words evened out: "UMA KRAFT PAPERS PVT. LTD." = "Uma Kraft Paper Private Limited" */
const exactKey = (name: string) => words(name).map((w) => SAME[w] ?? w).join("");
/** the short key is safe to merge on its own only when it still says who the mill is ("aten", "genus", not "om" or "india") */
const strongKey = (name: string) => { const t = millTokens(name); return t.join("").length >= 4 && t.some((x) => !GENERIC.has(x) && x.length >= 3); };
/** key used to merge automatically */
export const millGroupKey = (name: string) => (strongKey(name) ? millKey(name) : `=${exactKey(name)}`);
/** "Jay Somnath Paper Mills Pvt. Ltd." → "jaysomnath" */
export const millKey = (name: string) => millTokens(name).join("");
/** spelling-insensitive key: shree / shri, jay / jai, laxmi / lakshmi … */
export const soundKey = (key: string) => key
  .replace(/ksh/g, "x").replace(/ph/g, "f").replace(/ck/g, "k").replace(/w/g, "v").replace(/z/g, "j").replace(/q/g, "k")
  .replace(/ee|ii|y/g, "i").replace(/oo|uu/g, "u").replace(/aa/g, "a").replace(/([bcdfgjklmnpstvx])h/g, "$1").replace(/(.)\1+/g, "$1");

function lev(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}

/** why two names might be the same mill, or null */
export function doubtReason(a: string, b: string): string | null {
  const ka = millKey(a), kb = millKey(b);
  if (!ka || !kb || millGroupKey(a) === millGroupKey(b)) return null;
  if (ka === kb) return "same name without words like Paper / Mills";
  if (soundKey(ka) === soundKey(kb)) return "spelt differently";
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (s.length >= 4 && l.startsWith(s)) return "one name is the start of the other";
  const [ss, sl] = [soundKey(s), soundKey(l)];
  if (ss.length >= 5 && sl.startsWith(ss)) return "spelt differently";
  if (l.length >= 5 && 1 - lev(ka, kb) / l.length >= 0.8) return "very similar spelling";
  const ini = (n: string) => millTokens(n).map((t) => t[0]).join("");
  const ta = millTokens(a), tb = millTokens(b);
  if ((ta.length >= 2 && ini(a) === kb) || (tb.length >= 2 && ini(b) === ka)) return "initials match";
  if (ta.length >= 2 && tb.length >= 2 && ini(a) === ini(b) && soundKey(ta[0]) === soundKey(tb[0])) return "same initials and first word";
  return null;
}

export function groupMills(names: string[], suppliers: { id: string; name: string }[]): MillGroup[] {
  const groups = new Map<string, Map<string, number>>();
  for (const raw of names) {
    const name = raw.replace(/\s+/g, " ").trim();
    const key = exactKey(name) ? millGroupKey(name) : "";
    if (!key) continue;
    const g = groups.get(key) ?? new Map<string, number>();
    g.set(name, (g.get(name) ?? 0) + 1); groups.set(key, g);
  }
  const out: MillGroup[] = [...groups.entries()].map(([key, vs]) => {
    const variants = [...vs.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || b.name.length - a.name.length);
    const same = suppliers.filter((s) => millGroupKey(s.name) === key);
    return { key, name: variants[0].name, variants, reels: variants.reduce((s, v) => s + v.count, 0), supplier: same.length === 1 ? same[0] : null, suggestions: [] };
  }).sort((a, b) => b.reels - a.reels || a.name.localeCompare(b.name));

  for (const g of out) {
    // existing suppliers that may be the same mill (two suppliers with the same key also need a decision)
    if (!g.supplier) {
      for (const s of suppliers) {
        const r = millGroupKey(s.name) === g.key ? "same name as more than one supplier" : doubtReason(g.name, s.name) ?? g.variants.map((v) => doubtReason(v.name, s.name)).find(Boolean) ?? null;
        if (r) g.suggestions.push({ kind: "supplier", target: s.id, name: s.name, reason: r });
      }
    }
  }
  // other names in the file: ask once per pair, on the smaller group
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const a = out[i], b = out[j];
    const r = doubtReason(a.name, b.name) ?? a.variants.flatMap((x) => b.variants.map((y) => doubtReason(x.name, y.name))).find(Boolean) ?? null;
    if (r) b.suggestions.push({ kind: "group", target: a.key, name: a.name, reason: r });
  }
  return out;
}
