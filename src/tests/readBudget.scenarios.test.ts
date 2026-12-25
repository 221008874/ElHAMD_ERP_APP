/**
 * Read-budget scenarios.
 *
 * Three fixed scenarios are measured through the REAL services against an
 * in-memory Firestore mock, and compared with `scripts/read-budget-scenarios.json`:
 *
 *   - `dashboard-load`        one fully-permitted dashboard KPI load
 *   - `accounting-statements` six accounting statement tabs over one ledger
 *   - `list-navigation`       open a list, go to page 2, then search
 *
 * The meter counts SDK I/O calls (`requests`) and billable document reads
 * (`documents`). It is a regression gate, not a profiler: the numbers describe
 * this code's read shape. Real-project spot checks are recorded separately.
 *
 * Why a mock and not the emulator: no production code may run against a real
 * project here (quota) and the emulator bills nothing, so it would not measure
 * the thing this test is about. The mock implements the query semantics the
 * scenarios use (filters, ordering, cursors, limits, aggregations) and reports
 * every call to the meter.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aggregationReads, createReadMeter, readBudgetOf, type ReadOperation } from './readMeter';
import baseline from '../../scripts/read-budget-scenarios.json';

// ─────────────────────────────────────────────────────────────
// In-memory store + read meter
// ─────────────────────────────────────────────────────────────
const mockStore = {
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
};

const meter = createReadMeter();

type StoredValue = unknown;

interface MockConstraint {
  kind: 'where' | 'order' | 'limit' | 'startAfter';
  field?: string | { __documentId: true };
  op?: string;
  value?: StoredValue;
  direction?: 'asc' | 'desc';
  count?: number;
  cursor?: unknown;
}

interface MockQuery {
  col: string;
  constraints: MockConstraint[];
}

function toMillis(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object') {
    const v = value as { toMillis?: () => number; toDate?: () => Date; seconds?: number };
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
  }
  return null;
}

/** Ordering/range comparison that understands Timestamps, Dates and strings. */
function compareValues(a: unknown, b: unknown): number {
  const am = toMillis(a);
  const bm = toMillis(b);
  if (am != null && bm != null) return am - bm;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const as = String(a ?? '');
  const bs = String(b ?? '');
  return as < bs ? -1 : as > bs ? 1 : 0;
}

