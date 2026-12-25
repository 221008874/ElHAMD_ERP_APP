/**
 * Reconciliation between the two material-cost sources a production order has:
 *
 * - the ROUTING standard (`standardMaterialCostPerUnit`), snapshotted onto the
 *   order as `expectedMaterialCost` at creation, and
 * - the BOM's theoretical cost (`Bom.totalCost` / `bomSnapshot.totalCost`),
 *   which is what completion actually consumes and books.
 *
 * Both are kept: the routing standard is the plan the variance is measured
 * against, and the BOM is the recipe the material issue follows. Neither is
 * silently replaced by the other — but a disagreement larger than the
 * configured tolerance is worth a visible warning, because a variance report
 * built on a stale standard looks like a real production loss.
 *
 * Pure and dependency-free so the order form (pre-save) and the order detail
 * page (post-save) can share exactly one rule.
 */

export interface MaterialCostReconciliation {
  /** Standard material cost of ONE unit, from the routing. */
  routingStandardPerUnit: number;
  /** Theoretical material cost of ONE unit, from the BOM. */
  bomTheoreticalPerUnit: number;
  /** routing − BOM (positive = the routing standard is higher). */
  difference: number;
  /** Absolute difference as a percentage of the larger of the two figures. */
  differencePct: number;
  /** True when `differencePct` is strictly greater than the tolerance. */
  exceedsTolerance: boolean;
}

const isUsable = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Compare a routing standard with a BOM theoretical cost, both per ONE unit.
 *
 * Returns `null` when either figure is missing/invalid: there is nothing to
 * reconcile, and inventing a zero would report a 100% difference against a
 * standard that was simply never configured.
 *
 * The tolerance is a percentage of the LARGER figure, so the check is
 * symmetric: it does not matter which of the two is over-stated. A tolerance
 * of 0 warns on any non-zero difference.
 */
export function reconcileMaterialCosts(
  routingStandardPerUnit: number | null | undefined,
  bomTheoreticalPerUnit: number | null | undefined,
  tolerancePct: number,
): MaterialCostReconciliation | null {
  if (!isUsable(routingStandardPerUnit) || !isUsable(bomTheoreticalPerUnit)) return null;

  const difference = routingStandardPerUnit - bomTheoreticalPerUnit;
  const denominator = Math.max(routingStandardPerUnit, bomTheoreticalPerUnit);
  const differencePct = denominator > 0 ? (Math.abs(difference) / denominator) * 100 : 0;
  const tolerance = Number.isFinite(tolerancePct) && tolerancePct > 0 ? tolerancePct : 0;

  return {
    routingStandardPerUnit,
    bomTheoreticalPerUnit,
    difference,
    differencePct,
    exceedsTolerance: differencePct > tolerance,
  };
}
