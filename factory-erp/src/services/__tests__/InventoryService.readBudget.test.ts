/**
 * H6 — the dashboard KPI path must not download stock levels twice and must
 * not issue one products.getById per distinct product.
 *
 * The KPI values themselves are unchanged; what is asserted here is the SHAPE
 * of the reads, because a correct number delivered by 12k reads is still an
 * outage on the Spark plan.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

const stats = vi.hoisted(() => ({
  getAllCalls: 0,
  getByIdCalls: 0,
  queryCalls: [] as unknown[][],
  countCalls: [] as unknown[][],
  queryPaginatedCalls: [] as unknown[][],
}));

const levels = vi.hoisted(() => ({ data: [] as unknown[] }));
const products = vi.hoisted(() => ({ data: [] as unknown[] }));
const generalSettings = vi.hoisted(() => ({ value: { cycleCountDays: { A: 30, B: 90, C: 180 } } as { cycleCountDays?: Record<string, number> } | null }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(undefined),
    resolveAuthContext: vi.fn().mockResolvedValue({ userId: 'u', userEmail: 'u@e.com', roleId: 'r', permissions: [] }),
  },
}));

vi.mock('../SettingsService', () => ({
  settingsService: { getGeneralSettings: vi.fn(async () => generalSettings.value) },
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    protected collectionName: string;
    constructor(collectionName: string) { this.collectionName = collectionName; }

    getAll = async () => {
      if (this.collectionName === 'stock_levels') { stats.getAllCalls += 1; return levels.data; }
      return [];
    };

    getById = async () => { stats.getByIdCalls += 1; return null; };

    query = async (options: unknown) => {
      stats.queryCalls.push([this.collectionName, options]);
      if (this.collectionName === 'products') return products.data;
      return [];
    };

    count = async (constraints?: unknown) => {
      stats.countCalls.push([this.collectionName, constraints]);
      const rows = this.collectionName === 'stock_levels' ? (levels.data as Array<{ quantity: number }>) : [];
      const cons = ((constraints ?? []) as Array<Record<string, unknown>>).map((c) => ({
        field: (c.field as string) ?? ((c._field as { segments: string[] }).segments[0] ?? ''),
        op: (c.op as string) ?? (c._op as string),
        value: c.value ?? c._value,
      }));
      return rows.filter((row) => cons.every((c) => {
        if (c.field !== 'quantity') return true;
        if (c.op === '<') return row.quantity < (c.value as number);
        if (c.op === '>') return row.quantity > (c.value as number);
        return true;
      })).length;
    };

    // Paged, because the stock-level scan is the one place the app must read a
    // whole table (Firestore cannot express `quantity <= minimumStockLevel`, a
    // distinct productId count, or a cross-row sum) — and an unbounded read on a
    // dashboard is exactly what the read-budget work removed. The cursor is the
    // index of the next unread row, mirroring `startAfter`.
    queryPaginated = async (options?: { limitCount?: number; cursor?: number }) => {
      stats.queryPaginatedCalls.push([this.collectionName, options]);
      if (this.collectionName !== 'stock_levels') return { data: [], hasMore: false, lastCursor: undefined };
      const all = levels.data as Array<{ id: string }>;
      const start = typeof options?.cursor === 'number' ? options.cursor : 0;
      const size = options?.limitCount ?? 20;
      const data = all.slice(start, start + size);
      const hasMore = start + size < all.length;
      return { data, hasMore, lastCursor: hasMore ? start + size : undefined };
    };
  },
}));

const { InventoryService } = await import('../InventoryService');
const service = new InventoryService();

const FIXED_NOW = new Date('2026-06-15T00:00:00.000Z');

function level(id: string, productId: string, quantity: number, minimumStockLevel: number) {
  return { id, productId, warehouseId: 'wh-1', quantity, minimumStockLevel, productName: productId, productCode: productId, lastCountedAt: null };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(FIXED_NOW);
  stats.getAllCalls = 0;
  stats.getByIdCalls = 0;
  stats.queryCalls = [];
  stats.countCalls = [];
  stats.queryPaginatedCalls = [];
  levels.data = [];
  products.data = [];
  generalSettings.value = { cycleCountDays: { A: 30, B: 90, C: 180 } };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('H6 — getStockSummary read shape', () => {
  it('returns the same KPIs as before', async () => {
    levels.data = [
      level('l1', 'p1', 10, 0),
      level('l2', 'p1', 5, 8),
      level('l3', 'p2', -3, 0),
      level('l4', 'p3', 0, 0),
    ];
    products.data = [{ id: 'p1', abcClass: 'A' }, { id: 'p2', abcClass: 'B' }];

    const s = await service.getStockSummary();

    expect(s.totalProducts).toBe(3);
    expect(s.totalItems).toBe(12);
    // l2 (5 <= 8), l3 (-3 <= 0) and l4 (0 <= 0) are all at or below minimum.
    expect(s.lowStockCount).toBe(3);
    expect(s.negativeStockCount).toBe(1);
    expect(s.cycleDueCount).toBe(4);
    expect(s.cycleOverdueCount).toBe(0);
  });

  it('reads stock levels through ONE paged scan, never getAll', async () => {
    levels.data = [level('l1', 'p1', 1, 0), level('l2', 'p2', 2, 0)];
    const s = await service.getStockSummary();

    // The old path scanned twice via getAll; the interim path scanned once but
    // unboundedly. Now: one scan, paged, with the row count reported.
    expect(stats.getAllCalls).toBe(0);
    expect(stats.queryPaginatedCalls.filter(([coll]) => coll === 'stock_levels')).toHaveLength(1);
    expect(s.levelsScanned).toBe(2);
    expect(s.levelsTruncated).toBe(false);
  });

  it('pages the scan rather than pulling the table in one request', async () => {
    levels.data = Array.from({ length: 1200 }, (_, i) => level(`l${i}`, `p${i}`, 1, 0));
    const s = await service.getStockSummary();

    const pages = stats.queryPaginatedCalls.filter(([coll]) => coll === 'stock_levels');
    expect(pages.length).toBeGreaterThan(1);
    for (const [, opts] of pages) {
      expect((opts as { limitCount?: number }).limitCount).toBeGreaterThan(0);
    }
    expect(s.levelsScanned).toBe(1200);
    expect(s.levelsTruncated).toBe(false);
  });

  it('says so when the scan hits its cap instead of passing a partial count off as whole-company', async () => {
    // More rows than STOCK_SCAN_MAX. The KPI must be flagged, not quietly
    // computed over the prefix — the same "I could not check everything"
    // honesty rule the negative-stock null already follows.
    levels.data = Array.from({ length: 2100 }, (_, i) => level(`l${i}`, `p${i}`, 1, 0));
    const s = await service.getStockSummary();

    expect(s.levelsTruncated).toBe(true);
    expect(s.levelsScanned).toBe(2000); // STOCK_SCAN_MAX
    expect(s.totalProducts).toBe(2000); // describes the rows read, and is flagged as such
  });

  it('issues no per-product getById (no N+1) and one bounded products query', async () => {
    levels.data = Array.from({ length: 40 }, (_, i) => level(`l${i}`, `p${i}`, 1, 0));
    await service.getStockSummary();

    expect(stats.getByIdCalls).toBe(0);
    const productQueries = stats.queryCalls.filter(([coll]) => coll === 'products');
    expect(productQueries).toHaveLength(1);
    const opts = productQueries[0]![1] as { limitCount: number; orderByField: string };
    expect(opts.limitCount).toBeGreaterThan(0);
    expect(opts.limitCount).toBeLessThanOrEqual(500);
    expect(opts.orderByField).toBe('name');
  });

  it('derives the negative-stock KPI from a count aggregation, not from the download', async () => {
    levels.data = [level('l1', 'p1', 1, 0)];
    await service.getStockSummary();

    const stockCounts = stats.countCalls.filter(([coll]) => coll === 'stock_levels');
    expect(stockCounts).toHaveLength(1);
    const constraint = (stockCounts[0]![1] as unknown[])[0] as {
      _field: { segments: string[] };
      _op: string;
      _value: unknown;
    };
    expect(constraint._field.segments).toEqual(['quantity']);
    expect(constraint._op).toBe('<');
    expect(constraint._value).toBe(0);
  });

  it('falls back to the conservative class when a product is outside the bounded page', async () => {
    // p1 is inside the bounded products page with class A (30-day cycle),
    // p2 is not in the page at all and must default to class C (180 days).
    levels.data = [
      { ...level('l1', 'p1', 1, 0), lastCountedAt: { toDate: () => new Date(Date.now() - 60 * 864e5) } },
      { ...level('l2', 'p2', 1, 0), lastCountedAt: { toDate: () => new Date(Date.now() - 60 * 864e5) } },
    ];
    products.data = [{ id: 'p1', abcClass: 'A' }];

    const s = await service.getStockSummary();

    // p1: 60 days since count on a 30-day cycle -> due. p2: 60 days on a
    // 180-day cycle -> not yet due. Only p1 counts.
    expect(s.cycleDueCount).toBe(1);
    expect(s.cycleOverdueCount).toBe(1);
  });

  it('getDueCycleCounts also uses the single bounded product page', async () => {
    levels.data = [level('l1', 'p1', 1, 0), level('l2', 'p2', 1, 0)];
    products.data = [];

    const due = await service.getDueCycleCounts();

    expect(due.length).toBe(2);
    expect(stats.getByIdCalls).toBe(0);
    expect(stats.queryCalls.filter(([coll]) => coll === 'products')).toHaveLength(1);
  });
});
