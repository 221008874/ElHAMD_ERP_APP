import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from './useDebouncedValue';
import {
  REFERENCE_PICKER_MAX_LIMIT,
  REFERENCE_PICKER_PAGE_LIMIT,
  type ReferencePickerPage,
} from '../services/referencePicker';

/** Minimal service surface the picker hooks need; keeps them testable in isolation. */
export interface ReferenceOptionService<T> {
  listForPicker: (options: { search?: string; limit?: number }) => Promise<ReferencePickerPage<T>>;
}

export interface ReferenceOptionsParams<T> {
  service: ReferenceOptionService<T>;
  /**
   * Cache namespace, normally the collection name (`'costCenters'`). Required:
   * two different collections with the same search term would otherwise share a
   * cache entry and offer each other's rows.
   */
  collection: string;
  search?: string;
  pageSize?: number;
  /** Scope the read to an open dialog/panel instead of every page view. */
  enabled?: boolean;
  debounceMs?: number;
}

export interface ReferenceOptionsResult<T> {
  rows: T[];
  /** True when the collection holds more rows than the cap; never silently truncated. */
  hasMore: boolean;
  error: Error | null;
  isLoading: boolean;
}

/**
 * The debounced, capped, search-scoped read behind a master-data reference
 * dropdown, plus the browser-side `isActive` drop that
 * `ReferenceOptionService.listForPicker` owns.
 *
 * The search term is supplied by the caller (the `SelectField` whose own search
 * box reaches it through `onSearchChange`), so opening a dialog can reset it.
 */
export function useReferenceOptions<T extends { id: string }>(
  params: ReferenceOptionsParams<T>,
): ReferenceOptionsResult<T> {
  const search = useDebouncedValue(params.search ?? '', params.debounceMs ?? 300);
  const pageSize = Math.min(params.pageSize ?? REFERENCE_PICKER_PAGE_LIMIT, REFERENCE_PICKER_MAX_LIMIT);
  const query = useQuery({
    queryKey: ['referenceOptions', params.collection, search, pageSize],
    queryFn: () => params.service.listForPicker({ search, limit: pageSize }),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
    staleTime: 5 * 60 * 1000,
  });

  return {
    rows: query.data?.data ?? [],
    hasMore: query.data?.hasMore ?? false,
    error: (query.error as Error | null) ?? null,
    isLoading: query.isLoading,
  };
}

/** Minimal service surface the by-id label resolution needs. */
export interface ReferenceEntityService<T> {
  getById: (id: string) => Promise<T | null>;
}

export interface SelectedReferenceParams<T> {
  rows: T[] | undefined;
  /** The ids whose labels must stay visible, e.g. every selected field/line id. */
  ids: ReadonlyArray<string | null | undefined>;
  service: ReferenceEntityService<T>;
  /** Cache namespace, normally the collection name. */
  collection: string;
}

/**
 * Module-level memo for resolved off-page labels.
 *
 * Deliberately NOT react-query: this is a label-rendering concern, not server
 * state, and several forms (BOM, requisition, quotation, goods receipt) are
 * unit-tested without a QueryClientProvider. Making the label resolution depend
 * on a provider would let a missing provider crash a form, which is exactly the
 * failure mode this hook exists to remove. A process-wide memo keyed by
 * `collection:id` still dedupes reads across forms and re-opens.
 */
const resolvedLabels = new Map<string, unknown>();
const inFlightLabels = new Map<string, Promise<unknown>>();

/**
 * Drop the off-page label memo.
 *
 * Production never needs this — the memo is what stops the same row being read
 * again on every dialog open. It exists for tests, where a cached id from an
 * earlier case would silently skip the `getById` the case is asserting on.
 */
export function clearReferenceLabelCache(): void {
  resolvedLabels.clear();
  inFlightLabels.clear();
}

function resolveLabel<T>(collection: string, id: string, service: ReferenceEntityService<T>): Promise<T | null> {
  const key = `${collection}:${id}`;
  if (resolvedLabels.has(key)) return Promise.resolve(resolvedLabels.get(key) as T | null);
  let pending = inFlightLabels.get(key);
  if (!pending) {
    pending = service
      .getById(id)
      .then((row) => {
        resolvedLabels.set(key, row ?? null);
        inFlightLabels.delete(key);
        return row ?? null;
      })
      .catch(() => {
        // A failed label lookup must never empty the dropdown: drop the in-flight
        // marker so a later open can retry, and let the caller keep its page.
        inFlightLabels.delete(key);
        return null;
      });
    inFlightLabels.set(key, pending);
  }
  return pending as Promise<T | null>;
}

export interface SelectedReferenceParams<T> {
  rows: T[] | undefined;
  /** The ids whose labels must stay visible, e.g. every selected field/line id. */
  ids: ReadonlyArray<string | null | undefined>;
  service: ReferenceEntityService<T>;
  /** Cache namespace, normally the collection name. */
  collection: string;
}

/**
 * Keep a selected reference's LABEL visible even when the row is not on the
 * loaded page.
 *
 * A picker read is capped and search-scoped, so the entity a form currently
 * holds can easily sit outside it — and a `SelectField` whose `options` do not
 * contain the current value renders the placeholder, silently dropping the
 * selection on the next save. This fetches the missing rows by id (one
 * single-document read each, served by the collection's default index) and
 * appends them. Same approach `ProductsPage` uses for its category field.
 *
 * `service` must be a stable reference (a module singleton), not an inline
 * object, or the effect re-runs on every render.
 */
export function useSelectedReferences<T extends { id: string }>(
  params: SelectedReferenceParams<T>,
): T[] {
  const loaded = params.rows ?? [];
  const missing = [...new Set(params.ids)]
    .filter((id): id is string => !!id && !loaded.some((row) => row.id === id))
    .sort();
  const missingKey = missing.join('|');

  const [resolved, setResolved] = useState<Record<string, T>>({});

  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    void Promise.all(
      missingKey.split('|').map((id) => resolveLabel<T>(params.collection, id, params.service)),
    ).then((rows) => {
      if (cancelled) return;
      const found: Record<string, T> = {};
      missingKey.split('|').forEach((id, i) => {
        const row = rows[i];
        if (row) found[id] = row;
      });
      if (Object.keys(found).length > 0) setResolved((prev) => ({ ...prev, ...found }));
    });
    return () => {
      cancelled = true;
    };
  }, [missingKey, params.collection, params.service]);

  const extra = missing
    .map((id) => resolved[id])
    .filter((row): row is T => !!row);
  return extra.length > 0 ? [...loaded, ...extra] : loaded;
}