function fieldValue(data: Record<string, unknown>, id: string, field: string | { __documentId: true } | undefined): unknown {
  if (field == null) return undefined;
  if (typeof field === 'object' && field.__documentId) return id;
  const path = String(field);
  if (!path.includes('.')) return data[path];
  let current: unknown = data;
  for (const part of path.split('.')) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function matches(data: Record<string, unknown>, id: string, constraints: MockConstraint[]): boolean {
  for (const c of constraints) {
    if (c.kind !== 'where') continue;
    const value = fieldValue(data, id, c.field);
    switch (c.op) {
      case '==':
        if (value !== c.value) return false;
        break;
      case '!=':
        if (value === c.value) return false;
        break;
      case 'in':
        if (!Array.isArray(c.value) || !c.value.includes(value)) return false;
        break;
      case 'not-in':
        if (Array.isArray(c.value) && c.value.includes(value)) return false;
        break;
      case 'array-contains':
        if (!Array.isArray(value) || !value.includes(c.value)) return false;
        break;
      case 'array-contains-any':
        if (!Array.isArray(value) || !Array.isArray(c.value) || !c.value.some((v) => value.includes(v))) return false;
        break;
      case '<':
        if (!(compareValues(value, c.value) < 0)) return false;
        break;
      case '<=':
        if (!(compareValues(value, c.value) <= 0)) return false;
        break;
      case '>':
        if (!(compareValues(value, c.value) > 0)) return false;
        break;
      case '>=':
        if (!(compareValues(value, c.value) >= 0)) return false;
        break;
      default:
        throw new Error(`Mock Firestore: unsupported operator ${String(c.op)}`);
    }
  }
  return true;
}

/**
 * Apply filters, ordering, startAfter and limit exactly once.
 *
 * Accepts a bare collection reference too (`getAll()` calls `getDocs` on one):
 * it has no constraints and its name is in `id`.
 */
function runQuery(q: MockQuery): Array<{ id: string; data: Record<string, unknown> }> {
  const constraints = q.constraints ?? [];
  const collectionName = q.col ?? (q as unknown as { id: string }).id;
  const col = mockStore.data[collectionName] ?? {};
  let rows = Object.entries(col).map(([id, data]) => ({ id, data: data as Record<string, unknown> }));
  rows = rows.filter(({ id, data }) => matches(data, id, constraints));

  const order = constraints.find((c) => c.kind === 'order');
  if (order?.field) {
    rows.sort((a, b) => {
      const cmp = compareValues(
        fieldValue(a.data, a.id, order.field),
        fieldValue(b.data, b.id, order.field),
      );
      const directed = order.direction === 'desc' ? -cmp : cmp;
      return directed !== 0 ? directed : (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  } else {
    rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const startAfter = constraints.find((c) => c.kind === 'startAfter');
  if (startAfter?.cursor) {
    const cursor = startAfter.cursor as { id?: string };
    const index = cursor.id ? rows.findIndex((r) => r.id === cursor.id) : -1;
    if (index >= 0) rows = rows.slice(index + 1);
  }

  const limit = constraints.find((c) => c.kind === 'limit');
  if (limit?.count != null) rows = rows.slice(0, limit.count);
  return rows;
}

function snapshotOf(rows: Array<{ id: string; data: Record<string, unknown> }>) {
  return {
    docs: rows.map(({ id, data }) => ({ id, data: () => ({ ...data }) })),
    size: rows.length,
    empty: rows.length === 0,
    forEach: (fn: (doc: { id: string; data: () => Record<string, unknown> }) => void) =>
      rows.forEach(({ id, data }) => fn({ id, data: () => ({ ...data }) })),
  };
}

function record(operation: ReadOperation, collection: string, documents: number): void {
  meter.record(operation, collection, documents);
}

// ─────────────────────────────────────────────────────────────
// Firebase mocks
// ─────────────────────────────────────────────────────────────
vi.mock('../lib/firebase', () => ({
  db: {},
  auth: { currentUser: null },
}));

vi.mock('../services/AuthorizationService', () => {
  const permissions = [
    'inventory:read', 'inventory:write',
    'procurement:read', 'procurement:write',
    'production:read', 'production:write',
    'quality:read', 'quality:write',
    'assets:read', 'assets:write',
    'sales:read', 'sales:write',
    'accounting:read', 'accounting:write', 'accounting:post',
    'reports:read', 'users:read', 'documents:read',
  ];
  const context = { userId: 'meter-user', userEmail: 'meter@test.com', roleId: 'meter-role', permissions };
  return {
    AuthorizationService: {
      resolveAuthContext: vi.fn().mockResolvedValue(context),
      requirePermission: vi.fn().mockResolvedValue(context),
      requireAnyPermission: vi.fn().mockResolvedValue(context),
      requireAllPermissions: vi.fn().mockResolvedValue(context),
    },
  };
});

vi.mock('firebase/firestore', () => {
  function makeTimestamp(ms: number) {
    return {
      __timestamp: true,
      seconds: Math.floor(ms / 1000),
      nanoseconds: (ms % 1000) * 1_000_000,
      toMillis: () => ms,
      toDate: () => new Date(ms),
      valueOf: () => ms,
      isEqual: (other: { toMillis?: () => number }) => other?.toMillis?.() === ms,
    };
  }

  const Timestamp = {
    now: () => makeTimestamp(Date.now()),
    fromDate: (date: Date) => makeTimestamp(date.getTime()),
    fromMillis: (ms: number) => makeTimestamp(ms),
  };

  return {
    collection: (_db: unknown, name: string) => ({ id: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      function nextId() {
        mockStore.docCounter += 1;
        return `mock-${mockStore.docCounter}`;
      }
      if (third !== undefined) return { col: second, id: third };
      if (second !== undefined) {
        const firstRef = first as { collectionName?: string; id?: string };
        return { col: firstRef.collectionName ?? firstRef.id ?? second, id: second };
      }
      const firstRef = first as { collectionName?: string; id?: string };
      return { col: firstRef.collectionName ?? firstRef.id, id: nextId() };
    }),
    query: vi.fn((ref: { id?: string; collectionName?: string }, ...constraints: MockConstraint[]) => ({
      col: ref.collectionName ?? ref.id,
      constraints,
    })),
    where: vi.fn((field: string | { __documentId: true }, op: string, value: unknown) => ({
      kind: 'where', field, op, value,
    })),
    orderBy: vi.fn((field: string, direction?: 'asc' | 'desc') => ({
      kind: 'order', field, direction: direction ?? 'asc',
    })),
    limit: vi.fn((count: number) => ({ kind: 'limit', count })),
    startAfter: vi.fn((cursor: unknown) => ({ kind: 'startAfter', cursor })),
    documentId: vi.fn(() => ({ __documentId: true })),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      record('document', ref.col, 1);
      const data = mockStore.data[ref.col]?.[ref.id];
      if (!data) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...data }) };
    }),
    getDocs: vi.fn(async (q: MockQuery) => {
      const rows = runQuery(q);
      if (typeof process !== 'undefined' && process.env.READ_METER_DEBUG) {
        console.info('[fs-read]', q.col ?? (q as unknown as { id: string }).id, JSON.stringify((q.constraints ?? []).map((c) => `${c.kind}:${String(c.field ?? '')}:${c.count ?? ''}`)), rows.length);
      }
      record('query', q.col ?? (q as unknown as { id: string }).id, rows.length);
      return snapshotOf(rows);
    }),
    getCountFromServer: vi.fn(async (q: MockQuery) => {
      const count = runQuery(q).length;
      record('count', q.col, aggregationReads(count));
      return { data: () => ({ count }) };
    }),
    getAggregateFromServer: vi.fn(async (q: MockQuery, spec: Record<string, { __aggregate: string; field?: string }>) => {
      const rows = runQuery(q);
      record('aggregate', q.col, aggregationReads(rows.length) * Object.keys(spec).length);
      const result: Record<string, number> = {};
      for (const [alias, aggregate] of Object.entries(spec)) {
        if (aggregate.__aggregate === 'count') {
          result[alias] = rows.length;
        } else if (aggregate.__aggregate === 'sum') {
          result[alias] = rows.reduce((acc, r) => acc + (Number(fieldValue(r.data, r.id, aggregate.field)) || 0), 0);
        } else if (aggregate.__aggregate === 'average') {
          result[alias] = rows.length === 0
            ? 0
            : rows.reduce((acc, r) => acc + (Number(fieldValue(r.data, r.id, aggregate.field)) || 0), 0) / rows.length;
        }
      }
      return { data: () => result };
    }),
    count: vi.fn(() => ({ __aggregate: 'count' })),
    sum: vi.fn((field: string) => ({ __aggregate: 'sum', field })),
    average: vi.fn((field: string) => ({ __aggregate: 'average', field })),
    serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
    Timestamp,
    FieldValue: {
      serverTimestamp: vi.fn(() => ({ __sentinel: 'serverTimestamp' })),
      increment: vi.fn((n: number) => ({ __increment: n })),
      arrayUnion: vi.fn((...v: unknown[]) => ({ __arrayUnion: v })),
      arrayRemove: vi.fn((...v: unknown[]) => ({ __arrayRemove: v })),
      deleteField: vi.fn(() => ({ __delete: true })),
    },
    increment: vi.fn((n: number) => ({ __increment: n })),
    arrayUnion: vi.fn((...v: unknown[]) => ({ __arrayUnion: v })),
    arrayRemove: vi.fn((...v: unknown[]) => ({ __arrayRemove: v })),
    deleteField: vi.fn(() => ({ __delete: true })),
    addDoc: vi.fn(async () => ({ id: 'mock-add', col: '' })),
    setDoc: vi.fn(async () => {}),
    updateDoc: vi.fn(async () => {}),
    deleteDoc: vi.fn(async () => {}),
    runTransaction: vi.fn(async (_db: unknown, operation: (tx: unknown) => Promise<unknown>) =>
      operation({
        get: vi.fn(async (ref: { col: string; id: string }) => {
          record('document', ref.col, 1);
          const data = mockStore.data[ref.col]?.[ref.id];
          return data
            ? { id: ref.id, exists: () => true, data: () => ({ ...data }) }
            : { id: ref.id, exists: () => false, data: () => undefined };
        }),
        set: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      })),
    writeBatch: vi.fn(() => ({
      set: vi.fn(), update: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}),
    })),
    onSnapshot: vi.fn(),
  };
});

