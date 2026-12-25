/**
 * DepreciationService.calculateLines -- acquisition window.
 *
 * The line generator queried every `status == 'active'` asset and depreciated
 * it, with no regard for WHEN the asset was acquired. A run for 2026-06 would
 * therefore charge a month of depreciation for an asset bought in 2026-07 (or
 * later), overstating the period's expense and crediting accumulated
 * depreciation before the asset existed.
 *
 * These tests pin the window: an asset whose depreciation start is on/after the
 * period end is excluded; an asset acquired inside or before the period is
 * kept; an asset with no date at all is kept (legacy data must not vanish); and
 * an unparseable period skips the filter rather than guessing a window.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = vi.hoisted(() => ({ assets: [] as Array<Record<string, unknown>> }));

vi.mock('firebase/firestore', () => ({
  where: (field: string, _op: string, value: unknown) => ({ field, op: '==', value }),
  doc: (c: { path: string }) => ({ path: c.path }),
  Timestamp: {
    now: () => ({ toDate: () => new Date('2026-06-30'), valueOf: () => Date.parse('2026-06-30') }),
    fromDate: (d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() }),
  },
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn(async () => ({ userId: 'u1' })) },
}));
vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: vi.fn(),
  runBusinessBatch: vi.fn(),
}));
vi.mock('../JournalService', () => ({ journalService: {} }));
vi.mock('../FiscalPeriodService', () => ({ fiscalPeriodService: {} }));
vi.mock('../DocumentNumberService', () => ({ documentNumberService: { next: vi.fn() } }));
vi.mock('../AccountBalanceService', () => ({ accountBalanceService: {} }));
vi.mock('../AccountingEventHandler', () => ({ accountingEventHandler: {} }));
vi.mock('../AccountingService', () => ({ accountingService: {}, accountingSettingsService: {} }));
vi.mock('../BaseService', () => ({
  BaseService: class {
    constructor(public collectionName: string) {}
    async query(): Promise<Array<Record<string, unknown>>> {
      return store.assets;
    }
  },
}));
vi.mock('../BaseEntityService', () => ({
  BaseEntityService: class {
    constructor(public collectionName: string) {}
  },
}));
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

function asset(overrides: Record<string, unknown>) {
  return {
    id: 'ast-1',
    assetTag: 'A-1',
    name: 'Machine',
    status: 'active',
    purchaseCost: 1200,
    salvageValue: 0,
    usefulLifeYears: 10,
    accumulatedDepreciation: 0,
    // A Firestore Timestamp at runtime; `toDate()` is what the guards accept.
    purchaseDate: { toDate: () => new Date('2026-01-10T00:00:00Z') },
    ...overrides,
  };
}

describe('DepreciationService.calculateLines -- acquisition window', () => {
  beforeEach(() => {
    store.assets = [];
  });

  it('excludes an asset acquired AFTER the period', async () => {
    store.assets = [asset({ id: 'later', purchaseDate: { toDate: () => new Date('2026-07-01T00:00:00Z') } })];
    const { depreciationService } = await import('../DepreciationService');

    const lines = await depreciationService.calculateLines({ period: '2026-06' });

    expect(lines).toEqual([]);
  });

  it('keeps an asset acquired inside or before the period', async () => {
    store.assets = [
      asset({ id: 'inside', purchaseDate: { toDate: () => new Date('2026-06-15T00:00:00Z') } }),
      asset({ id: 'before', purchaseDate: { toDate: () => new Date('2025-01-01T00:00:00Z') } }),
    ];
    const { depreciationService } = await import('../DepreciationService');

    const lines = await depreciationService.calculateLines({ period: '2026-06' });

    expect(lines.map((l) => l.assetId).sort()).toEqual(['before', 'inside']);
  });

  it('prefers depreciationStartDate over purchaseDate', async () => {
    store.assets = [asset({
      purchaseDate: { toDate: () => new Date('2026-01-01T00:00:00Z') },
      depreciationStartDate: { toDate: () => new Date('2026-08-01T00:00:00Z') },
    })];
    const { depreciationService } = await import('../DepreciationService');

    expect(await depreciationService.calculateLines({ period: '2026-06' })).toEqual([]);
  });

  it('keeps an asset carrying no date at all (legacy data)', async () => {
    store.assets = [asset({ purchaseDate: undefined })];
    const { depreciationService } = await import('../DepreciationService');

    const lines = await depreciationService.calculateLines({ period: '2026-06' });

    expect(lines).toHaveLength(1);
  });

  it('skips the window entirely when the period is not YYYY-MM', async () => {
    store.assets = [asset({ purchaseDate: { toDate: () => new Date('2030-01-01T00:00:00Z') } })];
    const { depreciationService } = await import('../DepreciationService');

    const lines = await depreciationService.calculateLines({ period: 'all' });

    expect(lines).toHaveLength(1);
  });
});
