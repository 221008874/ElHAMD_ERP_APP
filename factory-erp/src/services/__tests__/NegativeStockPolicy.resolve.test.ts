/**
 * P0-02 — the negative-stock policy RESOLUTION contract.
 *
 * Scope: `InventoryTransactionService.resolveNegativeStockAllowed`. This is the
 * single resolver every warehouse-scoped stock consumer consults
 * (`InventoryService`, `ProcurementService`, `ProductionService`), so its
 * three-way outcome is the whole policy.
 *
 * The defect fixed here (F3, fail-open): the warehouse read was
 * `.catch(() => null)`, which made a READ FAILURE indistinguishable from "no
 * override". A permission error, an offline blip or a malformed document
 * therefore silently downgraded to the GLOBAL policy — the one direction that
 * lets stock go negative precisely when the system cannot tell you the answer.
 *
 * The contract, all three cases distinct:
 *
 *   1. warehouse read OK, override explicitly true/false -> USE IT
 *   2. warehouse read OK, override ABSENT                -> inherit Global
 *   3. warehouse read FAILED                            -> DENY
 *
 * This suite mocks `BaseService` directly rather than going through Firestore,
 * because case 3 is a thrown READ and a document-level mock cannot produce one
 * without also faking a lot else. The RULES side — whether Firestore actually
 * admits the resulting write — is proved separately in
 * `NegativeStockPolicy.rules.test.ts` against the emulator, because a mock
 * Firestore evaluates no rules and is exactly what let this defect hide.
 */
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const warehouses = vi.hoisted(() => ({
  /** id -> warehouse doc, or the sentinel THROW to simulate a read failure. */
  docs: {} as Record<string, unknown>,
  readError: null as Error | null,
  getByIdCalls: [] as string[],
}));

const settings = vi.hoisted(() => ({ general: null as Record<string, unknown> | null }));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ id: name, col: name, collectionName: name }),
  doc: vi.fn((_a: unknown, b?: string, c?: string) => ({ col: b, id: c })),
  getDoc: vi.fn(async () => ({ exists: () => false, data: () => undefined })),
  getDocs: vi.fn(async () => ({ docs: [], size: 0, forEach: () => {} })),
  query: vi.fn(() => ({})), where: vi.fn(() => ({})), orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})), startAfter: vi.fn(() => ({})),
  serverTimestamp: vi.fn(() => new Date()), Timestamp: { now: () => new Date(), fromDate: (d: Date) => ({ toDate: () => d, valueOf: () => d.getTime() }) },
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

// Only the two config reads matter here; everything else on BaseService is unused.
vi.mock('../BaseService', () => ({
  BaseService: class {
    constructor(public collection: string) {}
    async getById(id: string) {
      if (this.collection !== 'warehouses') return null;
      warehouses.getByIdCalls.push(id);
      if (warehouses.readError) throw warehouses.readError;
      const doc = warehouses.docs[id];
      return doc === undefined ? null : doc;
    }
    async query() { return []; }
  },
}));

vi.mock('../SettingsService', () => ({
  settingsService: {
    getGeneralSettings: vi.fn(async () => settings.general),
  },
}));

const { InventoryTransactionService } = await import('../InventoryTransactionService');
const resolve = (warehouseId?: string | null) =>
  InventoryTransactionService.resolveNegativeStockAllowed(warehouseId);

beforeEach(() => {
  warehouses.docs = {};
  warehouses.readError = null;
  warehouses.getByIdCalls = [];
  settings.general = null;
  vi.clearAllMocks();
});

afterEach(() => {
  // The fail-closed path logs deliberately; keep the suite output clean and, more
  // importantly, fail loudly if that logging ever disappears (a silent deny is
  // indistinguishable from a policy decision).
  vi.restoreAllMocks();
});

describe('P0-02 — case 1: an explicit warehouse override always wins', () => {
  it('warehouse ALLOW overrides a Global FORBID', async () => {
    settings.general = { allowNegativeStock: false };
    warehouses.docs['wh-loose'] = { id: 'wh-loose', allowNegativeStock: true };
    await expect(resolve('wh-loose')).resolves.toBe(true);
  });

  it('warehouse FORBID overrides a Global ALLOW', async () => {
    settings.general = { allowNegativeStock: true };
    warehouses.docs['wh-strict'] = { id: 'wh-strict', allowNegativeStock: false };
    await expect(resolve('wh-strict')).resolves.toBe(false);
  });
});

describe('P0-02 — case 2: no override inherits the Global policy', () => {
  it('absent allowNegativeStock + Global allow -> allow', async () => {
    settings.general = { allowNegativeStock: true };
    warehouses.docs['wh-inherit'] = { id: 'wh-inherit', code: 'WI', name: 'Inherit' };
    await expect(resolve('wh-inherit')).resolves.toBe(true);
  });

  it('absent allowNegativeStock + Global forbid -> forbid', async () => {
    settings.general = { allowNegativeStock: false };
    warehouses.docs['wh-inherit'] = { id: 'wh-inherit', code: 'WI', name: 'Inherit' };
    await expect(resolve('wh-inherit')).resolves.toBe(false);
  });

  it('a MISSING warehouse document is an absent override, not a read failure', async () => {
    // `getById` resolving to null is a successful read of "nothing there", so it
    // must still inherit Global. This is the distinction from case 3.
    settings.general = { allowNegativeStock: true };
    await expect(resolve('wh-does-not-exist')).resolves.toBe(true);
  });

  it('an absent Global setting defaults to FORBID, not allow', async () => {
    settings.general = null;
    warehouses.docs['wh-inherit'] = { id: 'wh-inherit' };
    await expect(resolve('wh-inherit')).resolves.toBe(false);
  });

  it('no warehouseId at all consults Global directly', async () => {
    settings.general = { allowNegativeStock: true };
    await expect(resolve(undefined)).resolves.toBe(true);
    expect(warehouses.getByIdCalls).toHaveLength(0);
  });
});

