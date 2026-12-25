/**
 * WarehouseLayoutService -- zones and bins.
 *
 * The layout tree (warehouse -> zone -> bin) is referenced by put-away, picking
 * and bin balances, so the things worth pinning are the DEFAULTS a created
 * document gets, the client-side search (Firestore cannot OR name with code),
 * the composed display path, and the occupancy arithmetic that refuses to go
 * negative.
 *
 * `BaseService` is replaced with a small in-memory implementation so each test
 * states its data directly instead of mocking a chain of Firestore calls.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const store = vi.hoisted(() => ({
  docs: {} as Record<string, Array<Record<string, unknown>>>,
  queries: {} as Record<string, Array<Record<string, unknown>>>,
  paginated: {} as Record<string, { data: Array<Record<string, unknown>>; hasMore: boolean }>,
  audits: [] as Array<Record<string, unknown>>,
  counter: 0,
}));

const mockAuthCtx = vi.hoisted(() => ({ userId: 'user-1', userEmail: 'u@example.com' }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: { requirePermission: vi.fn().mockResolvedValue(mockAuthCtx) },
}));

/**
 * The occupancy write is a read-modify-write, so it runs in a transaction.
 * This mock applies the staged writes on commit, like the real one.
 */
vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: async ({ operation }: { operation: (ctx: Record<string, unknown>) => Promise<unknown> }) => {
    const staged: Array<() => void> = [];
    const ctx = {
      userId: 'user-1',
      docRef: (col: string, id: string) => ({ col, id }),
      get: async (ref: { col: string; id: string }) => {
        const row = (store.docs[ref.col] ?? []).find((r) => r.id === ref.id);
        return { id: ref.id, exists: () => !!row, data: () => (row ? { ...row } : undefined) };
      },
      update: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        staged.push(() => {
          const row = (store.docs[ref.col] ?? []).find((r) => r.id === ref.id);
          if (row) Object.assign(row, data);
        });
      },
      set: (ref: { col: string; id: string }, data: Record<string, unknown>) => {
        staged.push(() => { (store.docs[ref.col] ??= []).push({ ...data, id: ref.id }); });
      },
      collectionRef: (col: string) => ({ id: col }),
      addAuditEntry: () => {},
    };
    const result = await operation(ctx);
    staged.forEach((op) => op());
    return result;
  },
}));

vi.mock('firebase/firestore', () => ({
  where: (field: string, _op: string, value: unknown) => ({ field, op: '==', value }),
  // Deterministic-enough id generator for `doc(collectionRef)`.
  doc: (first: { collectionName?: string; id: string }, second?: string, third?: string) => {
    store.counter += 1;
    if (second === undefined) return { col: first.collectionName ?? first.id, id: `gen-${store.counter}` };
    return { col: second, id: third ?? `gen-${store.counter}` };
  },
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    constructor(public collectionName: string) {}

    private rows(): Array<Record<string, unknown>> {
      store.docs[this.collectionName] ??= [];
      return store.docs[this.collectionName]!;
    }

    async getById(id: string): Promise<Record<string, unknown> | null> {
      return this.rows().find((row) => row.id === id) ?? null;
    }

    async create(data: Record<string, unknown>): Promise<Record<string, unknown>> {
      store.counter += 1;
      const created = { ...data, id: `${this.collectionName}-${store.counter}` };
      this.rows().push(created);
      return created;
    }

    async update(id: string, data: Record<string, unknown>): Promise<void> {
      const row = this.rows().find((r) => r.id === id);
      if (row) Object.assign(row, data);
    }

    async query(): Promise<Array<Record<string, unknown>>> {
      return store.queries[this.collectionName] ?? [];
    }

    async queryPaginated(): Promise<{ data: Array<Record<string, unknown>>; hasMore: boolean }> {
      return store.paginated[this.collectionName] ?? { data: [], hasMore: false };
    }

    async updateWithAudit(
      id: string,
      data: Record<string, unknown>,
      userId: string,
      userEmail: string,
    ): Promise<void> {
      store.audits.push({ collection: this.collectionName, id, data, userId, userEmail });
      await this.update(id, data);
    }
  },
}));

const { WarehouseZoneService, WarehouseBinService } = await import('../WarehouseLayoutService');

let zones: InstanceType<typeof WarehouseZoneService>;
let bins: InstanceType<typeof WarehouseBinService>;

beforeEach(() => {
  store.docs = {};
  store.queries = {};
  store.paginated = {};
  store.audits = [];
  store.counter = 0;
  // The layout hangs off a real warehouse: createZone refuses one that is
  // missing or inactive, and createBin refuses a zone from another warehouse.
  store.docs.warehouses = [{ id: 'wh-1', name: 'Main', isActive: true }];
  store.docs.warehouse_zones = [{ id: 'z1', warehouseId: 'wh-1', code: 'STR' }];
  zones = new WarehouseZoneService();
  bins = new WarehouseBinService();
});

