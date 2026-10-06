import { BaseService } from './BaseService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type { Bom, BomItem } from '../types/firebase/boms';
import type { Product } from '../types/firebase/products';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { MaterialCostItem, MaterialCostResult } from '../types/firebase/material_costing';
import { resolveOrderCostBasis } from './productionCostBasis';
import { baseUnitOf } from './UomService';

/**
 * Unit comparison, mirroring `UomService`'s internal `norm` (which is private).
 * Duplicated here rather than exported so this guard cannot be broken by a
 * change to the conversion path, and so it stays a pure comparison with no
 * dependency on `uomConversions` being populated.
 */
function normUnit(unit: string | undefined): string {
  return (unit ?? '').trim().toLowerCase();
}

/** Identifies the BOM in guard errors: `BOM "Name" (version V)`. */
function bomLabelOf(bom: { name: string; version: string }): string {
  return `BOM "${bom.name}" (version ${bom.version})`;
}

/**
 * MaterialCostingService — F1: computes actual material cost for production orders.
 *
 * COST AUTHORITY: `BomItem.unitCost` — the formula cost approved when the BOM was
 * authored — is the SINGLE source. It is the same number the BOM total, the cost
 * sheet and the factory's own mix sheet use, so what the shop floor reads is what
 * the ledger books.
 *
 * `Product.costPrice` is DELIBERATELY NOT consulted here. It was previously the
 * primary source with the BOM snapshot as fallback, which meant a later edit to a
 * product master silently re-priced production that the BOM had already fixed:
 *
 *   PGPR     BOM 550, master 250 -> booked 250 (understated ~55%)
 *   cocoa    BOM 490, master 510 -> booked 510 (rose with no BOM change)
 *   glycerin BOM   0, master 250 -> booked 250 (overrode a declared free line)
 *
 * None of those are BOM edits, so none of them appeared anywhere the user could
 * see or approve — the cost simply changed under an unchanged formula. Production
 * orders now carry their own frozen `bomSnapshot` (see `ProductionOrder`), and the
 * master cost is free to move without touching any historical or in-flight figure.
 *
 * An explicit `unitCost: 0` is a REAL declared cost (a free or internally-supplied
 * component) and stays 0. A MISSING cost is an error and is refused — it is never
 * quietly substituted with 0 or with the master price.
 *
 * This service is standalone and testable — it does NOT depend on ProductionService.
 * ProductionService delegates to it for material cost computation.
 */
export class MaterialCostingService {
  private static instance: MaterialCostingService;

  private readonly productionOrders: BaseService<ProductionOrder>;
  private readonly boms: BaseService<Bom>;
  private readonly products: BaseService<Product>;

  private constructor() {
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
    this.boms = new BaseService<Bom>(COLLECTIONS.BOMS);
    this.products = new BaseService<Product>(COLLECTIONS.PRODUCTS);
  }

  static getInstance(): MaterialCostingService {
    if (!MaterialCostingService.instance) {
      MaterialCostingService.instance = new MaterialCostingService();
    }
    return MaterialCostingService.instance;
  }

