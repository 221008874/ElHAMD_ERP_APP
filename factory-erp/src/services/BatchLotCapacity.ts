import { quantityToKg } from './UomService';

/**
 * Lot-weight capacity check for a batch production order.
 *
 * A lot is one machine load weighed in kilograms (e.g. 300 kg of chocolate
 * batter). A batch order can contain several BOM lines for different SKUs; each
 * line's BOM quantities are multiplied by its unit count and compared against the
 * lot's remaining weight. The pure functions here are deliberately free of
 * Firestore/React so the same numbers drive the form's live warning and the
 * server-side refusal.
 *
 * Mass-only rule: a component in a mass unit (kg/g/ton) contributes weight. A
 * counting unit (pieces/boxes) or a volume unit cannot be converted to kilograms
 * without inventing a density, so it is excluded and the result is marked
 * incomplete — the caller must not pretend the lot fully covers the order.
 */

export interface CapacityBomItem {
  productId: string;
  productName?: string;
  unit: string;
  quantity: number;
  wastePercentage?: number;
}

export interface CapacityBatchLine {
  productId: string;
  productName?: string;
  bomId: string;
  quantity: number;
  items: CapacityBomItem[];
}

export interface LotCapacityInput {
  lines: CapacityBatchLine[];
  /** Total lot load in kilograms (0/absent = no weight cap). */
  lotWeightKg?: number;
  /** Weight already committed to earlier members of the same lot, in kilograms. */
  allocatedWeightKg?: number;
}

export interface CapacityLineResult {
  productId: string;
  productName?: string;
  bomId: string;
  requestedQuantity: number;
  /** Mass-based requirement for the requested quantity, in kilograms. */
  requiredKg: number;
  /** How many mass-based BOM units were counted; the rest are not weight-measurable. */
  massComponents: number;
  excludedComponents: number;
  /** Largest whole quantity this line could run if it owned the entire remaining lot. */
  standaloneMaxQuantity: number;
  /** Largest whole quantity this line could run when every line is scaled together. */
  maxQuantity: number;
  valid: boolean;
}

export interface LotCapacityResult {
  /** False when the lot has no weight cap or there is nothing to check. */
  checked: boolean;
  feasible: boolean;
  /** True when every BOM line is fully expressible in mass units. */
  complete: boolean;
  requiredKg: number;
  availableKg: number;
  shortageKg: number;
  lines: CapacityLineResult[];
  /** Whole-unit quantities that fit the remaining lot, scaled across all lines. */
  suggestedQuantities: number[];
}

const EPSILON = 1e-9;

function finitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > EPSILON;
}

/**
 * Weight in kilograms for one BOM line at a given quantity.
 * Returns `null` when any component has no mass unit, so the caller can refuse
 * instead of under-reporting the load.
 */
export function batchLineWeightKg(
  line: Pick<CapacityBatchLine, 'quantity' | 'items'>,
  quantity: number = line.quantity,
): { kg: number; massComponents: number; excludedComponents: number; complete: boolean } | null {
  if (!finitePositive(quantity)) return null;
  let kg = 0;
  let massComponents = 0;
  let excludedComponents = 0;
  for (const item of line.items ?? []) {
    const factor = quantityToKg(Number(item.quantity) * quantity * (1 + (item.wastePercentage ?? 0) / 100), item.unit);
    if (factor === null) {
      excludedComponents += 1;
      continue;
    }
    kg += factor;
    massComponents += 1;
  }
  if (excludedComponents > 0) {
    // Still report the mass subtotal, but never let it stand in for a full check.
    return { kg, massComponents, excludedComponents, complete: false };
  }
  return { kg, massComponents, excludedComponents, complete: true };
}

/**
 * Check a batch's lines against a lot's remaining weight.
 *
 * `suggestedQuantities` scales every line by the same ratio so the batch stays
 * proportional; the last line absorbs rounding so the sum never exceeds the lot.
 */
export function checkLotCapacity(input: LotCapacityInput): LotCapacityResult {
  const lotWeightKg = input.lotWeightKg ?? 0;
  const allocated = Math.max(0, input.allocatedWeightKg ?? 0);
  const availableKg = Math.max(0, lotWeightKg - allocated);
  const checked = finitePositive(lotWeightKg);

  const lines: CapacityLineResult[] = (input.lines ?? []).map((line) => {
    const measured = batchLineWeightKg(line, line.quantity);
    const requiredKg = measured?.kg ?? 0;
    const standaloneMax = measured && measured.kg > EPSILON
      ? Math.floor((line.quantity * availableKg) / measured.kg)
      : 0;
    return {
      productId: line.productId,
      productName: line.productName,
      bomId: line.bomId,
      requestedQuantity: line.quantity,
      requiredKg,
      massComponents: measured?.massComponents ?? 0,
      excludedComponents: measured?.excludedComponents ?? 0,
      standaloneMaxQuantity: Math.max(0, standaloneMax),
      maxQuantity: 0,
      valid: measured !== null && finitePositive(line.quantity),
    };
  });

  const requiredKg = lines.reduce((sum, line) => sum + line.requiredKg, 0);
  const complete = lines.length > 0 && lines.every((line) => line.valid && line.excludedComponents === 0);
  const feasible = !checked || (complete && requiredKg <= availableKg + EPSILON);

  let suggestedQuantities = lines.map((line) => line.requestedQuantity);
  if (checked && complete && requiredKg > availableKg + EPSILON) {
    const ratio = availableKg / requiredKg;
    suggestedQuantities = lines.map((line) => Math.max(0, Math.floor(line.requestedQuantity * ratio)));
    // Give the remainder to the largest line so the suggestion is as close as
    // possible to the request without exceeding the lot.
    let usedKg = 0;
    for (let i = 0; i < suggestedQuantities.length; i += 1) {
      const line = lines[i];
      const qty = suggestedQuantities[i];
      if (!line || !qty) continue;
      usedKg += (line.requiredKg / (line.requestedQuantity || 1)) * qty;
    }
    for (let i = 0; i < lines.length; i += 1) {
      if (usedKg >= availableKg - EPSILON) break;
      const line = lines[i];
      const qty = suggestedQuantities[i];
      if (!line || !qty || line.requestedQuantity <= 0) continue;
      const perUnit = line.requiredKg / line.requestedQuantity;
      const remainingUnits = Math.floor((availableKg - usedKg) / perUnit);
      const add = Math.min(line.requestedQuantity - qty, remainingUnits);
      if (add > 0) {
        suggestedQuantities[i] = qty + add;
        usedKg += perUnit * add;
      }
    }
  } else if (checked && complete) {
    suggestedQuantities = lines.map((line) => line.requestedQuantity);
  }

  // Distribute the per-line proportional cap once the total is known.
  const scale = checked && complete && requiredKg > availableKg + EPSILON
    ? availableKg / requiredKg
    : 1;
  for (const line of lines) {
    line.maxQuantity = Math.max(0, Math.floor(line.requestedQuantity * scale));
  }

  return {
    checked,
    feasible,
    complete,
    requiredKg,
    availableKg,
    shortageKg: Math.max(0, requiredKg - availableKg),
    lines,
    suggestedQuantities,
  };
}