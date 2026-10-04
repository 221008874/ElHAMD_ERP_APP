/**
 * The bug was a read, not a component: the invoice form's `أمر الشراء` selector
 * issued `constraints: []` — every purchase order in the collection — and only
 * then filtered to `sent` / `partially_received` in the browser. This file
 * asserts the replacement at the layer that builds the query, so the guarantees
 * (bounded, filtered server-side, lazy) are checked against the real wire call
 * rather than against a re-implementation of it.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const queryPaginated = vi.hoisted(() => vi.fn(async () => ({ data: [], hasMore: false, nextCursor: undefined })));
const getLines = vi.hoisted(() => vi.fn(async (_id: string) => ({ poNumber: 'PO-1', supplierId: 's1', lines: [] })));
const INVOICEABLE_STATUSES = vi.hoisted(() => ['sent', 'partially_received', 'completed'] as const);

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1' }, hasPermission: () => true }),
}));

vi.mock('../../../services/ProcurementService', () => ({
  procurementService: { purchaseOrders: { queryPaginated }, goodsReceipts: { query: vi.fn(async () => []) } },
}));

vi.mock('../../../services/InvoiceService', () => ({
  InvoiceService: { INVOICEABLE_PO_STATUSES: [...INVOICEABLE_STATUSES] },
  invoiceService: { getInvoiceablePurchaseOrderLines: getLines },
}));

const { useInvoiceablePurchaseOrders, useInvoiceablePurchaseOrderLines, INVOICEABLE_PO_PAGE_SIZE } = await import(
  '../hooks/useInvoices'
);

/**
 * One client for the whole render. Building it inside `wrapper` would hand out a
 * fresh (empty) cache on every re-render, so `rerender()` would look like data
 * loss rather than a query-key change.
 */
function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

const wrapper = makeWrapper();

/**
 * Read back a Firestore field-filter constraint as `{field, op, values}`.
 *
 * `where` itself is deliberately NOT imported: importing `firebase/firestore`
 * from a unit test reaches `src/lib/firebase.ts` (which calls `initializeApp()`
 * at import time) and trips the firestore-io-gate. The constraint object is
 * inspected at runtime instead, with both the current and legacy property names
 * accepted so an SDK bump cannot turn this into a false failure.
 */
function readFieldFilter(constraint: unknown): { field: string; op: string; values: unknown[] } | undefined {
  const c = constraint as Record<string, unknown> | undefined;
  if (!c || c.type !== 'where') return undefined;
  const field = c._field ?? c.fieldPath;
  const op = c._op ?? c.operator;
  const raw = c._value ?? c.value;
  const values = Array.isArray(raw) ? raw : ((raw as { value?: unknown[] })?.value ?? []);
  return {
    field: field == null ? '' : String(field),
    op: op == null ? '' : String(op),
    values,
  };
}

beforeEach(() => {
  queryPaginated.mockClear();
  queryPaginated.mockResolvedValue({ data: [], hasMore: false, nextCursor: undefined });
  getLines.mockClear();
});