  /**
   * GUARD, NOT NORMALIZATION (A2-iii′). This is the deliberately incomplete
   * first step of the unit-of-measure remediation.
   *
   * THE PROBLEM. `BomItem.quantity` is expressed in `BomItem.unit`, which
   * `BomForm` auto-fills from `product.unit` but then exposes as an editable
   * dropdown backed by the GENERIC, product-independent `unitOptions` list. The
   * same number is therefore consumed RAW into `stock_levels`, which carries no
   * unit of its own. When a BOM line's unit differs from the unit the component
   * is actually stocked in, the quantity is silently mis-scaled — the kg->g case
   * is a 1000x error that no downstream check can see, because consumption and
   * costing both read the same wrong number and so agree with each other.
   *
   * WHY THIS IS A GUARD AND NOT A CONVERSION. Converting would require knowing
   * what unit the destination stock document is maintained in. That unit is not
   * recorded anywhere: `stock_levels.unitOfMeasure` is declared in the type but
   * written by nothing, and `ProcurementService` normalises only WITHIN a
   * document to its own first line's unit (`convertItemsToPoUnits`), never to a
   * canonical base. So there is no target to convert INTO, and no unit to
   * validate AGAINST. Inventing one would be an assumption about stock data
   * that the codebase does not support.
   *
   * SO THIS REFUSES INSTEAD. A BOM line whose unit matches the component's
   * `unit` or its `baseUnit` is interpreted with factor 1 and proceeds
   * completely unchanged. Anything else cannot be shown to mean the same thing,
   * so completion is refused rather than allowed to book a wrong magnitude.
   * `uomConversions` is deliberately NOT consulted: a conversion existing does
   * not prove stock is held in the target unit, so a missing conversion must not
   * become a way around the guard.
   *
   * THE INVARIANT: never silently interpret a BOM quantity in an unknown stock
   * unit.
   *
   * FOLLOW-UP (A2-i, true normalization). Declare the product's base unit as the
   * unit of record, populate `stock_levels.unitOfMeasure` on stock writes,
   * normalise the procurement chain onto it, backfill existing stock, and only
   * then convert BOM quantities instead of refusing them. That is a data
   * migration and is out of scope here.
   *
   * CALLER: `ProductionService.completeProduction` only, immediately before it
   * maps BOM lines into stock consumption. It is NOT called by
   * `computeMaterialCost`, so costing keeps its independence from the product
   * master — see the note there.
   *
   * READ COST: one product read per distinct component per completion, all issued
   * in a single `Promise.all` before any refusal. Verifying the unit is
   * impossible without the product master, and this is the one place a BOM
   * quantity is about to be compared against stock.
   */
  async assertBomUnitsResolvable(bom: { name: string; version: string }, items: BomItem[]): Promise<void> {
    const distinctIds = [...new Set(items.map((i) => i.productId).filter(Boolean))];
    if (distinctIds.length === 0) return;

    const loaded = await Promise.all(distinctIds.map((id) => this.products.getById(id)));
    const byId = new Map<string, Product>();
    loaded.forEach((p, idx) => {
      if (p) byId.set(distinctIds[idx] as string, p);
    });

    const label = bomLabelOf(bom);

    for (const item of items) {
      const product = byId.get(item.productId);

      // A missing product means the component's stock unit is unknowable, which
      // is exactly the state this guard exists to refuse. Distinct message so it
      // is diagnosable rather than mistaken for a unit mismatch.
      if (!product) {
        throw new Error(
          `${label} component ${item.productName || item.productId} (${item.productId}) has no product master record, so its stock unit is unknown — completion aborted rather than interpreting quantity ${item.quantity} '${item.unit}' against stock of an unknown unit.`,
        );
      }

      const itemUnit = normUnit(item.unit);
      const productUnit = normUnit(product.unit);
      // `baseUnitOf` is the project's canonical base-unit resolution
      // (baseUnit when set, else legacy unit). Used rather than a local copy so
      // this guard cannot drift from `UomService`.
      const baseUnit = baseUnitOf(product);

      // Factor 1: the BOM line is already in the component's stock unit.
      // `UomService.factorToBase` likewise treats BOTH `unit` and `baseUnit` as
      // factor 1 (see its legacy rule), so accepting either keeps the guard and
      // the conversion path in agreement.
      if (itemUnit && (itemUnit === productUnit || itemUnit === normUnit(baseUnit))) continue;

      throw new Error(
        `${label} component ${item.productName || item.productId} (${item.productId}) is authored in unit '${item.unit}' but that product is stocked in unit '${product.unit}' (base unit: '${baseUnit}'). The quantity ${item.quantity} cannot be interpreted against stock without a declared unit of record — completion aborted rather than booking a possibly mis-scaled amount. Author the BOM line in the component's stock unit, or record the unit of record on stock (A2-i).`,
      );
    }
  }

