import { extractPo, guessCustomerName, normalize, refineCustomerGuesses } from "./match";
import type { ParsedPlan } from "./types";

export type ItemType = "box" | "tray" | "top" | "bottom" | "sheet" | "other";

/** No height → sheet; otherwise TRAY / TOP / BOTTOM in the name, else box. */
export function guessItemType(itemName: string, height: number | null): ItemType {
  if (!height) return "sheet";
  const n = ` ${itemName.toUpperCase().replace(/[^A-Z]+/g, " ")} `;
  if (n.includes(" TRAY")) return "tray";
  if (n.includes(" TOP ")) return "top";
  if (n.includes(" BOTTOM")) return "bottom";
  return "box";
}

export interface CustomerRef { id: string; customer_name: string; customer_code: string }

/** Builds the save_corrugation_plan payload from a parsed sheet, with customer suggestions. */
export function buildPlanPayload(plan: ParsedPlan, opts: { fileName?: string; customers?: CustomerRef[] } = {}) {
  const guesses = refineCustomerGuesses(plan.items.map((i) => guessCustomerName(i.itemName)));
  const byName = new Map((opts.customers ?? []).map((c) => [normalize(c.customer_name), c]));
  const findCustomer = (g: string) => {
    const n = normalize(g);
    if (byName.has(n)) return byName.get(n)!;
    // existing customer whose name starts with the guess (or vice versa), unique
    const cands = (opts.customers ?? []).filter((c) => { const cn = normalize(c.customer_name); return cn.startsWith(n + " ") || n.startsWith(cn + " ") || cn === n; });
    return cands.length === 1 ? cands[0] : null;
  };
  return {
    plan_date: plan.planDate,
    doc_no: plan.docNo,
    source_type: plan.sourceType,
    source_file_name: opts.fileName ?? null,
    items: plan.items.map((it, idx) => {
      const existing = findCustomer(guesses[idx]);
      return {
        serial_no: it.serialNo,
        item_name: it.itemName,
        ply: it.ply,
        reel_inch: it.reelInch,
        layers: it.layers,
        sheet_values: it.sheet,
        customer_id: existing?.id ?? null,
        new_customer_name: existing ? null : guesses[idx],
        customer_po_number: extractPo(it.sizes.map((s) => s.description)),
        sizes: it.sizes.map((s) => ({
          size_text: s.sizeText, length: s.length, width: s.width, height: s.height,
          scorer_1: s.scorer[0], scorer_2: s.scorer[1], scorer_3: s.scorer[2],
          deckle: s.deckle, cut_length: s.cutLength, quantity: s.quantity, actual_quantity: s.actualQuantity,
          cuts: s.cuts, ups: s.ups, description: s.description, link_mode: "create_job", item_type: guessItemType(it.itemName, s.height),
        })),
      };
    }),
  };
}
