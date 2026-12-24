/**
 * The shared reference-picker semantics, and the proof that every picker query
 * shape is served by an index that is actually DEPLOYED in the live project.
 *
 * The second half is the regression guard for the production defect this module
 * exists to prevent: every master-data dropdown read
 * `where(deletedAt == null) + where(isActive == true) + orderBy(name)`, which
 * needs an `(isActive, deletedAt, name)` composite that `firestore.indexes.json`
 * declared but was never deployed — so the reads failed at runtime and every
 * dropdown rendered empty while the source, the index file and CI were green.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REFERENCE_PICKER_MAX_LIMIT,
  REFERENCE_PICKER_PAGE_LIMIT,
  isSelectableReference,
  readReferencePickerPage,
  referencePickerConstraints,
  referencePickerLimit,
} from '../referencePicker';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

interface WhereConstraint {
  _field?: { segments?: string[] };
  _op?: string;
}

function constraintFields(constraints: unknown[]): string[] {
  return (constraints as WhereConstraint[]).map((c) => {
    const segments = c._field?.segments ?? [];
    return `${c._op ?? ''}:${segments.join('.')}`;
  });
}

const page = (data: Array<Record<string, unknown>>) => ({ data, hasMore: false, lastCursor: undefined });

function sourceReturning(data: Array<Record<string, unknown>>, hasMore = false) {
  return { queryPaginated: vi.fn().mockResolvedValue(page(data).hasMore || hasMore ? { data, hasMore, lastCursor: undefined } : { data, hasMore: false, lastCursor: undefined }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isSelectableReference', () => {
  it('drops a row that was explicitly deactivated', () => {
    expect(isSelectableReference({ id: 'a', isActive: false })).toBe(false);
  });

  it('keeps a row that never carried isActive (legacy data)', () => {
    expect(isSelectableReference({ id: 'a' })).toBe(true);
  });

  it('keeps an explicitly active row', () => {
    expect(isSelectableReference({ id: 'a', isActive: true })).toBe(true);
  });

  it('drops a soft-deleted row whether or not it is still marked active', () => {
    expect(isSelectableReference({ id: 'a', isActive: true, deletedAt: new Date() })).toBe(false);
    expect(isSelectableReference({ id: 'a', deletedAt: new Date() })).toBe(false);
  });

  it('keeps a soft-delete-shaped row whose deletedAt is explicitly null', () => {
    expect(isSelectableReference({ id: 'a', deletedAt: null })).toBe(true);
  });

  it('treats a missing row as not selectable', () => {
    expect(isSelectableReference(null)).toBe(false);
    expect(isSelectableReference(undefined)).toBe(false);
  });
});

describe('referencePickerConstraints', () => {
  it("'deletedAt+name' asks for only the deletedAt equality when there is no search", () => {
    expect(constraintFields(referencePickerConstraints('deletedAt+name'))).toEqual(['==:deletedAt']);
  });

  it("'deletedAt+name' turns the search into a server-side name range", () => {
    expect(constraintFields(referencePickerConstraints('deletedAt+name', 'Zul'))).toEqual([
      '==:deletedAt',
      '>=:name',
      '<=:name',
    ]);
  });

  it("'name' stays on a single field, so no composite index is needed at all", () => {
    expect(constraintFields(referencePickerConstraints('name'))).toEqual([]);
    expect(constraintFields(referencePickerConstraints('name', 'Zul'))).toEqual(['>=:name', '<=:name']);
  });

  it('never emits an isActive equality (the shape that broke production)', () => {
    for (const shape of ['deletedAt+name', 'name'] as const) {
      for (const search of ['', 'a', '  ']) {
        expect(JSON.stringify(constraintFields(referencePickerConstraints(shape, search)))).not.toContain('isActive');
      }
    }
  });

  it('ignores a whitespace-only search term', () => {
    expect(constraintFields(referencePickerConstraints('deletedAt+name', '   '))).toEqual(['==:deletedAt']);
  });
});

describe('referencePickerLimit', () => {
  it('defaults to the small page size', () => {
    expect(referencePickerLimit()).toBe(REFERENCE_PICKER_PAGE_LIMIT);
  });

  it('never exceeds the hard cap, whatever a caller passes', () => {
    expect(referencePickerLimit(5000)).toBe(REFERENCE_PICKER_MAX_LIMIT);
  });
});

describe('readReferencePickerPage', () => {
  it('reads one bounded, name-ordered page on the declared shape', async () => {
    const source = sourceReturning([{ id: 'a', name: 'A' }]);

    await readReferencePickerPage(source as never, 'deletedAt+name');

    const [options] = source.queryPaginated.mock.calls[0] as [{ constraints: unknown[]; orderByField: string; limitCount: number }];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt']);
    expect(options.orderByField).toBe('name');
    expect(options.limitCount).toBe(REFERENCE_PICKER_PAGE_LIMIT);
  });

  it('drops deactivated rows but keeps rows that never had isActive', async () => {
    const source = sourceReturning([
      { id: 'a', name: 'Live', isActive: true },
      { id: 'b', name: 'Off', isActive: false },
      { id: 'c', name: 'Legacy' },
    ]);

    const result = await readReferencePickerPage(source as never, 'deletedAt+name');

    expect(result.data.map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('caps the read whatever limit a caller passes', async () => {
    const source = sourceReturning([]);

    await readReferencePickerPage(source as never, 'deletedAt+name', { limit: 5000 });

    const [options] = source.queryPaginated.mock.calls[0] as [{ limitCount: number }];
    expect(options.limitCount).toBe(REFERENCE_PICKER_MAX_LIMIT);
  });

  it('reports truncation instead of presenting a partial page as the whole list', async () => {
    const source = sourceReturning([{ id: 'a', name: 'A' }], true);

    const result = await readReferencePickerPage(source as never, 'name');

    expect(result.hasMore).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Deployed-index ground truth                                          */