// ─────────────────────────────────────────────────────────────
// Seeding
// ─────────────────────────────────────────────────────────────
const MONTH_START = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const NOW = Date.now();

function seed(collection: string, id: string, data: Record<string, unknown>): void {
  mockStore.data[collection] ??= {};
  mockStore.data[collection]![id] = { id, ...data };
}

function ts(ms: number) {
  return {
    __timestamp: true,
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
    toMillis: () => ms,
    toDate: () => new Date(ms),
    valueOf: () => ms,
  };
}

function seedDashboardData(): void {
  // Inventory
  for (let i = 0; i < 120; i += 1) {
    seed('stock_levels', `sl-${i}`, {
      productId: `prod-${i % 40}`,
      warehouseId: i % 2 === 0 ? 'wh-1' : 'wh-2',
      productName: `Product ${String(i % 40).padStart(3, '0')}`,
      quantity: i % 7 === 0 ? -2 : 10 + (i % 5),
      reservedQuantity: 0,
      quarantinedQuantity: 0,
      blockedQuantity: 0,
      availableQuantity: i % 7 === 0 ? -2 : 10 + (i % 5),
      minimumStockLevel: 12,
      lastCountedAt: ts(NOW - (i % 120) * 86_400_000),
    });
  }
  for (let i = 0; i < 40; i += 1) {
    seed('products', `prod-${i}`, {
      code: `P-${String(i).padStart(3, '0')}`,
      name: `Product ${String(i).padStart(3, '0')}`,
      categoryId: 'cat-1',
      abcClass: i % 3 === 0 ? 'A' : i % 3 === 1 ? 'B' : 'C',
      isActive: true,
      deletedAt: null,
    });
  }
  seed('settings', 'general', { cycleCountDays: { A: 30, B: 60, C: 90 } });
  seed('accounting_settings', 'default', { defaultCashAccountId: 'acc-cash', defaultBankAccountId: 'acc-bank' });

  // Quality
  for (let i = 0; i < 80; i += 1) {
    seed('ncrs', `ncr-${i}`, {
      ncrNumber: `NCR-${i}`,
      status: i % 5 === 0 ? 'closed' : 'open',
      severity: i % 9 === 0 ? 'critical' : 'major',
      reportedDate: ts(NOW - (i % 150) * 86_400_000),
      productName: `Product ${i}`,
    });
  }
  for (let i = 0; i < 40; i += 1) {
    seed('capas', `capa-${i}`, {
      capaNumber: `CAPA-${i}`,
      status: i % 4 === 0 ? 'closed' : 'open',
      targetDate: ts(NOW - (i % 20) * 86_400_000),
    });
  }
  for (let i = 0; i < 60; i += 1) {
    seed('quality_inspections', `insp-${i}`, {
      inspectionNumber: `INS-${i}`,
      status: i % 3 === 0 ? 'completed' : i % 3 === 1 ? 'scheduled' : 'in_progress',
      result: i % 2 === 0 ? 'pass' : 'fail',
      performedDate: ts(NOW - i * 86_400_000),
    });
  }

  // Maintenance
  for (let i = 0; i < 12; i += 1) {
    seed('assets', `asset-${i}`, { assetTag: `AST-${i}`, name: `Asset ${i}`, status: i % 4 === 0 ? 'breakdown' : 'active' });
  }
  for (let i = 0; i < 60; i += 1) {
    const day = i % 28;
    seed('maintenance_work_orders', `wo-${i}`, {
      workOrderNumber: `WO-${i}`,
      title: `WO ${i}`,
      assetId: `asset-${i % 12}`,
      assetTag: `AST-${i % 12}`,
      assetName: `Asset ${i % 12}`,
      status: i % 5 === 0 ? 'completed' : i % 5 === 1 ? 'scheduled' : 'in_progress',
      maintenanceType: i % 3 === 0 ? 'preventive' : 'corrective',
      scheduledDate: ts(MONTH_START.getTime() - day * 86_400_000),
      startedDate: ts(MONTH_START.getTime() - day * 86_400_000),
      completedDate: ts(MONTH_START.getTime() + day * 86_400_000),
      downtimeHours: (i % 4) + 0.5,
      actualCost: (i % 6) * 100,
    });
  }

  // Production / procurement / MRP
  for (let i = 0; i < 20; i += 1) {
    seed('boms', `bom-${i}`, { productId: `prod-${i}`, status: i % 2 === 0 ? 'active' : 'draft', name: `BOM ${i}` });
    seed('production_orders', `po-${i}`, {
      orderNumber: `PROD-${i}`,
      status: i % 4 === 0 ? 'completed' : i % 2 === 0 ? 'processing' : 'pending',
      endDate: ts(NOW - (i % 10) * 86_400_000),
      productName: `Product ${i}`,
      quantity: 10,
    });
    seed('purchase_requisitions', `req-${i}`, { status: i % 2 === 0 ? 'submitted' : 'draft', requestedBy: 'u1' });
    seed('purchase_orders', `purchase-${i}`, { status: i % 2 === 0 ? 'sent' : 'approved', poNumber: `PO-${i}` });
    seed('mrp_planned_orders', `planned-${i}`, {
      status: i % 3 === 0 ? 'approved' : 'pending',
      totalCost: 100 + i,
      requiredByDate: ts(NOW + i * 86_400_000),
      productName: `Product ${i}`,
    });
  }
  seed('mrp_runs', 'run-1', { runNumber: 'MRP-1', status: 'completed', startedAt: ts(NOW - 86_400_000), createdAt: ts(NOW - 86_400_000), lowStockItems: 4 });
}

