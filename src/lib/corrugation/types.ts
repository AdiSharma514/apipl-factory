/** One paper layer position on the corrugator (5 positions: Top liner, Flute 1, Middle liner, Flute 2, Inner liner). */
export interface Layer {
  gsm: number | null;
  bf: number | null;
  type: string | null; // SK (semi-kraft), VK (virgin kraft), …
}

/** Values as printed on the planning sheet (used to compare with APIPL's own calculation). */
export interface SheetValues {
  layerWeights: (number | null)[];
  linerWeights: (number | null)[];
  trimWaste: (number | null)[];
  boardGsm: number | null;
  burstStrength: number | null;
  boxWeight: number | null;
  trimWastage: number | null;
  totalPaper: number | null;
  actualPaper: number | null;
}

export interface PlanSize {
  sizeText: string;
  length: number | null;
  width: number | null;
  height: number | null;
  scorer: [number | null, number | null, number | null];
  deckle: number | null;      // sheet size — across the machine (mm)
  cutLength: number | null;   // sheet size — cut length (mm)
  quantity: number | null;
  actualQuantity: number | null;
  cuts: number | null;
  ups: number | null;
  description: string | null; // e.g. "72 X 88.5- 60 (PO-428, 230 LBS)"
}

export interface PlanItem {
  serialNo: number;
  itemName: string;
  ply: number | null;
  reelInch: number | null;
  layers: Layer[];            // always 5 positions
  sizes: PlanSize[];
  sheet: SheetValues;
  warnings: string[];
}

export interface ParsedPlan {
  planDate: string | null;    // YYYY-MM-DD
  docNo: string | null;
  items: PlanItem[];
  warnings: string[];
  sourceType: "pdf" | "xlsx";
}

export interface CalcSettings {
  fluteFactor1: number; // position 2
  fluteFactor2: number; // position 4
  glueFlapMm: number;
}

export const DEFAULT_CALC: CalcSettings = { fluteFactor1: 1.45, fluteFactor2: 1.55, glueFlapMm: 35 };
export const LAYER_NAMES = ["Top liner", "Flute 1", "Middle liner", "Flute 2", "Inner liner"] as const;
