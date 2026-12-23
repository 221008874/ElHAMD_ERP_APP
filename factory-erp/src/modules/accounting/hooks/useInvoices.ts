import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { where, type QueryConstraint } from 'firebase/firestore';
import { InvoiceService, invoiceService } from '../../../services/InvoiceService';
import { procurementService } from '../../../services/ProcurementService';
import { useAuthStore } from '../../../stores/authStore';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import type { SupplierInvoiceListParams } from '../../../types/firebase/supplier_invoices';

export function useInvoices(params: SupplierInvoiceListParams = {}) {
  return useQuery({
    queryKey: ['supplierInvoices', params],
    queryFn: () => invoiceService.listInvoices(params),
  });
}

function useActor() {
  const { user } = useAuthStore();
  return {
    userId: user?.id ?? '',
    userEmail: user?.email ?? '',
  };
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: async (data: { id?: string; data: unknown }) => {
      if (data.id) {
        await invoiceService.updateInvoice(data.id, data.data as Parameters<typeof invoiceService.updateInvoice>[1], actor.userId, actor.userEmail);
      } else {
        await invoiceService.createInvoice(data.data as Parameters<typeof invoiceService.createInvoice>[0], actor.userId, actor.userEmail);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['supplierInvoices'] });
    },
  });
}

export function useMatchInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => invoiceService.matchInvoice(id, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['supplierInvoices'] });
    },
  });
}

export function usePostInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => invoiceService.postInvoice(id, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['supplierInvoices'] });
    },
  });
}

export function useCancelInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => invoiceService.cancelInvoice(id, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['supplierInvoices'] });
    },
  });
}

export function useSuppliers() {
  return useQuery({
    queryKey: ['suppliers', 'active'],
    queryFn: () => procurementService.suppliers.query({ constraints: [], orderByField: 'name' }),
  });
}

export function useGoodsReceipts() {
  return useQuery({
    queryKey: ['goodsReceipts', 'posted'],
    queryFn: async () => {
      // Only POSTED receipts can be linked to an invoice (the integrity
      // boundary refuses anything else), so the filter is pushed server-side
      // instead of downloading the whole collection and filtering in the
      // browser. Single equality -> automatic index, no composite needed.
      const rows = await procurementService.goodsReceipts.query({
        constraints: [where('status', '==', 'posted')],
      });
      // Newest first for the picker, without an orderBy (which would be a
      // second field and therefore require a composite index).
      return rows.sort((a, b) => {
        const am = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        const bm = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return bm - am;
      });
    },
  });
}

/** Page size for the invoiceable-PO picker. Bounded, with `hasMore` reported. */
export const INVOICEABLE_PO_PAGE_SIZE = 25;

/**
 * Purchase orders that can still be invoiced, for the supplier-invoice form's
 * `أمر الشراء` selector.
 *
 * This replaces an UNBOUNDED read. The old `usePurchaseOrders` asked for
 * `constraints: []` — every purchase order in the collection, ordered by
 * `createdAt` — and the page then filtered to `sent` / `partially_received` in
 * the browser. On the Spark plan (50K reads/day) that is a whole-collection
 * download behind a dropdown, and its failure mode is precisely the reported
 * symptom: an unbounded read that does not come back leaves the selector empty
 * with nothing to distinguish "no eligible PO" from "the read failed".
 *
 * The eligibility filter now runs SERVER-side, so the wire result is already
 * the eligible set, and the read is bounded and paginated. The composite this
 * needs — `purchase_orders(status ASC, createdAt DESC, __name__ DESC)` — is
 * present in `scripts/deployed-indexes.snapshot.json`, so no undelivered index
 * is introduced (the failure mode documented in `docs/FIRESTORE-INDEXES.md`).
 *
 * `enabled` is honoured so the read only runs while the create dialog is open.
 */
export function useInvoiceablePurchaseOrders(
  params: { enabled?: boolean; pageSize?: number; cursor?: unknown; search?: string } = {},
) {
  // Debounced so typing does not fire a query per keystroke. The picker's
  // search box filters the LOADED page client-side by itself, so without a
  // server-side term a purchase order beyond the page cap could never be found
  // — the box would say "use search" while searching the same 25 rows.
  const search = useDebouncedValue((params.search ?? '').trim(), 300);
  return useQuery({
    queryKey: [
      'purchaseOrders',
      'invoiceable',
      params.pageSize ?? INVOICEABLE_PO_PAGE_SIZE,
      params.cursor ?? null,
      search,
    ],
    enabled: params.enabled !== false,
    queryFn: () => {
      // A PO number prefix range, ordered on the SAME field. Firestore can serve
      // a range plus an order on one field from the implicit single-field index,
      // so searching introduces NO composite-index requirement.
      const searchConstraints: QueryConstraint[] = search
        ? [where('poNumber', '>=', search), where('poNumber', '<=', `${search}\uf8ff`)]
        : [];
      return procurementService.purchaseOrders.queryPaginated({
        constraints: [
          where('status', 'in', [...InvoiceService.INVOICEABLE_PO_STATUSES]),
          ...searchConstraints,
        ],
        orderByField: search ? 'poNumber' : 'createdAt',
        orderDirection: search ? 'asc' : 'desc',
        limitCount: params.pageSize ?? INVOICEABLE_PO_PAGE_SIZE,
        cursor: params.cursor,
      });
    },
  });
}

/**
 * The invoice lines a PO can still be invoiced for.
 *
 * Disabled until a PO is chosen, so opening the dialog costs nothing. The page
 * writes the result straight into the form, which is what removes the need to
 * retype every purchase-order line by hand.
 */
export function useInvoiceablePurchaseOrderLines(
  purchaseOrderId: string | undefined,
  params: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: ['purchaseOrders', 'invoiceableLines', purchaseOrderId ?? null],
    enabled: Boolean(purchaseOrderId) && params.enabled !== false,
    queryFn: () => invoiceService.getInvoiceablePurchaseOrderLines(purchaseOrderId as string),
  });
}