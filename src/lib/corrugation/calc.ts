import { DEFAULT_CALC, type CalcSettings, type Layer, type PlanSize } from "./types";

/**
 * Corrugation calculations, reproducing the APIPL planning sheet (API-PRD-F-01):
 *  layer weight (kg) = reel width × cut length × cuts × GSM × take-up / 1000
 *  sheet-liner wt    = (deckle × ups) × cut length × cuts × GSM × take-up / 1000
 *  trim waste        = layer weight − sheet-liner wt
 *  board GSM         = Σ GSM × take-up
 *  burst strength    = Σ liner GSM×BF/1000 + Σ flute GSM×BF×0.5/1000   (kg/cm²)
 *  box weight (kg)   = deckle × cut length × board GSM
 * Take-up: liners 1.0, flute 1 = 1.45, flute 2 = 1.55 (configurable in Settings).
 */
export interface ItemCalc {
  takeUp: number[];
  layerWeights: number[];
  linerWeights: number[];
  trimWaste: number[];
  boardGsm: number;
  burstStrength: number;
  boxWeight: number | null;      // first size
  trimWastage: number;
  totalPaper: number;
  actualPaper: number;
  reelMm: number | null;
  sizes: { cuts: number | null; trimMm: number | null; deckleCheck: number | null; cutLengthCheck: number | null; boxWeight: number | null }[];
}

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function takeUpFactors(s: CalcSettings = DEFAULT_CALC) {
  return [1, s.fluteFactor1, 1, s.fluteFactor2, 1];
}

export function calcItem(layers: Layer[], reelInch: number | null, sizes: PlanSize[], s: CalcSettings = DEFAULT_CALC): ItemCalc {
  const f = takeUpFactors(s);
  const reelMm = reelInch ? reelInch * 25.4 : null;
  const layerWeights = [0, 0, 0, 0, 0];
  const linerWeights = [0, 0, 0, 0, 0];
  const sizeCalcs = sizes.map((z) => {
    const ups = z.ups && z.ups > 0 ? z.ups : 1;
    const qty = z.actualQuantity ?? z.quantity;
    const cuts = qty != null ? qty / ups : z.cuts;
    const cut = n(z.cutLength) / 1000;
    for (let i = 0; i < 5; i++) {
      const g = n(layers[i]?.gsm) * f[i];
      if (reelMm) layerWeights[i] += (reelMm / 1000) * cut * n(cuts) * g / 1000;
      linerWeights[i] += ((n(z.deckle) * ups) / 1000) * cut * n(cuts) * g / 1000;
    }
    const isBox = !!(z.length && z.width && z.height);
    return {
      cuts: cuts ?? null,
      trimMm: reelMm && z.deckle ? reelMm - z.deckle * ups : null,
      deckleCheck: isBox && z.scorer.every((x) => x != null) ? n(z.scorer[0]) + n(z.scorer[1]) + n(z.scorer[2]) : null,
      cutLengthCheck: isBox ? 2 * (n(z.length) + n(z.width)) + s.glueFlapMm : null,
      boxWeight: null as number | null,
    };
  });
  const boardGsm = layers.reduce((t, l, i) => t + n(l?.gsm) * f[i], 0);
  const burstStrength = layers.reduce((t, l, i) => t + (n(l?.gsm) * n(l?.bf) * (i === 1 || i === 3 ? 0.5 : 1)) / 1000, 0);
  sizes.forEach((z, i) => {
    sizeCalcs[i].boxWeight = z.deckle && z.cutLength ? (z.deckle / 1000) * (z.cutLength / 1000) * boardGsm / 1000 : null;
  });
  const trimWaste = layerWeights.map((w, i) => (reelMm ? w - linerWeights[i] : 0));
  const totalPaper = reelMm ? layerWeights.reduce((a, b) => a + b, 0) : linerWeights.reduce((a, b) => a + b, 0);
  const actualPaper = linerWeights.reduce((a, b) => a + b, 0);
  return {
    takeUp: f,
    layerWeights,
    linerWeights,
    trimWaste,
    boardGsm,
    burstStrength,
    boxWeight: sizeCalcs[0]?.boxWeight ?? null,
    trimWastage: reelMm ? totalPaper - actualPaper : 0,
    totalPaper,
    actualPaper,
    reelMm,
    sizes: sizeCalcs,
  };
}

/** Relative difference check used to highlight sheet values that do not match the calculation. */
export function differs(sheet: number | null | undefined, calc: number | null | undefined, tolerance = 0.02, absTol = 1.5) {
  if (sheet == null || calc == null || !Number.isFinite(sheet) || !Number.isFinite(calc)) return false;
  const d = Math.abs(sheet - calc);
  return d > absTol && d > Math.abs(calc) * tolerance;
}

/** Product GSM/BF strings in Product Master format (one value per actual layer, outer → inner). */
export function layerConfig(layers: Layer[], ply: number | null, key: "gsm" | "bf") {
  const idx = ply === 3 ? [0, 3, 4] : [0, 1, 2, 3, 4];
  const vals = idx.map((i) => layers[i]?.[key]);
  return vals.every((v) => v != null && v !== 0) ? vals.join("/") : null;
}
