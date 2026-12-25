import type { ProductionOrder } from '../types/firebase/production_orders';
import type { LotComponentLine } from '../types/firebase/production_lots';
import { productUnitKey } from '../services/UomService';

/**
 * Mass balance for a production lot: what the member orders actually CONSUMED.
 *
 * The lot records what the machine was charged (`issuedQuantities`), but each
 * member order's completion is what really draws from stock:
 *
 *     consumed = Σ over orders  Σ over frozen BOM lines
 *                item.quantity × (produced + scrap) × (1 + waste%)
 *
 * This is the same arithmetic `ProductionService.completeProduction` and
 * `MaterialCostingService` apply, read from each order's IMMUTABLE
 * `bomSnapshot` (so a later BOM revision cannot rewrite history) and from the
 * order's cumulative `producedQuantity` / `scrappedQuantity`.
 *
 * Pure and dependency-free so the lot detail view and its tests share it.
 * It never moves stock and never posts anything.
 */

export interface LotConsumptionResult {
  /** Consumed material per product and recipe unit. */
  lines: LotComponentLine[];
  /**
   * Orders that produced or scrapped something but carry no frozen BOM
   * snapshot (raised before the snapshot migration), so their consumption
   * cannot be derived. A non-zero count means the mass balance is incomplete.
   */
  ordersWithoutBasis: number;
  /** Products whose quantities must remain separated by recipe unit. */
  mixedUnitProductIds: string[];
}

type ConsumableOrder = Pick<
  ProductionOrder,
  'orderNumber' | 'bomSnapshot' | 'producedQuantity' | 'scrappedQuantity'
>;

export function lotConsumedQuantities(orders: ConsumableOrder[]): LotConsumptionResult {
  const byProduct = new Map<string, LotComponentLine>();
  const unitsByProduct = new Map<string, Set<string>>();
  let ordersWithoutBasis = 0;

  for (const order of orders) {
    const unitsProduced = (order.producedQuantity ?? 0) + (order.scrappedQuantity ?? 0);
    if (unitsProduced <= 0) continue;

    const items = order.bomSnapshot?.items;
    if (!Array.isArray(items) || items.length === 0) {
      ordersWithoutBasis += 1;
      continue;
    }

    for (const item of items) {
      if (!item?.productId) continue;
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      const quantity = item.quantity * unitsProduced * wasteMultiplier;

      const key = productUnitKey(item.productId, item.unit ?? '');
      const existing = byProduct.get(key);
      if (existing) existing.quantity += quantity;
      else {
        byProduct.set(key, {
          productId: item.productId,
          productName: item.productName,
          unit: item.unit,
          quantity,
        });
      }

      const units = unitsByProduct.get(item.productId) ?? new Set<string>();
      units.add((item.unit ?? '').trim().toLowerCase());
      unitsByProduct.set(item.productId, units);
    }
  }

  return {
    lines: [...byProduct.values()],
    ordersWithoutBasis,
    mixedUnitProductIds: [...unitsByProduct.entries()]
      .filter(([, units]) => units.size > 1)
      .map(([productId]) => productId),
  };
}