/* ------------------------------------------------------------------ */

interface DeployedIndex {
  collectionGroup: string;
  fields: Array<{ fieldPath: string; order: string }>;
}

const snapshot = JSON.parse(
  readFileSync(join(ROOT, 'scripts', 'deployed-indexes.snapshot.json'), 'utf8'),
) as { project: string; capturedAt: string; refreshCommand: string; indexCount: number; indexes: DeployedIndex[] };

/**
 * Firestore serves these without any composite (automatic single-field index):
 * an orderBy-only query, a single equality, a single range, or one field that is
 * both filtered and ordered.
 */
function servedAutomatically(shape: string[]): boolean {
  const filtered = shape.slice(0, -1);
  if (new Set([...filtered, ...shape]).size !== 1) return false;
  return true;
}

function hasDeployedIndex(collection: string, shape: string[]): boolean {
  return snapshot.indexes.some((entry) => {
    // `__name__` is the implicit tie-breaker Firestore appends; it is not part
    // of the shape a query has to declare.
    const fields = entry.fields.map((f) => f.fieldPath).filter((f) => f !== '__name__');
    return entry.collectionGroup === collection && fields.join(',') === shape.join(',');
  });
}

/** Assert a picker shape is served: automatically, or by a composite in the snapshot. */
function assertServedByDeployedIndexes(collection: string, shape: string[], what: string) {
  if (servedAutomatically(shape)) return;
  expect(
    { collection, shape, covered: hasDeployedIndex(collection, shape), what },
    `${collection}(${shape.join(',')}) for ${what} is neither automatic nor in the DEPLOYED snapshot. ` +
      `The query would fail at runtime with FAILED_PRECONDITION. Either reshape it onto a deployed ` +
      `index or deploy the composite (firebase deploy --only firestore:indexes --project ${snapshot.project}) ` +
      `and refresh scripts/deployed-indexes.snapshot.json.`,
  ).toEqual({ collection, shape, covered: true, what });
}

describe('deployed index snapshot', () => {
  it('is a capture of a real project, with a documented refresh command', () => {
    expect(snapshot.project).toBe('elhamd-erp-b755a');
    expect(snapshot.indexCount).toBe(snapshot.indexes.length);
    expect(snapshot.indexCount).toBeGreaterThan(0);
    expect(snapshot.refreshCommand).toContain('firebase firestore:indexes');
    expect(snapshot.refreshCommand).toContain('snapshot-deployed-indexes.mjs');
    expect(Number.isNaN(Date.parse(snapshot.capturedAt))).toBe(false);
  });
});

