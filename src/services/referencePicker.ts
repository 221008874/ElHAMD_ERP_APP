/**
 * The ONE place a master-data reference dropdown's read shape is declared.
 *
 * ## Why this module exists
 *
 * Every reference picker (supplier, customer, warehouse, location, product,
 * category, cost centre) used to read
 *
 *     where(deletedAt == null) + where(isActive == true) + orderBy(name)
 *
 * which Firestore can only serve with an `(isActive, deletedAt, name)`
 * composite. That composite was written into `firestore.indexes.json` but was
 * never deployed to the live project, so every one of those reads failed with
 * `FAILED_PRECONDITION` and every dropdown rendered empty — while the source
 * tree, the index file and CI all looked green. See
 * `docs/FIRESTORE-INDEXES.md` and `scripts/deployed-indexes.snapshot.json`.
 *
 * The app must therefore only ever read shapes the DEPLOYED index set can
 * serve. Two shapes qualify:
 *
 * - `'deletedAt+name'` — one equality plus an orderBy/range on `name`. Needs the
 *   deployed `(deletedAt, name)` composite, which exists for every name-led
 *   master collection (categories, suppliers, customers, warehouses,
 *   locations, products).
 * - `'name'` — a single-field orderBy/range on `name` only, so Firestore's
 *   automatic single-field index serves it and NO composite is needed at all.
 *   `cost_centers` has no deployed composite whatsoever, so this is its only
 *   option.
 *
 * ## Why `isActive` is filtered in the browser
 *
 * `isActive` is an optional legacy field: rows created before it existed carry
 * no value and must stay selectable. The only correct server-side test would
 * be `isActive != false`, and `!=` is a range operator — pairing it with
 * `orderBy(name)` needs yet another composite, and it would still drop the
 * never-had-`isActive` rows we are required to keep. So the read fetches the
 * page and drops `isActive === false` here, once, where the semantics live.
 *
 * `scripts/check-indexes.mjs` asserts that every shape declared here is
 * covered by the committed snapshot of the LIVE deployed index list.
 */
import { where, type QueryConstraint } from 'firebase/firestore';

/** Rows a picker offers when it has no explicit page size. */
export const REFERENCE_PICKER_PAGE_LIMIT = 25;
/** Hard ceiling. A picker read may never ask for more than this, whatever a caller passes. */
export const REFERENCE_PICKER_MAX_LIMIT = 200;

/**
 * The index shape a collection's picker read is allowed to need.
 * - `deletedAt+name` needs the deployed `(deletedAt, name)` composite.
 * - `name` needs nothing beyond Firestore's automatic single-field index.
 */
export type ReferencePickerShape = 'deletedAt+name' | 'name';

export interface ReferencePickerPage<T> {
  data: T[];
  /** True when the collection holds more rows than the cap; never silently truncated. */
  hasMore: boolean;
}

/** The lifecycle fields every reference row may carry. Both are optional on legacy rows. */
export interface ReferenceRow {
  isActive?: boolean;
  deletedAt?: unknown;
}

/** Minimal service surface a picker read needs; keeps this module testable in isolation. */
export interface ReferencePickerSource<T> {
  queryPaginated: (options: {
    constraints: QueryConstraint[];
    orderByField?: string;
    limitCount?: number;
    cursor?: unknown;
  }) => Promise<{ data: T[]; hasMore: boolean; lastCursor?: unknown }>;
}

/**
 * A row is offered unless it was explicitly deactivated or soft-deleted.
 * A row that never carried the field stays selectable.
 *
 * Takes `unknown` on purpose: it is used as a bare `.filter()` predicate over
 * heterogeneous entity rows, and a narrower parameter would force every call
 * site into a cast.
 */
export function isSelectableReference(row: unknown): boolean {
  if (row == null || typeof row !== 'object') return false;
  const candidate = row as ReferenceRow;
  if (candidate.deletedAt != null) return false;
  return candidate.isActive !== false;
}

/** The `where()` constraints for a picker read, including the debounced name range. */
export function referencePickerConstraints(
  shape: ReferencePickerShape,
  search = '',
): QueryConstraint[] {
  const constraints: QueryConstraint[] =
    shape === 'deletedAt+name' ? [where('deletedAt', '==', null)] : [];
  const term = search.trim();
  if (term) {
    constraints.push(
      where('name', '>=', term),
      where('name', '<=', `${term}\uf8ff`),
    );
  }
  return constraints;
}

/** Clamp a caller-supplied page size to the hard cap. */
export function referencePickerLimit(limit?: number): number {
  return Math.min(limit ?? REFERENCE_PICKER_PAGE_LIMIT, REFERENCE_PICKER_MAX_LIMIT);
}

/**
 * Read one bounded page of selectable reference rows.
 *
 * The read is always capped and always reports truncation, so a caller can say
 * "more exist" rather than presenting a partial list as the whole one.
 */
export async function readReferencePickerPage<T extends { id: string } & ReferenceRow>(
  source: ReferencePickerSource<T>,
  shape: ReferencePickerShape,
  options: { search?: string; limit?: number } = {},
): Promise<ReferencePickerPage<T>> {
  const page = await source.queryPaginated({
    constraints: referencePickerConstraints(shape, options.search),
    orderByField: 'name',
    limitCount: referencePickerLimit(options.limit),
  });
  return {
    data: page.data.filter(isSelectableReference) as T[],
    hasMore: page.hasMore,
  };
}
