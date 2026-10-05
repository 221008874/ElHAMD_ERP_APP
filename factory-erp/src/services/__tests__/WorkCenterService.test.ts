/**
 * H5 / H9 — WorkCenterService input guards and currency defaulting.
 *
 * A work center feeds labor (costPerHour) and overhead (overheadRate)
 * allocation. Before these guards a missing/negative/non-numeric value was
 * written as-is and later turned into NaN on the production order's cost
 * totals. Now: every numeric field is written as a finite, non-negative number,
 * missing values get an explicit default, and the cost currency comes from the
 * accounting settings instead of a hardcoded USD.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = new Date('2026-06-21T00:00:00Z');

const mockAuthCtx = vi.hoisted(() => ({
  userId: 'user-1',
  userEmail: 'user@test.com',
  roleId: 'admin',
  permissions: ['production:write'] as any,
}));

const getSettingsMock = vi.hoisted(() => vi.fn(async () => ({ id: 'default', currency: 'SAR' }) as unknown));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];
  function genId() { mockStore.docCounter++; return `mock-${mockStore.docCounter}`; }
  function matches(v: Record<string, unknown>, cs: { field: string; op: string; value: unknown }[]) {
    for (const c of cs) {
      if (c.op === '==') { if (v[c.field] !== c.value) return false; }
      else if (c.op === '>=') { const dv = v[c.field]; if (typeof dv === 'string' && typeof c.value === 'string' && dv < c.value) return false; }
      else if (c.op === '<=') { const dv = v[c.field]; if (typeof dv === 'string' && typeof c.value === 'string' && dv > c.value) return false; }
    }
    return true;
  }
  return {
    collection: (_db: unknown, name: string) => { if (!mockStore.data[name]) mockStore.data[name] = {}; return { id: name, col: name, collectionName: name }; },
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (second === undefined) { const ref = first as { collectionName?: string; id: string }; return { col: ref.collectionName ?? ref.id, id: genId() }; }
      if (third === undefined) return { col: second, id: genId() };
      return { col: second, id: third };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => {
      const d = mockStore.data[ref.col]?.[ref.id];
      if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
      return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
    }),
    getDocs: vi.fn(async (q: unknown) => {
      activeConstraints = [];
      const qObj = q as Record<string, unknown>;
      const colName = (qObj.col as string) || (qObj.collectionName as string);
      if (qObj.constraints && Array.isArray(qObj.constraints)) {
        activeConstraints = qObj.constraints as { field: string; op: string; value: unknown }[];
      }
      const colData = mockStore.data[colName];
      if (!colData) return { docs: [], size: 0 };
      let entries = Object.entries(colData);
      if (activeConstraints.length) entries = entries.filter(([, d]) => matches(d as Record<string, unknown>, activeConstraints));
      return {
        docs: entries.map(([id, d]) => ({ id, data: () => { const { id: _i, ...rest } = d; return rest; } })),
        size: entries.length,
      };
    }),
    addDoc: vi.fn(async (colRef: { id: string }, data: Record<string, unknown>) => {
      const id = genId();
      if (!mockStore.data[colRef.id]) mockStore.data[colRef.id] = {};
      mockStore.data[colRef.id]![id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
      return { id, col: colRef.id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp };
      }
    }),
    deleteDoc: vi.fn(async () => {}),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {};
      mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    }),
    query: vi.fn((colRef: { id: string }, ...cs: unknown[]) => {
      const parsed: { field: string; op: string; value: unknown }[] = [];
      for (const c of cs) if (c && typeof c === 'object' && 'field' in (c as object) && 'op' in (c as object)) parsed.push(c as { field: string; op: string; value: unknown });
      return { col: colRef.id, collectionName: colRef.id, constraints: parsed };
    }),
    where: vi.fn((f: string, o: string, v: unknown) => ({ field: f, op: o, value: v })),
    orderBy: vi.fn(() => ({})), limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
    serverTimestamp: vi.fn(() => mockTimestamp),
    Timestamp: { now: vi.fn(() => mockTimestamp), fromDate: vi.fn((d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() })) },
    writeBatch: vi.fn(() => {
      const ops: (() => void)[] = [];
      return {
        set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; }); },
        update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { ops.push(() => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } }); },
        delete: (ref: { col: string; id: string }) => { ops.push(() => { delete mockStore.data[ref.col]?.[ref.id]; }); },
        commit: async () => { ops.forEach((op) => op()); },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, cb: (txn: any) => Promise<unknown>) => cb({
      get: async (ref: { col: string; id: string }) => {
        const d = mockStore.data[ref.col]?.[ref.id];
        if (!d) return { id: ref.id, exists: () => false, data: () => undefined };
        return { id: ref.id, exists: () => true, data: () => ({ ...d }) };
      },
      set: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (!mockStore.data[ref.col]) mockStore.data[ref.col] = {}; mockStore.data[ref.col]![ref.id] = { ...data, createdAt: mockTimestamp, updatedAt: mockTimestamp }; },
      update: (ref: { col: string; id: string }, data: Record<string, unknown>) => { if (mockStore.data[ref.col]?.[ref.id]) { mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data, updatedAt: mockTimestamp }; } },
      delete: (ref: { col: string; id: string }) => { delete mockStore.data[ref.col]?.[ref.id]; },
    })),
  };
});

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: vi.fn().mockResolvedValue(mockAuthCtx),
    resolveAuthContext: vi.fn().mockResolvedValue(mockAuthCtx),
  },
}));

vi.mock('../AccountingService', () => ({
  accountingSettingsService: { getSettings: getSettingsMock },
}));

const { workCenterService } = await import('../WorkCenterService');

function stored(id: string): Record<string, unknown> {
  return mockStore.data[COLLECTIONS.WORK_CENTERS]![id]!;
}

const base = {
  name: 'CNC 01',
  code: 'WC-CNC-01',
  capacity: 100,
  capacityUnit: 'units/hour',
  costPerHour: 50,
};

describe('WorkCenterService guards', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    getSettingsMock.mockResolvedValue({ id: 'default', currency: 'SAR' });
  });

  // ── H9: currency comes from the accounting settings ─────────────────────────
  it('defaults costCurrency to the accounting settings currency, not USD', async () => {
    getSettingsMock.mockResolvedValue({ id: 'default', currency: 'EUR' });
    const wc = await workCenterService.createWorkCenter({ ...base });
    expect(wc.costCurrency).toBe('EUR');
    expect(wc.costCurrency).not.toBe('USD');
  });

  it('leaves costCurrency unknown when the accounting settings are missing', async () => {
    // It used to fall back to the literal 'SAR'. A work centre costing in a
    // currency the company never configured feeds every costing and variance
    // report that reads it, so an absent configuration now stays ABSENT (empty)
    // and renders as unknown rather than being invented.
    getSettingsMock.mockResolvedValue(null);
    const wc = await workCenterService.createWorkCenter({ ...base });
    expect(wc.costCurrency).toBe('');
  });

  it('leaves costCurrency unknown when reading the accounting settings fails', async () => {
    getSettingsMock.mockRejectedValue(new Error('offline'));
    const wc = await workCenterService.createWorkCenter({ ...base });
    expect(wc.costCurrency).toBe('');
  });

  it('keeps an explicitly provided costCurrency', async () => {
    getSettingsMock.mockResolvedValue({ id: 'default', currency: 'SAR' });
    const wc = await workCenterService.createWorkCenter({ ...base, costCurrency: 'KWD' });
    expect(wc.costCurrency).toBe('KWD');
  });

  // ── H5: numeric guards ─────────────────────────────────────────────────────
  it('defaults a missing overheadRate to 0 (never undefined → NaN downstream)', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base });
    expect(wc.overheadRate).toBe(0);
    expect(Number.isFinite(wc.overheadRate)).toBe(true);
  });

  it('defaults a missing efficiency to 100 and a missing setup time to 0', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base });
    expect(wc.efficiency).toBe(100);
    expect(wc.setupTimeMinutes).toBe(0);
  });

  it('rejects a negative overheadRate', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, overheadRate: -5 }))
      .rejects.toThrow(/overheadRate cannot be negative/);
    expect(Object.keys(mockStore.data[COLLECTIONS.WORK_CENTERS] ?? {})).toHaveLength(0);
  });

  it('rejects a negative costPerHour', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, costPerHour: -1 }))
      .rejects.toThrow(/costPerHour cannot be negative/);
  });

  it('rejects a non-numeric (NaN) overheadRate', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, overheadRate: Number('abc') }))
      .rejects.toThrow(/overheadRate must be a finite number/);
  });

  it('rejects a non-numeric capacity', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, capacity: Number('x') }))
      .rejects.toThrow(/capacity must be a finite number/);
  });

  it('rejects Infinity as a rate', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, overheadRate: Number.POSITIVE_INFINITY }))
      .rejects.toThrow(/overheadRate must be a finite number/);
  });

  it('rejects a negative efficiency', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, efficiency: -1 }))
      .rejects.toThrow(/efficiency cannot be negative/);
  });

  it('accepts a zero overheadRate as an explicit "no overhead" declaration', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base, overheadRate: 0 });
    expect(wc.overheadRate).toBe(0);
  });

  it('persists a positive overheadRate untouched', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base, overheadRate: 12.5 });
    expect(stored(wc.id).overheadRate).toBe(12.5);
  });

  // ── update path guards ─────────────────────────────────────────────────────
  it('rejects a negative overheadRate on update without writing', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base, overheadRate: 10 });
    await expect(workCenterService.updateWorkCenter(wc.id, { overheadRate: -1 }))
      .rejects.toThrow(/overheadRate cannot be negative/);
    expect(stored(wc.id).overheadRate).toBe(10);
  });

  it('rejects a NaN costPerHour on update', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base });
    await expect(workCenterService.updateWorkCenter(wc.id, { costPerHour: Number('nope') }))
      .rejects.toThrow(/costPerHour must be a finite number/);
  });

  it('applies a valid overheadRate on update', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base });
    await workCenterService.updateWorkCenter(wc.id, { overheadRate: 7.25 });
    expect(stored(wc.id).overheadRate).toBe(7.25);
  });

  it('leaves untouched fields alone on a partial update', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base, overheadRate: 3 });
    await workCenterService.updateWorkCenter(wc.id, { name: 'Renamed' });
    expect(stored(wc.id).name).toBe('Renamed');
    expect(stored(wc.id).overheadRate).toBe(3);
  });
});

// ── work-center code uniqueness ───────────────────────────────────────────
// `work_centers` is a coded master-data collection, but WorkCenterService
// extends BaseService (auto id) and never ran the coded-entity uniqueness
// check, so three live documents ended up sharing the code `WC-001` and
// `getWorkCenterByCode` became ambiguous.
describe('WorkCenterService code uniqueness', () => {
  beforeEach(() => {
    mockStore.data = {};
    mockStore.docCounter = 0;
    vi.clearAllMocks();
    getSettingsMock.mockResolvedValue({ id: 'default', currency: 'SAR' });
  });

  function seedCode(id: string, code: string) {
    const col = COLLECTIONS.WORK_CENTERS;
    if (!mockStore.data[col]) mockStore.data[col] = {};
    mockStore.data[col][id] = { id, name: `center ${id}`, code, createdAt: mockTimestamp, updatedAt: mockTimestamp };
    return id;
  }

  it('rejects a create whose code is already taken, and writes nothing', async () => {
    seedCode('wc-a', 'WC-001');
    await expect(workCenterService.createWorkCenter({ ...base, code: 'WC-001' }))
      .rejects.toThrow(/code "WC-001" is already in use/);
    expect(Object.keys(mockStore.data[COLLECTIONS.WORK_CENTERS]!)).toEqual(['wc-a']);
  });

  it('rejects a duplicate of a code created earlier in the same session', async () => {
    await workCenterService.createWorkCenter({ ...base, code: 'WC-007' });
    await expect(workCenterService.createWorkCenter({ ...base, code: 'WC-007' }))
      .rejects.toThrow(/code "WC-007" is already in use/);
  });

  it('normalizes case and whitespace before the uniqueness check', async () => {
    await workCenterService.createWorkCenter({ ...base, code: 'WC-010' });
    await expect(workCenterService.createWorkCenter({ ...base, code: '  wc-010  ' }))
      .rejects.toThrow(/code "WC-010" is already in use/);
  });

  it('rejects an empty code', async () => {
    await expect(workCenterService.createWorkCenter({ ...base, code: '   ' }))
      .rejects.toThrow(/Work center is required/);
  });

  it('rejects renaming a work center onto another work center code', async () => {
    const first = await workCenterService.createWorkCenter({ ...base, code: 'WC-020' });
    const second = await workCenterService.createWorkCenter({ ...base, code: 'WC-021' });
    await expect(workCenterService.updateWorkCenter(second.id, { code: 'WC-020' }))
      .rejects.toThrow(/code "WC-020" is already in use/);
    expect(stored(second.id).code).toBe('WC-021');
    expect(stored(first.id).code).toBe('WC-020');
  });

  it('allows re-saving a work center with its own unchanged code', async () => {
    const wc = await workCenterService.createWorkCenter({ ...base, code: 'WC-030' });
    await workCenterService.updateWorkCenter(wc.id, { code: 'wc-030', name: 'Same code' });
    expect(stored(wc.id).code).toBe('WC-030');
    expect(stored(wc.id).name).toBe('Same code');
  });

  it('allows a non-numeric code that no other work center holds', async () => {
    await workCenterService.createWorkCenter({ ...base, code: 'WC-CNC-01' });
    const wc = await workCenterService.createWorkCenter({ ...base, code: 'WC-CNC-02' });
    expect(stored(wc.id).code).toBe('WC-CNC-02');
  });

  it('getWorkCenterByCode resolves an existing code and null for a free one', async () => {
    seedCode('wc-a', 'WC-001');
    expect((await workCenterService.getWorkCenterByCode('WC-001'))!.id).toBe('wc-a');
    expect(await workCenterService.getWorkCenterByCode('WC-999')).toBeNull();
  });

  // Documents created before codes were normalized can hold any casing. The
  // read path tolerates that: a query in any casing finds a stored code, because
  // the raw value and its normalized form are both tried (both are indexed
  // equality reads, so no collection scan is involved).
  it('resolves a code whatever casing the query uses', async () => {
    seedCode('wc-a', 'WC-001');
    expect((await workCenterService.getWorkCenterByCode('WC-001'))!.id).toBe('wc-a');
    expect((await workCenterService.getWorkCenterByCode('wc-001'))!.id).toBe('wc-a');
    expect((await workCenterService.getWorkCenterByCode('  wc-001  '))!.id).toBe('wc-a');
  });

  // A code this service wrote is always normalized, so every code it created is
  // caught by the byte-exact check. Firestore equality has no case-insensitive
  // form, so a document stored with other casing before normalization is out of
  // scope for the guard — it is a migration concern, not a create-time one.
  it('refuses to re-create a code it previously wrote', async () => {
    await workCenterService.createWorkCenter({ ...base, code: 'WC-040' });
    await expect(workCenterService.createWorkCenter({ ...base, code: 'wc-040' }))
      .rejects.toThrow(/code "WC-040" is already in use/);
  });

  // The suggested code must not be derived from one page of a filtered list:
  // a page whose codes are all low produces a suggestion that is already taken.
  it('suggests a code past the global maximum, not past the loaded page', async () => {
    seedCode('wc-a', 'WC-001');
    seedCode('wc-b', 'WC-001');
    seedCode('wc-c', 'WC-002');
    seedCode('wc-d', 'WC-050');
    expect(await workCenterService.suggestNextCode()).toBe('WC-051');
  });

  it('suggests WC-001 when the collection is empty', async () => {
    expect(await workCenterService.suggestNextCode()).toBe('WC-001');
  });

  it('never suggests a code that already exists, even with a lexicographic gap', async () => {
    seedCode('wc-a', 'WC-009');
    seedCode('wc-b', 'WC-010');
    expect(await workCenterService.suggestNextCode()).toBe('WC-011');
  });

  it('the suggested code is accepted by create (suggestion and guard agree)', async () => {
    seedCode('wc-a', 'WC-001');
    seedCode('wc-b', 'WC-002');
    const suggestion = await workCenterService.suggestNextCode();
    const wc = await workCenterService.createWorkCenter({ ...base, code: suggestion });
    expect(stored(wc.id).code).toBe(suggestion);
  });

  it('suggestion is a pure function of stored codes (repeatable)', async () => {
    seedCode('wc-a', 'WC-003');
    const first = await workCenterService.suggestNextCode();
    const second = await workCenterService.suggestNextCode();
    expect(second).toBe(first);
  });
});