describe('P0-02 — case 3 (F3): a warehouse READ FAILURE denies, and never falls back to Global', () => {
  it('denies even when the Global policy would ALLOW', async () => {
    // The dangerous case: a permissive global used to paper over an unreadable
    // warehouse, permitting negative stock the operator never authorised for it.
    settings.general = { allowNegativeStock: true };
    warehouses.readError = new Error('PERMISSION_DENIED: missing permission');
    await expect(resolve('wh-loose')).resolves.toBe(false);
  });

  it('denies when Global would forbid too (fail-closed, not coincidence)', async () => {
    settings.general = { allowNegativeStock: false };
    warehouses.readError = new Error('UNAVAILABLE: backend');
    await expect(resolve('wh-loose')).resolves.toBe(false);
  });

  it('denies when the Global setting is absent entirely', async () => {
    settings.general = null;
    warehouses.readError = new Error('UNAVAILABLE');
    await expect(resolve('wh-loose')).resolves.toBe(false);
  });

  it('REPORTS the failure instead of swallowing it', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    settings.general = { allowNegativeStock: true };
    warehouses.readError = new Error('PERMISSION_DENIED: missing permission');

    await expect(resolve('wh-loose')).resolves.toBe(false);

    // A silent deny would be indistinguishable from a deliberate policy
    // decision, which is how this defect survived: the fallback was invisible.
    expect(spy).toHaveBeenCalled();
    const message = String(spy.mock.calls[0]![0]);
    expect(message).toMatch(/fail-closed/i);
    expect(message).toContain('wh-loose');
  });

  it('does NOT consult the Global settings at all after a read failure', async () => {
    // The precise shape of the old bug: the fallback. If the resolver reached the
    // settings read here, it is inheriting Global after an error.
    const { settingsService } = await import('../SettingsService');
    settings.general = { allowNegativeStock: true };
    warehouses.readError = new Error('boom');
    await resolve('wh-loose');
    expect(settingsService.getGeneralSettings).not.toHaveBeenCalled();
  });
});

/**
 * Maintenance's policy is GLOBAL-ONLY, by design — and this is the guard that
 * keeps it that way until someone changes the data model on purpose.
 *
 * Every other stock consumer resolves through `resolveNegativeStockAllowed`,
 * which honours a per-warehouse override. Maintenance deliberately does not,
 * because spare-part stock is a single aggregate with no warehouse recorded on
 * it. There is nothing for a warehouse policy to select between.
 *
 * NOTE the precise state of the model, because it is NOT "SparePart has no
 * warehouseId": `warehouseId?: string` IS declared on `SparePart` and on its
 * Create/Update types, and `AssetService.createSparePart` spreads `...data`, so
 * it WOULD persist one. What is true is that no writer produces it — the
 * spare-part form has no warehouse control. So in practice every spare part is
 * warehouse-less, which is what makes the global-only policy correct today.
 * This is the declared-but-unproduced pattern, and it is why the guard below
 * asserts on the WRITER rather than on the type.
 *
 * The asymmetry therefore looks like an inconsistency, which is exactly why a
 * guard is warranted: the obvious "fix" is to make maintenance call the shared
 * resolver, which would look consistent and be meaningless.
 */
describe('P0-02 — Maintenance stays global-only until spare parts carry a warehouse', () => {
  const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8');
  const MAINTENANCE = 'src/services/MaintenanceService.ts';

  it('does NOT CALL the shared warehouse-aware resolver', () => {
    // Matched with the call paren, not the bare name: the source deliberately
    // NAMES the resolver in a comment explaining why it must not be used here,
    // and a name-only match would trip on that explanation.
    expect(read(MAINTENANCE)).not.toMatch(/resolveNegativeStockAllowed\s*\(/);
  });

  it('reads the policy from the GLOBAL settings document, fail-closed on `=== true`', () => {
    const source = read(MAINTENANCE);
    expect(source).toContain("ctx.docRef(COLLECTIONS.SETTINGS, 'general')");
    // `=== true` means only an explicit true permits going negative, so a
    // missing or unreadable settings document denies.
    expect(source).toContain('settings?.allowNegativeStock === true');
  });

  it('no spare-part WRITER populates a warehouse — the reason the policy is global', () => {
    // This is the load-bearing invariant, and it is asserted on the producer
    // rather than the type, because `SparePart.warehouseId` exists in the type
    // and would be persisted if anyone sent it.
    const form = read('src/modules/assets/pages/SparePartsPage.tsx');
    const createCall = form.slice(form.indexOf('createMutation.mutateAsync'));
    const payload = createCall.slice(0, createCall.indexOf('}));'));
    expect(payload).not.toMatch(/warehouseId/);

    // And no other spare-part writer supplies one either.
    const assetService = read('src/services/AssetService.ts');
    const createSpare = assetService.slice(assetService.indexOf('async createSparePart'));
    expect(createSpare.slice(0, 800)).not.toMatch(/warehouseId\s*:/);
  });

  it('the spare-part CREATE type WOULD accept a warehouse, so this is a producer gap not a model gap', () => {
    // Documents the distinction explicitly, so a future reader does not "fix" the
    // guard by deleting the field from the type — that would hide the real gap.
    const type = read('src/types/firebase/spare_parts.ts');
    expect(type).toMatch(/warehouseId\?:\s*string/);
  });
});