  /**
   * Compute material cost for a production order.
   *
   * Cost authority: the order's frozen `bomSnapshot` when it has one, otherwise
   * the BOM document itself (the pre-snapshot fallback for orders raised before
   * the migration — see the backfill script). In BOTH cases the per-component cost
   * is `BomItem.unitCost`.
   *
   * For each component:
   * 1. Unit cost is `item.unitCost` — the BOM's own approved figure, unchanged
   * 2. Required quantity: bomQty × producedQty × (1 + waste%)
   * 3. Total cost: requiredQty × unitCost
   *
   * `Product.costPrice` is never read, and this method performs NO product read at
   * all — it stays independent of the product master (and of its per-component
   * read cost), which is what the cost-authority policy requires. The unit guard
   * `assertBomUnitsResolvable` lives on this class but is invoked by
   * `ProductionService.completeProduction` at the point of consumption, not here.
   */
  async computeMaterialCost(productionOrderId: string, overrideProducedQuantity?: number): Promise<MaterialCostResult> {
    const order = await this.productionOrders.getById(productionOrderId);
    if (!order) throw new Error('Production order not found');

    const basis = await resolveOrderCostBasis(order, () => this.boms.getById(order.bomId));
    const bom = { bomId: basis.bomId, name: basis.name, version: basis.version, items: basis.items };

    const producedQuantity = overrideProducedQuantity ?? order.producedQuantity;
    if (!producedQuantity || producedQuantity <= 0) {
      throw new Error('Production order has no produced quantity');
    }

    // NOTE: the A2-iii′ unit guard is deliberately NOT invoked here.
    //
    // Costing does not touch stock. Its money is `requiredQuantity × item.unitCost`,
    // and `unitCost` is authoritative and already expressed in the BOM line's own
    // unit, so the booked amount is correct whatever that unit is. Making this
    // method read the product master would break the deliberate cost-authority
    // invariant that costing never depends on a product document existing (see
    // `MaterialCostingService.test.ts`, "works for a BOM line whose product
    // document does not exist"), and would reinstate a per-component read for no
    // accounting benefit.
    //
    // The guard runs where the BOM quantity actually meets stock instead — in
    // `ProductionService.completeProduction`, before the consumption map. A
    // standalone cost computation cannot misread a stock unit because it never
    // compares against one.
    const items: MaterialCostItem[] = bom.items.map((item) => {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      // A1 (with A.7b): quantity is EXACT — deliberately NOT rounded.
      //
      // This used to be `round2(item.quantity * producedQuantity * waste)`,
      // rounding the QUANTITY before it was multiplied by the unit cost. Because
      // the same rounded value also drove stock consumption, costing and stock
      // agreed with each other perfectly, so no cross-check could see the error.
      // It was also economically significant on real data: of 33 persisted BOM
      // lines, 20 diverged under 2dp rounding at some batch size and 9 consumed
      // LITERALLY NOTHING at batch size 1 — a 0.0018 kg line rounded to 0.00 for
      // P = 1..2, booking no cost and moving no stock.
      //
      // The formulation domain is the reason: sub-kilogram quantities are real
      // business values here (gram-scale additives against kg-stocked products),
      // so 4 decimal places is the minimum demonstrated requirement and even 3dp
      // would misstate 0.0018 as 0.002 (+11%). Rounding to a fixed precision is
      // therefore prohibited in economic computation — not replaced by a wider
      // constant.
      //
      // ROUNDING BELONGS ONLY AT THE MONETARY BOUNDARY: `totalCost` (line below)
      // and `totalMaterialCost` are rounded to 2dp because those are currency.
      // See the class docblock for the layer separation.
      const requiredQuantity = item.quantity * producedQuantity * wasteMultiplier;
      if (!Number.isFinite(requiredQuantity)) {
        throw new Error(
          `BOM "${bom.name}" (version ${bom.version}) has a non-numeric quantity for component ${item.productName} (${item.productId}) — material cost cannot be computed`,
        );
      }

      // THE cost authority: the BOM's own `unitCost`. Never the product master.
      //
      // `undefined`/`null` is an ERROR, not a zero — a line nobody priced must
      // abort completion rather than be booked at 0. An explicit `0` passes the
      // finiteness check below and stays 0, which is the whole point of keeping
      // the declared-zero case distinguishable from the unpriced one.
      const unitCost = item.unitCost;
      if (typeof unitCost !== 'number' || !Number.isFinite(unitCost) || unitCost < 0) {
        throw new Error(
          `Component ${item.productName} (${item.productId}) in BOM "${bom.name}" (version ${bom.version}) has no usable unit cost (resolved: ${String(unitCost)}). Set the component cost in the BOM — material cost cannot be computed.`,
        );
      }
      const costSource: MaterialCostItem['costSource'] = 'bom_snapshot';

      const totalCost = Math.round(requiredQuantity * unitCost * 100) / 100;
      if (!Number.isFinite(totalCost)) {
        throw new Error(
          `Component ${item.productName} (${item.productId}) produced a non-finite material cost — completion aborted rather than booking NaN to the ledger`,
        );
      }

      return {
        productId: item.productId,
        productCode: item.productCode,
        productName: item.productName,
        bomQuantity: item.quantity,
        producedQuantity,
        wastePercentage: item.wastePercentage ?? 0,
        requiredQuantity,
        unitCost,
        totalCost,
        costSource,
      };
    });

    const totalMaterialCost = Math.round(items.reduce((sum, i) => sum + i.totalCost, 0) * 100) / 100;
    if (!Number.isFinite(totalMaterialCost)) {
      throw new Error(
        `Material cost for order ${order.orderNumber} is not a finite number — completion aborted rather than booking NaN to the ledger`,
      );
    }

    return {
      productionOrderId,
      orderNumber: order.orderNumber,
      bomId: bom.bomId,
      bomName: bom.name,
      producedQuantity,
      items,
      totalMaterialCost,
    };
  }