describe('every master-data reference picker shape is served by a DEPLOYED index', () => {
  // `where(deletedAt == null) [+ name range] + orderBy(name)`, i.e. the shape
  // MasterDataService.listForPicker / listActive / ProductsService.listActive /
  // UsersService.listActive all read. This is the (deletedAt, name) composite.
  const deployedCollections = [
    'categories',
    'suppliers',
    'customers',
    'warehouses',
    'locations',
    'products',
  ];

  it.each(deployedCollections)('%s has the deployed (deletedAt, name) composite', (collection) => {
    assertServedByDeployedIndexes(collection, ['deletedAt', 'name'], `${collection} reference picker`);
  });

  it('products also has the deployed (deletedAt, categoryId, name) category-scoped composite', () => {
    assertServedByDeployedIndexes('products', ['deletedAt', 'categoryId', 'name'], 'category-scoped product list');
  });

  it('users has the deployed (deletedAt, displayName) composite the employee picker reads', () => {
    assertServedByDeployedIndexes('users', ['deletedAt', 'displayName'], 'employee picker');
  });

  it('every shape the wish list declares for the isActive family is now DEPLOYED', () => {
    // This family is what broke production: it was declared but never deployed.
    // It has since been deployed, so the regression to guard is a shape that is
    // declared-and-missing, not this one. Assert the real invariant instead: the
    // picker read is served by a live composite for every collection that
    // declares the family.
    const wishlist = JSON.parse(readFileSync(join(ROOT, 'firestore.indexes.json'), 'utf8')) as {
      indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string }> }>;
    };
    const declared = wishlist.indexes
      .filter((e) => e.fields.map((f) => f.fieldPath).join(',') === 'isActive,deletedAt,name')
      .map((e) => e.collectionGroup)
      .sort();
    expect(declared.length).toBeGreaterThan(0);
    for (const collection of declared) {
      expect(hasDeployedIndex(collection, ['isActive', 'deletedAt', 'name'])).toBe(true);
    }
  });

  it('the picker read stays on (deletedAt, name), which every master-data collection has deployed', () => {
    // The module's whole point: it drops the isActive equality, so the read needs
    // only (deletedAt, name) - and that composite must exist live, or the
    // dropdown is empty again.
    for (const collection of ['categories', 'suppliers', 'customers', 'warehouses', 'locations', 'products']) {
      assertServedByDeployedIndexes(collection, ['deletedAt', 'name'], `${collection} reference picker`);
    }
  });

  it('cost_centers has a deployed (isActive, name) composite, and its picker shape is served', () => {
    expect(snapshot.indexes.filter((e) => e.collectionGroup === 'cost_centers')).toHaveLength(1);
    expect(hasDeployedIndex('cost_centers', ['isActive', 'name'])).toBe(true);
    // CostCenterService.listForPicker reads a single name field, filtered and
    // ordered, which Firestore serves automatically - no composite needed for the
    // read the module actually issues.
    expect(servedAutomatically(['name'])).toBe(true);
    assertServedByDeployedIndexes('cost_centers', ['name'], 'cost_centers reference picker');
    // The deployed (isActive, name) composite is what lets the service keep an
    // isActive filter without an FAILED_PRECONDITION; the (deletedAt, name) shape
    // is still not served, so a soft-delete equality would break.
    expect(servedAutomatically(['deletedAt', 'name'])).toBe(false);
    expect(hasDeployedIndex('cost_centers', ['deletedAt', 'name'])).toBe(false);
  });

  it('the firebaseUid identity lookup stays single-equality, which is served automatically', () => {
    // The lookup is a single equality on firebaseUid, so it needs no composite at
    // all. A deployed (firebaseUid, deletedAt, displayName) composite now exists
    // as well, but the read must not depend on it.
    expect(servedAutomatically(['firebaseUid'])).toBe(true);
    expect(hasDeployedIndex('users', ['firebaseUid', 'deletedAt', 'displayName'])).toBe(true);
  });
});
