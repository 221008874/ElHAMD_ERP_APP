/**
 * ProductionCostReconciliationService — read-only F1–F5 cost reconciliation.
 *
 * PURPOSE
 *   Reconciles actual production costs (F1 material + F2 labor + F3 overhead +
 *   F4 finished goods receipt) against expected standard costs snapshotted from
 *   the routing at order creation. Surfaces discrepancies with traceable source
 *   references so operators can investigate cost drift.
 *
 * COST AUTHORITY (preserved exactly as existing policy — never altered here):
 *   - BOM unitCost = production costing authority (via frozen bomSnapshot)
 *   - Frozen BOM snapshot = historical costing authority
 *   - Product.costPrice = master-data input only, NEVER read as actual cost
 *   - F1–F5 = accounting record (read from order document / journal entry IDs)
 *
 * GUARANTEES
 *   - Read-only: never modifies posted entries, journal entries, or order costs.
 *   - Never reads Product.costPrice.
 *   - Never introduces automatic cost propagation.
 *   - Respects frozen BOM snapshots (bomSnapshot wins over live BOM).
 *   - Flags pre-migration orders that still use the live-BOM fallback.
 */

import { where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type {
  ProductionCostReconciliationReport,
  ProductionOrderReconciliation,
  ReconciledCostLine,
  ReconciliationConfig,
  ReconciliationStatus,
} from '../types/firebase/production_reconciliation';

const DEFAULT_TOLERANCE = 0.01;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function costLine(
  label: string,
  actual: number,
  expected: number | undefined,
  tolerance: number,
  actualSource: string,
  expectedSource: string,
): ReconciledCostLine {
  const exp = expected ?? 0;
  const variance = round2(actual - exp);
  return {
    label,
    actual: round2(actual),
    expected: exp,
    variance,
    withinTolerance: Math.abs(variance) <= tolerance,
    actualSource,
    expectedSource,
  };
}

export class ProductionCostReconciliationService {
  private readonly productionOrders: BaseService<ProductionOrder>;

  constructor() {
    this.productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
  }

  /**
   * Build a read-only reconciliation report across production orders.
   *
   * Each order's actual costs are read from the order document's cumulative
   * cost fields (populated by completeProduction). Expected costs are read from
   * the routing standard costs snapshotted at order creation. Variances are
   * computed as actual − expected per cost line.
   *
   * @param config optional filtering and tolerance configuration
   * @returns reconciliation report — never mutates any document
   */
  async reconcile(config: ReconciliationConfig = {}): Promise<ProductionCostReconciliationReport> {
    const tolerance = config.tolerance ?? DEFAULT_TOLERANCE;
    const completedOnly = config.completedOnly ?? true;
    const discrepantOnly = config.discrepantOnly ?? false;
    const limit = config.limit;

    const orders = await this.productionOrders.query({
      constraints: completedOnly
        ? [where('status', '==', 'completed')]
        : [],
    });

    const reconciledOrders: ProductionOrderReconciliation[] = [];

    for (const order of orders) {
      const reconciliation = this.reconcileOrder(order, tolerance);
      if (discrepantOnly && reconciliation.status === 'reconciled') continue;
      reconciledOrders.push(reconciliation);
    }

    // Sort by absolute total variance descending for review priority.
    reconciledOrders.sort((a, b) => Math.abs(b.totalVariance) - Math.abs(a.totalVariance));

    const appliedLimit = limit != null ? reconciledOrders.slice(0, limit) : reconciledOrders;

    const totalActualCost = round2(
      appliedLimit.reduce((sum, o) => sum + o.totalActualCost, 0),
    );
    const totalExpectedCost = round2(
      appliedLimit.reduce((sum, o) => sum + o.totalExpectedCost, 0),
    );
    const totalVariance = round2(totalActualCost - totalExpectedCost);

    const reconciledCount = appliedLimit.filter((o) => o.status === 'reconciled').length;
    const discrepantCount = appliedLimit.filter((o) => o.status === 'discrepant').length;
    const noExpectedCostCount = appliedLimit.filter((o) => o.status === 'no_expected_cost').length;
    const liveBomFallbackCount = appliedLimit.filter((o) => o.status === 'live_bom_fallback').length;

    return {
      generatedAt: new Date(),
      orderCount: appliedLimit.length,
      reconciledCount,
      discrepantCount,
      noExpectedCostCount,
      liveBomFallbackCount,
      totalActualCost,
      totalExpectedCost,
      totalVariance,
      orders: appliedLimit,
      topDiscrepancies: appliedLimit.filter((o) => o.status === 'discrepant'),
    };
  }

  /**
   * Reconcile a single production order. Read-only.
   */
  private reconcileOrder(order: ProductionOrder, tolerance: number): ProductionOrderReconciliation {
    const usesLiveBomFallback = !order.bomSnapshot;
    const bomSnapshotId = order.bomSnapshot?.bomId ?? null;

    // ── Actual costs (F1–F4) from the order document ───────────────────────
    // These are the cumulative costs booked by completeProduction.
    const actualMaterial = order.totalMaterialCost ?? 0;
    const actualLabor = order.totalLaborCost ?? 0;
    const actualOverhead = order.totalOverheadCost ?? 0;
    const actualProduction = order.totalProductionCost ?? 0;

    // ── Expected costs from routing standard costs snapshotted at creation ─
    const expectedMaterial = order.expectedMaterialCost;
    const expectedLabor = order.expectedLaborCost;
    const expectedOverhead = order.expectedOverheadCost;
    const expectedProduction = order.expectedProductionCost;
    const hasExpectedCost = expectedProduction != null;

    // ── F1 Material ────────────────────────────────────────────────────────
    const f1 = costLine(
      'Material (F1)',
      actualMaterial,
      expectedMaterial,
      tolerance,
      `order.totalMaterialCost (bomSnapshot: ${bomSnapshotId ?? 'live-BOM fallback'})`,
      expectedMaterial != null
        ? `order.expectedMaterialCost (routing standard at creation)`
        : 'no expected cost (routing lacks standardMaterialCostPerUnit)',
    );

    // ── F2 Labor ───────────────────────────────────────────────────────────
    const f2 = costLine(
      'Labor (F2)',
      actualLabor,
      expectedLabor,
      tolerance,
      `order.totalLaborCost (stage actuals × work center costPerHour)`,
      expectedLabor != null
        ? `order.expectedLaborCost (routing standardLaborCostPerUnit × quantity)`
        : 'no expected cost (routing lacks standardLaborCostPerUnit)',
    );

    // ── F3 Overhead ────────────────────────────────────────────────────────
    const f3 = costLine(
      'Overhead (F3)',
      actualOverhead,
      expectedOverhead,
      tolerance,
      `order.totalOverheadCost (stage actuals × work center overheadRate)`,
      expectedOverhead != null
        ? `order.expectedOverheadCost (routing standardOverheadCostPerUnit × quantity)`
        : 'no expected cost (routing lacks standardOverheadCostPerUnit)',
    );

    // ── F4 Finished Goods Receipt ─────────────────────────────────────────
    const f4 = costLine(
      'Finished Goods Receipt (F4)',
      order.totalProductionCost ?? 0,
      expectedProduction,
      tolerance,
      `order.totalProductionCost (capitalized FG value)`,
      expectedProduction != null
        ? `order.expectedProductionCost (routing standard total × quantity)`
        : 'no expected cost (routing lacks full standard costs)',
    );

    // ── F5 Variance ────────────────────────────────────────────────────────
    const actualVariance = order.productionVariance ?? 0;
    const expectedVariance = 0; // variance is expected to be 0 when actual = expected
    const f5 = costLine(
      'Production Variance (F5)',
      actualVariance,
      expectedVariance,
      tolerance,
      `order.productionVariance (actual − expected, progress-rated)`,
      'zero (no variance expected when actual matches standard)',
    );

    const lines = [f1, f2, f3, f4, f5];
    const discrepancyCount = lines.filter((l) => !l.withinTolerance).length;

    // Determine overall status
    let status: ReconciliationStatus;
    if (usesLiveBomFallback) {
      status = 'live_bom_fallback';
    } else if (!hasExpectedCost) {
      status = 'no_expected_cost';
    } else if (discrepancyCount > 0) {
      status = 'discrepant';
    } else {
      status = 'reconciled';
    }

    // Build discrepancy note
    let discrepancyNote: string | undefined;
    if (status === 'discrepant') {
      const badLines = lines.filter((l) => !l.withinTolerance).map((l) => l.label);
      discrepancyNote = `Variance outside tolerance on: ${badLines.join(', ')}`;
    } else if (status === 'no_expected_cost') {
      discrepancyNote = 'No expected standard costs — routing lacks standard cost configuration';
    } else if (status === 'live_bom_fallback') {
      discrepancyNote = 'Pre-migration order — cost basis from live BOM, not frozen snapshot';
    }

    const totalVariance = round2(actualProduction - (expectedProduction ?? 0));

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      productId: order.productId,
      bomId: order.bomId,
      routingId: order.routingId,
      status,
      usesLiveBomFallback,
      bomSnapshotId,
      lines,
      totalActualCost: round2(actualProduction),
      totalExpectedCost: expectedProduction != null ? round2(expectedProduction) : 0,
      totalVariance,
      discrepancyCount,
      discrepancyNote,
      journalEntryIds: {
        materialIssue: order.materialIssueEntryId,
        laborAbsorption: order.laborEntryId,
        overheadAbsorption: order.overheadEntryId,
        finishedGoodsReceipt: order.completionEntryId,
        productionVariance: order.varianceEntryId,
      },
    };
  }
}

export const productionCostReconciliationService = new ProductionCostReconciliationService();