function seedAccountingData(): void {
  const accounts = [
    { id: 'acc-cash', code: '1110', name: 'Cash', accountType: 'asset', category: 'current_asset', cashFlowCategory: 'operating', allowPosting: true },
    { id: 'acc-ar', code: '1130', name: 'AR', accountType: 'asset', category: 'current_asset', cashFlowCategory: 'operating', allowPosting: true },
    { id: 'acc-inv', code: '1141', name: 'Inventory', accountType: 'asset', category: 'current_asset', cashFlowCategory: 'operating', isInventory: true, allowPosting: true },
    { id: 'acc-ap', code: '2110', name: 'AP', accountType: 'liability', category: 'current_liability', cashFlowCategory: 'operating', allowPosting: true },
    { id: 'acc-cap', code: '3100', name: 'Capital', accountType: 'equity', category: 'equity', cashFlowCategory: 'financing', allowPosting: true },
    { id: 'acc-rev', code: '4100', name: 'Revenue', accountType: 'revenue', category: 'revenue', cashFlowCategory: 'operating', allowPosting: true },
    { id: 'acc-cogs', code: '5100', name: 'COGS', accountType: 'expense', category: 'cogs', cashFlowCategory: 'operating', allowPosting: true },
    { id: 'acc-opex', code: '5200', name: 'Opex', accountType: 'expense', category: 'operating_expense', cashFlowCategory: 'operating', allowPosting: true },
  ];
  for (const account of accounts) {
    seed('accounts', account.id, { ...account, isGroup: false, deletedAt: null });
  }
  seed('accounting_settings', 'default', {
    baseCurrency: 'EGP',
    defaultCashAccountId: 'acc-cash',
    defaultBankAccountId: 'acc-cash',
    defaultArAccountId: 'acc-ar',
    defaultApAccountId: 'acc-ap',
    defaultSalesRevenueAccountId: 'acc-rev',
    defaultCogsAccountId: 'acc-cogs',
    defaultInventoryAccountId: 'acc-inv',
  });
  seed('fiscal_periods', 'fp-2026', {
    name: 'FY 2026', status: 'open',
    startDate: ts(new Date('2026-01-01').getTime()),
    endDate: ts(new Date('2026-12-31').getTime()),
    deletedAt: null,
  });

  // 120 posted entries + noise that must not be read as posted.
  for (let i = 0; i < 120; i += 1) {
    const day = i % 28;
    const month = i % 12;
    const date = new Date(2026, month, day + 1, 10);
    const revenue = 1000 + i;
    const cogs = 400 + i;
    seed('journal_entries', `je-${i}`, {
      entryNumber: `JE-${String(i).padStart(4, '0')}`,
      entryDate: ts(date.getTime()),
      status: 'posted',
      sourceModule: 'test',
      sourceDocumentType: 'test',
      sourceDocumentId: `src-${i}`,
      description: `Entry ${i}`,
      currency: 'EGP',
      lines: [
        { id: 'l1', accountId: 'acc-ar', accountCode: '1130', accountName: 'AR', debit: revenue, credit: 0, description: 'sale' },
        { id: 'l2', accountId: 'acc-rev', accountCode: '4100', accountName: 'Revenue', debit: 0, credit: revenue, description: 'sale' },
        { id: 'l3', accountId: 'acc-cogs', accountCode: '5100', accountName: 'COGS', debit: cogs, credit: 0, description: 'cost' },
        { id: 'l4', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 0, credit: cogs, description: 'cost' },
      ],
      totalDebit: revenue + cogs,
      totalCredit: revenue + cogs,
      createdAt: ts(date.getTime()),
      updatedAt: ts(date.getTime()),
    });
  }
  for (let i = 0; i < 10; i += 1) {
    seed('journal_entries', `je-draft-${i}`, {
      entryNumber: `JE-D${i}`,
      entryDate: ts(new Date(2026, 5, i + 1).getTime()),
      status: 'draft',
      lines: [{ id: 'l1', accountId: 'acc-rev', debit: 0, credit: 999 }],
      totalDebit: 0,
      totalCredit: 999,
    });
    seed('journal_entries', `je-rev-${i}`, {
      entryNumber: `JE-R${i}`,
      entryDate: ts(new Date(2026, 5, i + 1).getTime()),
      status: 'reversed',
      lines: [{ id: 'l1', accountId: 'acc-rev', debit: 0, credit: 999 }],
      totalDebit: 0,
      totalCredit: 999,
    });
  }

  // Invoices for aging-style statements (open balances only).
  for (let i = 0; i < 30; i += 1) {
    const due = new Date(2026, i % 12, 10);
    seed('customer_invoices', `ci-${i}`, {
      invoiceNumber: `CI-${i}`, customerId: `cust-${i % 5}`, customerName: `Customer ${i % 5}`,
      status: i % 3 === 0 ? 'paid' : 'posted', invoiceDate: ts(due.getTime() - 5 * 86_400_000),
      dueDate: ts(due.getTime()), total: 500 + i, paidAmount: 0, balance: 500 + i, currency: 'EGP',
    });
    seed('supplier_invoices', `si-${i}`, {
      invoiceNumber: `SI-${i}`, supplierId: `sup-${i % 4}`, supplierName: `Supplier ${i % 4}`,
      status: i % 3 === 0 ? 'paid' : 'posted', invoiceDate: ts(due.getTime() - 5 * 86_400_000),
      dueDate: ts(due.getTime()), total: 300 + i, paidAmount: 0, balance: 300 + i, currency: 'EGP',
    });
  }
  seed('fx_rates', 'fx-1', { baseCurrency: 'EGP', targetCurrency: 'USD', rate: 50, effectiveDate: ts(new Date('2026-01-01').getTime()) });
}

