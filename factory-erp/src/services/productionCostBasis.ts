import type { Bom, BomItem } from '../types/firebase/boms';
import type { ProductionOrder } from '../types/firebase/production_orders';

/**
 * The cost basis for a production order — the single place that decides which BOM
 * an order costs against.
 *
 * Snapshot authority: an order's own frozen `bomSnapshot` wins. `bomId` alone was
 * never sufficient, because the BOM document is MUTABLE IN PLACE —
 * `BomRevisionService.approveRevision` overwrites `items`/`totalCost` on it — so an
 * order storing only the id was silently re-priced by any later formula change.
 *
 * Deliberately NOT merged. A snapshot that supplied some lines while the live BOM
 * supplied others would produce a cost reproducible from neither document, and the
 * divergence would be invisible. The fallback is the whole live BOM or nothing.
 *
 * The fallback exists only for orders raised before the migration, and only until
 * the in-flight backfill has run (`scripts/backfill-production-order-bom-snapshots.ts`).
 * It is not a supported steady state — it resolves to whatever the BOM says today,
 * which is exactly the pre-migration behaviour.
 *
 * Pure and dependency-free so both `ProductionService` (material consumption) and
 * `MaterialCostingService` (costing) can share it without either importing the
 * other.
 */
export interface OrderCostBasis {
  bomId: string;
  name: string;
  version: string;
  items: BomItem[];
  /** True when the figures came from the order's frozen snapshot. */
  fromSnapshot: boolean;
}

/** True when the order carries a usable frozen basis. */
export function hasBomSnapshot(order: Pick<ProductionOrder, 'bomSnapshot'>): boolean {
  const snapshot = order.bomSnapshot;
  return !!snapshot && Array.isArray(snapshot.items) && snapshot.items.length > 0;
}

/**
 * Resolve the order's BOM items: the frozen snapshot when present, else the live
 * BOM supplied by the caller.
 *
 * @param snapshotItems the order's frozen items, or undefined
 * @param loadLiveBom   reads the current BOM; only called when there is no snapshot
 * @throws when neither a snapshot nor a live BOM is available
 */
export async function resolveOrderCostBasis(
  order: Pick<ProductionOrder, 'bomId' | 'bomSnapshot'>,
  loadLiveBom: () => Promise<Bom | null>,
): Promise<OrderCostBasis> {
  if (hasBomSnapshot(order)) {
    const snapshot = order.bomSnapshot!;
    return {
      bomId: snapshot.bomId ?? order.bomId,
      name: snapshot.bomName,
      version: snapshot.bomVersion,
      items: snapshot.items,
      fromSnapshot: true,
    };
  }

  const bom = await loadLiveBom();
  if (!bom) throw new Error('BOM not found');
  return {
    bomId: bom.id,
    name: bom.name,
    version: bom.version,
    items: bom.items,
    fromSnapshot: false,
  };
}