  /**
   * Emit the MATERIAL_ISSUE accounting event with enriched data.
   *
   * Enriches the event payload with the per-component cost breakdown
   * (items array) in addition to the total amount. The existing handler
   * reads `amount` and `orderNumber`; the `items` field is additive.
   *
   * Returns the journal entry ID on success, or undefined on failure.
   */
  async emitMaterialIssue(costResult: MaterialCostResult): Promise<string | undefined> {
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled || !settings.defaultWorkInProgressAccountId) return undefined;

    if (costResult.totalMaterialCost <= 0) return undefined;

    const order = await this.productionOrders.getById(costResult.productionOrderId);
    const costCenterId = (order as unknown as { costCenterId?: string })?.costCenterId;

    const journalEntryId = await accountingEventHandler.emit({
      eventType: 'MATERIAL_ISSUE',
      sourceDocumentId: costResult.productionOrderId,
      sourceModule: 'production',
      description: `صرف مواد لأمر ${costResult.orderNumber} - ${costResult.bomName}`,
      entryDate: new Date(),
      data: {
        orderNumber: costResult.orderNumber,
        amount: costResult.totalMaterialCost,
        costCenterId,
        items: costResult.items.map((i) => ({
          productId: i.productId,
          productCode: i.productCode,
          productName: i.productName,
          requiredQuantity: i.requiredQuantity,
          unitCost: i.unitCost,
          totalCost: i.totalCost,
          costSource: i.costSource,
        })),
        producedQuantity: costResult.producedQuantity,
      },
    });

    return journalEntryId ?? undefined;
  }
}

export const materialCostingService = MaterialCostingService.getInstance();