function resetStore(): void {
  mockStore.data = {};
  mockStore.docCounter = 0;
}

// ─────────────────────────────────────────────────────────────
// Scenarios
// ─────────────────────────────────────────────────────────────
const SCENARIOS = baseline.scenarios as Record<string, { budget: { requests: number; documents: number } }>;

function budgetFor(scenario: string) {
  const entry = SCENARIOS[scenario];
  if (!entry) throw new Error(`No read-budget entry for scenario "${scenario}"`);
  return entry.budget;
}

describe('read budget scenarios', () => {
  beforeEach(() => {
    meter.reset();
    resetStore();
  });

  it('dashboard-load stays within budget', async () => {
    seedDashboardData();
    const { analyticsService } = await import('../services/AnalyticsService');

    meter.start('dashboard-load');
    const kpis = await analyticsService.getFactoryKpis();
    const metrics = meter.finish();

    // The scenario must actually exercise every domain, or a broken seed would
    // make the budget pass by measuring less.
    expect(kpis.inventory).not.toBeNull();
    expect(kpis.quality).not.toBeNull();
    expect(kpis.maintenance).not.toBeNull();
    expect(kpis.production).not.toBeNull();
    expect(kpis.procurement).not.toBeNull();
    expect(kpis.mrp).not.toBeNull();

    console.info('[read-budget] dashboard-load', JSON.stringify(readBudgetOf([metrics])['dashboard-load']));
    const budget = budgetFor('dashboard-load');
    expect(metrics.requests).toBeLessThanOrEqual(budget.requests);
    expect(metrics.documents).toBeLessThanOrEqual(budget.documents);
  });

  it('accounting-statements stays within budget', async () => {
    seedAccountingData();
    const { accountingReportService } = await import('../services/AccountingReportService');

    const from = new Date('2026-01-01');
    const to = new Date('2026-12-31');

    meter.start('accounting-statements');
    // Six statement tabs, exactly as a user opens them one after another.
    await accountingReportService.getGeneralLedger(from, to);
    await accountingReportService.getTrialBalance(from, to);
    await accountingReportService.getIncomeStatement(from, to);
    await accountingReportService.getBalanceSheet(to);
    await accountingReportService.getCashFlow(from, to);
    await accountingReportService.getVatSummary(from, to);
    const metrics = meter.finish();

    console.info('[read-budget] accounting-statements', JSON.stringify(readBudgetOf([metrics])['accounting-statements']), JSON.stringify(metrics.byCollection));
    const budget = budgetFor('accounting-statements');
    expect(metrics.requests).toBeLessThanOrEqual(budget.requests);
    expect(metrics.documents).toBeLessThanOrEqual(budget.documents);
  });

  it('list-navigation stays within budget', async () => {
    for (let i = 0; i < 60; i += 1) {
      seed('products', `prod-${i}`, {
        code: `P-${String(i).padStart(3, '0')}`,
        name: `Product ${String(i).padStart(3, '0')}`,
        categoryId: 'cat-1',
        isActive: true,
        deletedAt: null,
      });
    }
    const { productsService } = await import('../services/ProductsService');

    meter.start('list-navigation');
    const first = await productsService.listActive({ pageSize: 20 });
    const second = await productsService.listActive({ pageSize: 20, cursor: first.lastCursor });
    await productsService.listActive({ pageSize: 20, search: 'Product 01' });
    const metrics = meter.finish();

    expect(first.data).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    expect(second.data.length).toBeGreaterThan(0);

    console.info('[read-budget] list-navigation', JSON.stringify(readBudgetOf([metrics])['list-navigation']));
    const budget = budgetFor('list-navigation');
    expect(metrics.requests).toBeLessThanOrEqual(budget.requests);
    expect(metrics.documents).toBeLessThanOrEqual(budget.documents);
  });
});