describe('WarehouseZoneService', () => {
  it('creates a zone with zero occupancy and active by default', async () => {
    const zone = await zones.createZone({ warehouseId: 'wh-1', name: 'Receiving', code: 'RCV', type: 'receiving' } as never);
    expect(zone).toMatchObject({ warehouseId: 'wh-1', code: 'RCV', currentOccupancy: 0, isActive: true });
  });

  it('honours an explicit isActive: false', async () => {
    const zone = await zones.createZone({ warehouseId: 'wh-1', name: 'Old', code: 'OLD', type: 'storage', isActive: false } as never);
    expect(zone.isActive).toBe(false);
  });

  it('filters by name OR code, case-insensitively, when searching', async () => {
    store.queries.warehouse_zones = [
      { id: 'z1', name: 'منطقة الاستلام', code: 'RCV' },
      { id: 'z2', name: 'التخزين', code: 'STR' },
      { id: 'z3', name: 'Shipping', code: 'SHP' },
    ];
    const byName = await zones.listZones({ search: 'تخزين' } as never);
    const byCode = await zones.listZones({ search: 'rcv' } as never);
    expect(byName.data.map((z) => z.id)).toEqual(['z2']);
    expect(byCode.data.map((z) => z.id)).toEqual(['z1']);
  });

  it('caps a search result at the requested limit', async () => {
    store.queries.warehouse_zones = Array.from({ length: 10 }, (_, i) => ({ id: `z${i}`, name: 'Zone', code: `Z${i}` }));
    const page = await zones.listZones({ search: 'zone', limit: 3 } as never);
    expect(page.data).toHaveLength(3);
    expect(page.hasMore).toBe(false);
  });

  it('uses the paginated query when there is no search term', async () => {
    store.paginated.warehouse_zones = { data: [{ id: 'z1' }], hasMore: true };
    await expect(zones.listZones({} as never)).resolves.toEqual({ data: [{ id: 'z1' }], hasMore: true });
  });

  it('refuses to update a zone that does not exist', async () => {
    await expect(zones.updateZone('ghost', { name: 'x' } as never)).rejects.toThrow('Zone not found');
  });

  it('refuses a zone whose warehouse is missing or inactive', async () => {
    await expect(zones.createZone({ warehouseId: 'wh-x', name: 'X', code: 'X', type: 'storage' } as never))
      .rejects.toThrow(/المستودع غير موجود أو غير نشط/);
    store.docs.warehouses = [{ id: 'wh-1', name: 'Main', isActive: false }];
    await expect(zones.createZone({ warehouseId: 'wh-1', name: 'X', code: 'X', type: 'storage' } as never))
      .rejects.toThrow(/غير نشط/);
  });

  it('refuses a duplicate zone code inside the same warehouse', async () => {
    store.queries.warehouse_zones = [{ id: 'z9', code: 'RCV' }];
    await expect(zones.createZone({ warehouseId: 'wh-1', name: 'Receiving', code: 'RCV', type: 'receiving' } as never))
      .rejects.toThrow(/مستخدم بالفعل/);
  });

  it('deactivates through the audited path', async () => {
    store.docs.warehouse_zones = [{ id: 'z1', code: 'RCV', isActive: true }];
    await zones.deactivateZone('z1', 'user-1', 'u@example.com');
    expect(store.docs.warehouse_zones[0]!.isActive).toBe(false);
    expect(store.audits[0]).toMatchObject({ collection: 'warehouse_zones', id: 'z1', userId: 'user-1' });
  });
});

