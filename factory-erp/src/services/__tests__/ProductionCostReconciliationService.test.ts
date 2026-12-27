/**
 * Production Cost Reconciliation Service Tests — F1–F5 read-only reconciliation.
 *
 * Verifies:
 * - Actual costs (F1–F4) read from order document, never from Product.costPrice
 * - Expected costs from routing standard costs snapshotted at creation
 * - Variance = actual − expected per cost line
 * - Reconciliation status: reconciled / discrepant / no_expected_cost / live_bom_fallback
 * - Frozen BOM snapshot respected (bomSnapshotId present = snapshot authority)
 * - Live-BOM fallback orders flagged (pre-migration, no bomSnapshot)
 * - Report is read-only: no writes to any collection
 * - Tolerance filtering and discrepant-only filtering
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

// ════════════════════════════════════════════════════════════════
// Mock Store
// ════════════════════════════════════════════════════════════════

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
  writes: [] as string[],
}));

// ════════════════════════════════════════════════════════════════
// Firebase Mock (read-only for reconciliation — writes are tracked)
// ════════════════════════════════════════════════════════════════

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function genId() {
    mockStore.docCounter++;
    return `mock-${mockStore.docCounter}`;
  }

  function matchesConstraints(docVal: Record<string, unknown>): boolean {
    for (const c of activeConstraints) {
      if (c.op === '==') {
        if (docVal[c.field] !== c.value) return false;
      } else if (c.op === 'in') {
        const arr = c.value as unknown[];
        if (!arr.includes(docVal[c.field])) return false;
      }
    }
    return true;
  }

  const runDocsQuery = vi.fn(async (q: unknown) => {
    activeConstraints = [];
    const qObj = q as Record<string, unknown>;
    const colName = (qObj.col as string) || (qObj.collectionName as string);
    if (qObj.constraints && Array.isArray(qObj.constraints)) {
      activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
    }
    const colData = mockStore.data[colName];
    if (!colData) return { docs: [], size: 0 };
    let entries = Object.entries(colData);
    if (activeConstraints.length > 0) {
      entries = entries.filter(([, d]) => matchesConstraints(d as Record<string, unknown>));
    }
    return {
      docs: entries.map(([id, d]) => ({
        id,
        data: () => {
          const { id: _id, ...rest } = d;
          return rest;
        },
      })),
      size: entries.length,
    };
  });

  return {
    collection: (_db: unknown, name: string) => {
      if (!mockStore.data[name]) mockStore.data[name] = {};
      return { id: name, col: name, collectionName: name };
    },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) {
        const ref = first as { collectionName?: string; id: string };
        return { col: ref.collectionName ?? ref.id, id: genId() };
      }
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const docData = mockStore.data[ref.col]?.[ref.id];
      if (!docData) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...docData }) };
    }),
    getDocs: runDocsQuery,
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    query: vi.fn((...args: unknown[]) => ({
      col: args[0]?.col ?? args[0]?.collectionName,
      constraints: args.slice(1),
    })),
    write: vi.fn(async (path: string) => {
      mockStore.writes.push(path);
    }),
  };
});

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['accounting:read', 'production:write'] as any,
}));

vi.mock('../../services/AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    requireAllPermissions: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

function completedOrder(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'order-' + mockStore.docCounter,
    orderNumber: 'PO-0001',
    productId: 'prod-chocolate',
    bomId: 'bom-chocolate-v1',
    routingId: 'routing-chocolate-v1',
    status: 'completed',
    quantity: 100,
    producedQuantity: 100,
    scrappedQuantity: 0,
    // ── Actual costs (booked by completeProduction) ──
    totalMaterialCost: 500,
    totalLaborCost: 200,
    totalOverheadCost: 100,
    totalProductionCost: 800,
    productionVariance: 0,
    // ── Expected costs (snapshotted from routing at creation) ──
    expectedMaterialCost: 500,
    expectedLaborCost: 200,
    expectedOverheadCost: 100,
    expectedProductionCost: 800,
    // ── Frozen BOM snapshot ──
    bomSnapshot: {
      bomId: 'bom-chocolate-v1',
      bomName: 'Chocolate BOM v1',
      bomVersion: '1.0',
      items: [
        {
          productId: 'comp-cocoa',
          productCode: 'COCOA',
          productName: 'Cocoa Powder',
          unit: 'kg',
          quantity: 5,
          unitCost: 100,
          wastePercentage: 0,
        },
      ],
      totalCost: 500,
      snapshottedAt: { toDate: () => new Date('2026-01-01T00:00:00Z') },
    },
    // ── Journal entry IDs ──
    materialIssueEntryId: 'je-material-1',
    laborEntryId: 'je-labor-1',
    overheadEntryId: 'je-overhead-1',
    completionEntryId: 'je-fg-1',
    varianceEntryId: 'je-variance-1',
    ...overrides,
  } as unknown as Record<string, unknown>;
}

describe('ProductionCostReconciliationService', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.writes = [];
  });

  it('reconciles an order where actual matches expected (F1–F5 all within tolerance)', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({}),
    };

    const report = await productionCostReconciliationService.reconcile();

    expect(report.orderCount).toBe(1);
    expect(report.reconciledCount).toBe(1);
    expect(report.discrepantCount).toBe(0);
    expect(report.totalActualCost).toBe(800);
    expect(report.totalExpectedCost).toBe(800);
    expect(report.totalVariance).toBe(0);

    const order = report.orders[0];
    expect(order.status).toBe('reconciled');
    expect(order.usesLiveBomFallback).toBe(false);
    expect(order.bomSnapshotId).toBe('bom-chocolate-v1');
    expect(order.discrepancyCount).toBe(0);
    expect(order.lines).toHaveLength(5);
    expect(order.lines[0].label).toBe('Material (F1)');
    expect(order.lines[0].actual).toBe(500);
    expect(order.lines[0].expected).toBe(500);
    expect(order.lines[0].variance).toBe(0);
    expect(order.lines[0].withinTolerance).toBe(true);
    expect(order.journalEntryIds.materialIssue).toBe('je-material-1');
    expect(order.journalEntryIds.finishedGoodsReceipt).toBe('je-fg-1');
  });

  it('flags discrepant orders when actual differs from expected beyond tolerance', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({
        totalMaterialCost: 600, // actual 600 vs expected 500 → +100 variance
        totalProductionCost: 900, // actual 900 vs expected 800 → +100 variance
        productionVariance: 100,
      }),
    };

    const report = await productionCostReconciliationService.reconcile();

    expect(report.discrepantCount).toBe(1);
    expect(report.reconciledCount).toBe(0);
    const order = report.orders[0];
    expect(order.status).toBe('discrepant');
    expect(order.discrepancyCount).toBeGreaterThan(0);
    expect(order.discrepancyNote).toContain('Material (F1)');
    expect(order.totalVariance).toBe(100);
    expect(report.topDiscrepancies).toContain(order);
  });

  it('flags orders with no expected standard costs (no_expected_cost)', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({
        expectedMaterialCost: undefined,
        expectedLaborCost: undefined,
        expectedOverheadCost: undefined,
        expectedProductionCost: undefined,
      }),
    };

    const report = await productionCostReconciliationService.reconcile();

    expect(report.noExpectedCostCount).toBe(1);
    const order = report.orders[0];
    expect(order.status).toBe('no_expected_cost');
    expect(order.discrepancyNote).toContain('No expected standard costs');
  });

  it('flags pre-migration orders using live-BOM fallback (no bomSnapshot)', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({
        bomSnapshot: undefined,
      }),
    };

    const report = await productionCostReconciliationService.reconcile();

    expect(report.liveBomFallbackCount).toBe(1);
    const order = report.orders[0];
    expect(order.status).toBe('live_bom_fallback');
    expect(order.usesLiveBomFallback).toBe(true);
    expect(order.bomSnapshotId).toBeNull();
    expect(order.discrepancyNote).toContain('live BOM');
  });

  it('never reads Product.costPrice — no product collection reads occur', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({}),
    };

    await productionCostReconciliationService.reconcile();

    // The reconciliation service only reads production_orders. It never touches
    // products (where Product.costPrice lives).
    expect(mockStore.data.products).toBeUndefined();
  });

  it('is read-only — performs no writes to any collection', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({}),
    };

    await productionCostReconciliationService.reconcile();

    expect(mockStore.writes).toEqual([]);
  });

  it('filters to discrepant-only when configured', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({}), // reconciled
      'order-2': completedOrder({
        totalMaterialCost: 600,
        totalProductionCost: 900,
        productionVariance: 100,
      }), // discrepant
    };

    const report = await productionCostReconciliationService.reconcile({ discrepantOnly: true });

    expect(report.orderCount).toBe(1);
    expect(report.orders[0].status).toBe('discrepant');
  });

  it('uses configurable tolerance', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    // Variance of 0.02 is within 0.05 tolerance but outside 0.01 default
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({
        totalMaterialCost: 500.02,
        totalProductionCost: 800.02,
        expectedMaterialCost: 500,
        expectedProductionCost: 800,
        productionVariance: 0.02,
      }),
    };

    const defaultReport = await productionCostReconciliationService.reconcile();
    expect(defaultReport.orders[0].status).toBe('discrepant');

    const looseReport = await productionCostReconciliationService.reconcile({ tolerance: 0.05 });
    expect(looseReport.orders[0].status).toBe('reconciled');
  });

  it('limits results when configured', async () => {
    const { productionCostReconciliationService } = await import('../ProductionCostReconciliationService');
    mockStore.data[COLLECTIONS.PRODUCTION_ORDERS] = {
      'order-1': completedOrder({}),
      'order-2': completedOrder({}),
      'order-3': completedOrder({}),
    };

    const report = await productionCostReconciliationService.reconcile({ limit: 2 });
    expect(report.orderCount).toBe(2);
  });
});
