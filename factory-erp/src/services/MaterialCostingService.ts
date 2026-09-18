import { BaseService } from './BaseService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type { Bom } from '../types/firebase/boms';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { Product } from '../types/firebase/products';
import type { MaterialCostItem, MaterialCostResult } from '../types/firebase/material_costing';

/**
 * MaterialCostingService — F1: computes actual material cost for production orders.
 *
 * Uses Product.costPrice (inventory cost) as the primary source.
 * Falls back to BomItem.unitCost (BOM snapshot) when costPrice is 0 or missing.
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
   * Compute material cost for a production order.
   *
   * Loads the order, BOM, and component products. For each BOM component:
   * 1. Resolve the actual unit cost from Product.costPrice (primary) or BomItem.unitCost (fallback)
   * 2. Compute required quantity: bomQty × producedQty × (1 + waste%)
   * 3. Compute total cost: requiredQty × unitCost
   *
   * Returns a MaterialCostResult with per-component breakdown and total.
   */
  async computeMaterialCost(productionOrderId: string, overrideProducedQuantity?: number): Promise<MaterialCostResult> {
    const order = await this.productionOrders.getById(productionOrderId);
    if (!order) throw new Error('Production order not found');

    const bom = await this.boms.getById(order.bomId);
    if (!bom) throw new Error('BOM not found');

    const producedQuantity = overrideProducedQuantity ?? order.producedQuantity;
    if (!producedQuantity || producedQuantity <= 0) {
      throw new Error('Production order has no produced quantity');
    }

    // Load all component products in parallel
    const productIds = bom.items.map((item) => item.productId);
    const products = await Promise.all(productIds.map((id) => this.products.getById(id)));
    const productMap = new Map<string, Product>();
    products.forEach((p) => { if (p) productMap.set(p.id, p); });

    const items: MaterialCostItem[] = bom.items.map((item) => {
      const wasteMultiplier = 1 + ((item.wastePercentage ?? 0) / 100);
      const requiredQuantity = Math.round(item.quantity * producedQuantity * wasteMultiplier * 100) / 100;

      // Resolve cost: Product.costPrice (inventory cost) > BomItem.unitCost (snapshot)
      const product = productMap.get(item.productId);
      const productCostPrice = product?.costPrice ?? 0;
      const unitCost = productCostPrice > 0 ? productCostPrice : item.unitCost;
      const costSource: MaterialCostItem['costSource'] = productCostPrice > 0 ? 'product' : 'bom_snapshot';

      const totalCost = Math.round(requiredQuantity * unitCost * 100) / 100;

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

    return {
      productionOrderId,
      orderNumber: order.orderNumber,
      bomId: bom.id,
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
      description: `Material Issue for ${costResult.orderNumber} - ${costResult.bomName}`,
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