describe('WarehouseBinService', () => {
  it('creates a bin with zero occupancy and usable by default', async () => {
    const bin = await bins.createBin({ warehouseId: 'wh-1', zoneId: 'z1', name: 'A-01', code: 'A-01' } as never);
    expect(bin).toMatchObject({ currentOccupancy: 0, isActive: true, isPickable: true, isReceivable: true });
  });

  it('honours explicit false flags', async () => {
    const bin = await bins.createBin({ warehouseId: 'wh-1', zoneId: 'z1', name: 'NQ', code: 'NQ', isPickable: false, isReceivable: false } as never);
    expect(bin).toMatchObject({ isPickable: false, isReceivable: false });
  });

  it('refuses a bin filed under another warehouse\'s zone', async () => {
    store.docs.warehouse_zones = [{ id: 'z2', warehouseId: 'wh-2', code: 'OTHER' }];
    await expect(bins.createBin({ warehouseId: 'wh-1', zoneId: 'z2', name: 'B', code: 'B-1' } as never))
      .rejects.toThrow(/تنتمي إلى مستودع آخر/);
  });

  it('refuses a duplicate bin code inside the same zone', async () => {
    store.queries.warehouse_bins = [{ id: 'b9', code: 'A-01' }];
    await expect(bins.createBin({ warehouseId: 'wh-1', zoneId: 'z1', name: 'A', code: 'A-01' } as never))
      .rejects.toThrow(/مستخدم بالفعل/);
  });

  it('adds and subtracts occupancy', async () => {
    store.docs.warehouse_bins = [{ id: 'b1', currentOccupancy: 5 }];
    await bins.updateBinOccupancy('b1', 3);
    expect(store.docs.warehouse_bins[0]!.currentOccupancy).toBe(8);
    await bins.updateBinOccupancy('b1', -8);
    expect(store.docs.warehouse_bins[0]!.currentOccupancy).toBe(0);
  });

  it('refuses a negative result', async () => {
    store.docs.warehouse_bins = [{ id: 'b1', currentOccupancy: 1 }];
    await expect(bins.updateBinOccupancy('b1', -2)).rejects.toThrow('Occupancy cannot be negative');
  });

  it('composes the full location path', async () => {
    store.docs.warehouse_bins = [{ id: 'b1', warehouseId: 'wh-1', zoneId: 'z1', code: 'A-01' }];
    store.docs.warehouse_zones = [{ id: 'z1', code: 'STR' }];
    store.docs.warehouses = [{ id: 'wh-1', name: 'Main' }];

    await expect(bins.getBinLocation('b1')).resolves.toEqual({
      warehouseId: 'wh-1',
      zoneId: 'z1',
      binId: 'b1',
      zoneCode: 'STR',
      binCode: 'A-01',
      fullPath: 'Main / STR / A-01',
    });
  });

  it('falls back to "Unknown" when the warehouse document is gone', async () => {
    store.docs.warehouses = [];
    store.docs.warehouse_bins = [{ id: 'b1', warehouseId: 'wh-1', zoneId: 'z1', code: 'A-01' }];
    store.docs.warehouse_zones = [{ id: 'z1', code: 'STR' }];
    expect((await bins.getBinLocation('b1'))!.fullPath).toBe('Unknown / STR / A-01');
  });

  it('returns null when the bin or its zone is missing', async () => {
    expect(await bins.getBinLocation('ghost')).toBeNull();
    store.docs.warehouse_bins = [{ id: 'b1', warehouseId: 'wh-1', zoneId: 'gone', code: 'A-01' }];
    expect(await bins.getBinLocation('b1')).toBeNull();
  });

  it('deactivates through the audited path', async () => {
    store.docs.warehouse_bins = [{ id: 'b1', code: 'A-01', isActive: true }];
    await bins.deactivateBin('b1', 'user-1', 'u@example.com');
    expect(store.docs.warehouse_bins[0]!.isActive).toBe(false);
    expect(store.audits[0]).toMatchObject({ collection: 'warehouse_bins', id: 'b1' });
  });

  it('sets up a whole layout atomically: one zone per definition, its bins under it', async () => {
    const result = await bins.setupWarehouseLayout('wh-1', {
      zones: [
        { name: 'Receiving', code: 'RCV', type: 'receiving', bins: [{ name: 'R1', code: 'R-01' }, { name: 'R2', code: 'R-02' }] },
        { name: 'Storage', code: 'STR', type: 'storage', bins: [{ name: 'S1', code: 'S-01', aisle: 'A', rack: '1', shelf: '2' }] },
      ],
    } as never);

    expect(result.zones.map((z) => z.code)).toEqual(['RCV', 'STR']);
    expect(result.bins).toHaveLength(3);
    expect(result.bins[0]).toMatchObject({ zoneId: result.zones[0]!.id, code: 'R-01' });
    expect(result.bins[2]).toMatchObject({ zoneId: result.zones[1]!.id, code: 'S-01', aisle: 'A', shelf: '2' });
    // Every document landed in the store through the one transaction
    // (plus the zone seeded by beforeEach).
    expect(store.docs.warehouse_zones).toHaveLength(3);
    expect(store.docs.warehouse_bins).toHaveLength(3);
  });

  it('writes NOTHING when one zone of the layout is invalid', async () => {
    // Duplicate code inside the payload: refused before the transaction opens.
    await expect(bins.setupWarehouseLayout('wh-1', {
      zones: [
        { name: 'A', code: 'DUP', type: 'storage', bins: [] },
        { name: 'B', code: 'DUP', type: 'storage', bins: [] },
      ],
    } as never)).rejects.toThrow(/مكرر/);
    expect(store.docs.warehouse_zones).toHaveLength(1); // only the seeded z1

    // And a code already stored in the warehouse is refused too.
    store.queries.warehouse_zones = [{ id: 'z1', code: 'EXISTING' }];
    await expect(bins.setupWarehouseLayout('wh-1', {
      zones: [{ name: 'A', code: 'EXISTING', type: 'storage', bins: [{ name: 'X', code: 'X-1' }] }],
    } as never)).rejects.toThrow(/مستخدم بالفعل/);
    expect(store.docs.warehouse_zones).toHaveLength(1);
    expect(store.docs.warehouse_bins).toBeUndefined();
  });
});