describe('useInvoiceablePurchaseOrders', () => {
  test('issues a BOUNDED read instead of the whole collection', async () => {
    renderHook(() => useInvoiceablePurchaseOrders(), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(1));

    const params = queryPaginated.mock.calls[0]?.[0] as { limitCount?: number };
    // The old call had no `limitCount` at all, which is the whole defect.
    expect(params.limitCount).toBe(INVOICEABLE_PO_PAGE_SIZE);
    expect(Number.isFinite(params.limitCount)).toBe(true);
  });

  test('a search term narrows SERVER-side, so a PO past the page cap is reachable', async () => {
    // The picker filters the LOADED page itself, so without a server-side term
    // the search box advertised something it could not do: it re-filtered the
    // same 25 rows and a qualifying PO on page 2 was unreachable.
    renderHook(() => useInvoiceablePurchaseOrders({ search: 'PO-0000' }), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalled());

    const params = queryPaginated.mock.calls[0]?.[0] as {
      constraints: unknown[];
      orderByField: string;
      orderDirection: string;
    };
    const filters = params.constraints
      .map((c) => readFieldFilter(c))
      .filter((f): f is { field: string; op: string; values: unknown[] } => !!f);
    const status = filters.find((f) => f.field === 'status');
    expect(status?.op).toBe('in');
    const number = filters.find((f) => f.field === 'poNumber');
    expect(number).toBeDefined();
    // Range on the same field it orders by, so Firestore serves it from the
    // implicit single-field index: searching adds NO composite requirement.
    expect(params.orderByField).toBe('poNumber');
    expect(params.orderDirection).toBe('asc');
  });

  test('no search term keeps the createdAt-desc read unchanged', async () => {
    renderHook(() => useInvoiceablePurchaseOrders(), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(1));
    const params = queryPaginated.mock.calls[0]?.[0] as {
      constraints: unknown[];
      orderByField: string;
      orderDirection: string;
    };
    expect(params.constraints).toHaveLength(1);
    expect(params.orderByField).toBe('createdAt');
    expect(params.orderDirection).toBe('desc');
  });

  test('the search term is part of the query key, so results are not served stale', async () => {
    const { rerender } = renderHook(
      ({ search }: { search: string }) => useInvoiceablePurchaseOrders({ search }),
      { wrapper, initialProps: { search: '' } },
    );
    await waitFor(() => expect(queryPaginated).toHaveBeenCalled());
    const before = queryPaginated.mock.calls.length;

    rerender({ search: 'PO-0000' });
    // The term is debounced, so assert the KEY differs rather than the timing of
    // a second fetch: a shared key would show the unfiltered page as a result.
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(before + 1));
  });

  test('filters eligible statuses SERVER-side, so the wire result is already eligible', async () => {
    renderHook(() => useInvoiceablePurchaseOrders(), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(1));

    const params = queryPaginated.mock.calls[0]?.[0] as { constraints: unknown[] };
    expect(params.constraints).toHaveLength(1);
    expect(readFieldFilter(params.constraints[0])).toEqual({
      field: 'status',
      op: 'in',
      values: ['sent', 'partially_received', 'completed'],
    });
  });

  test('includes completed, the status a fully received PO carries', async () => {
    // `postGoodsReceipt` assigns `completed` when cumulative posted receipts
    // reach the ordered quantity, so a PO missing from this list is a PO whose
    // invoice is due RIGHT NOW and cannot be raised. The picker read is the
    // layer that decides that, so the status is asserted here rather than left to
    // the service constant.
    renderHook(() => useInvoiceablePurchaseOrders(), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(1));

    const params = queryPaginated.mock.calls[0]?.[0] as { constraints: unknown[] };
    const values = readFieldFilter(params.constraints[0])?.values ?? [];
    expect(values).toContain('completed');
  });

  test('orders by createdAt descending, matching the deployed composite index', async () => {
    renderHook(() => useInvoiceablePurchaseOrders(), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(1));

    const params = queryPaginated.mock.calls[0]?.[0] as { orderByField: string; orderDirection: string; constraints: unknown[] };
    // scripts/deployed-indexes.snapshot.json ships
    // purchase_orders(status ASC, createdAt DESC, __name__ DESC) — this ordering
    // is what makes the query servable rather than index-less.
    expect(params.orderByField).toBe('createdAt');
    expect(params.orderDirection).toBe('desc');

    // Widening the eligible set must not widen the INDEX requirement: `status`
    // is still the only filtered field, so adding `completed` to the `in` list
    // needs no new composite. A second filter field here would silently
    // reintroduce the FAILED_PRECONDITION class documented in
    // docs/FIRESTORE-INDEXES.md.
    expect(params.constraints).toHaveLength(1);
    expect(readFieldFilter(params.constraints[0])?.field).toBe('status');
  });

  test('does not run while the dialog is closed', async () => {
    renderHook(() => useInvoiceablePurchaseOrders({ enabled: false }), { wrapper });
    // Give any accidental fetch a chance to fire.
    await new Promise((r) => setTimeout(r, 20));
    expect(queryPaginated).not.toHaveBeenCalled();
  });

  test('honours an explicit page size and cursor for paging', async () => {
    renderHook(() => useInvoiceablePurchaseOrders({ pageSize: 5, cursor: 'CUR' }), { wrapper });
    await waitFor(() => expect(queryPaginated).toHaveBeenCalledTimes(1));

    const params = queryPaginated.mock.calls[0]?.[0] as { limitCount: number; cursor: unknown };
    expect(params.limitCount).toBe(5);
    expect(params.cursor).toBe('CUR');
  });

  test('surfaces a failed read so the page can say so instead of claiming none exist', async () => {
    queryPaginated.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useInvoiceablePurchaseOrders(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(Error);
  });
});

describe('useInvoiceablePurchaseOrderLines', () => {
  test('does not read until a purchase order is chosen', async () => {
    renderHook(() => useInvoiceablePurchaseOrderLines(undefined), { wrapper });
    // Give any accidental fetch a chance to fire.
    await new Promise((r) => setTimeout(r, 20));
    expect(getLines).not.toHaveBeenCalled();
  });

  test('loads the lines for the chosen purchase order, keyed per id', async () => {
    const { result, rerender } = renderHook(
      ({ poId }: { poId: string | undefined }) => useInvoiceablePurchaseOrderLines(poId),
      { wrapper, initialProps: { poId: 'po-1' as string | undefined } },
    );
    await waitFor(() => expect(result.current.data?.supplierId).toBe('s1'));
    expect(getLines).toHaveBeenCalledWith('po-1');

    rerender({ poId: 'po-2' });
    await waitFor(() => expect(getLines).toHaveBeenCalledWith('po-2'));
    // Each PO is fetched under its own query key, so switching POs re-reads
    // rather than reusing the previous PO's lines.
    expect(getLines).toHaveBeenCalledTimes(2);
  });
});