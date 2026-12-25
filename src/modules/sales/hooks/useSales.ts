import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { salesService } from '../../../services/SalesService';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import type { QuotationCreate, QuotationUpdate } from '../../../types/firebase/quotations';
import type { SalesOrderCreate } from '../../../types/firebase/sales_orders';
import type { DeliveryCreate } from '../../../types/firebase/deliveries';
import type { SalesReturnCreate } from '../../../types/firebase/sales_returns';

const QK = {
  all: ['sales'] as const,
  customers: () => [...QK.all, 'customers'] as const,
  quotations: () => [...QK.all, 'quotations'] as const,
  quotationsByStatus: (s: string) => [...QK.quotations(), s] as const,
  orders: () => [...QK.all, 'orders'] as const,
  ordersByStatus: (s: string) => [...QK.orders(), s] as const,
  deliveries: () => [...QK.all, 'deliveries'] as const,
  deliveryById: (id: string) => [...QK.deliveries(), 'by-id', id] as const,
  pickLists: () => [...QK.all, 'pick-lists'] as const,
  pickListsByDelivery: (id: string) => [...QK.pickLists(), 'delivery', id] as const,
  pickListDetail: (id: string) => [...QK.pickLists(), 'detail', id] as const,
  returns: () => [...QK.all, 'returns'] as const,
};

export function useSalesCustomers(isActive = true) {
  return useQuery({
    queryKey: [...QK.customers(), isActive],
    queryFn: () => salesService.getCustomersByStatus(isActive),
  });
}

// ── Bounded list reads (Phase 1 read-budget work) ────────────────────────────
//
// The hooks below page on the SERVER. The `useSales*` hooks above them download
// the whole collection and let the browser paginate it, which costs one read per
// row ever created — a quotation list that scales with the company's history
// rather than with the page.
//
// These are the replacements. They are additive on purpose: switching a page is
// a separate, reviewable step (the tables need `manualPagination` plus a cursor
// stack to drive `PaginationControls`), and the census in docs/READ-BUDGET.md
// tracks which pages have moved.

export interface SalesListParams {
  pageSize?: number;
  cursor?: unknown;
  status?: string;
  enabled?: boolean;
}

export function useSalesQuotationList(params: SalesListParams = {}) {
  return useQuery({
    queryKey: [...QK.quotations(), 'list', params],
    queryFn: () => salesService.listQuotations(params),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

export function useSalesDeliveryList(params: SalesListParams = {}) {
  return useQuery({
    queryKey: [...QK.deliveries(), 'list', params],
    queryFn: () => salesService.listDeliveries(params),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

export function useSalesReturnList(params: SalesListParams = {}) {
  return useQuery({
    queryKey: [...QK.returns(), 'list', params],
    queryFn: () => salesService.listSalesReturns(params),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

/**
 * WHOLE-COLLECTION hooks, and the reason each one still exists.
 *
 * `useSalesQuotations` / `useSalesOrders` / `useSalesDeliveries` /
 * `useSalesReturns` are the pre-Phase-1 reads. They are kept because their
 * consumers have not been migrated yet, and removing one before its consumer
 * moves would just move the empty list somewhere else:
 *
 *   - QuotationsPage / DeliveriesPage / SalesOrdersPage — list pages; the fix is
 *     server pagination (the `*List` hooks above) wired to `PaginationControls`.
 *   - SalesDashboardPage — counts only; the fix is a `count()` aggregation per
 *     status, not a download.
 *   - CustomerInvoicesPage — a delivery PICKER; the fix is a delivery read
 *     scoped to the invoice's customer.
 *
 * Do not add a consumer here. See docs/READ-BUDGET.md for the census.
 */
export function useSalesQuotations(status?: string) {
  return useQuery({
    queryKey: status ? QK.quotationsByStatus(status) : QK.quotations(),
    queryFn: () => (status ? salesService.getQuotationsByStatus(status) : salesService.quotations.getAll()),
  });
}

export function useSalesOrders(status?: string) {
  return useQuery({
    queryKey: status ? QK.ordersByStatus(status) : QK.orders(),
    queryFn: () => (status ? salesService.getOrdersByStatus(status) : salesService.salesOrders.getAll()),
  });
}

export function useSalesOrderList(params: { pageSize?: number; cursor?: unknown; status?: string; enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...QK.orders(), 'list', params],
    queryFn: () => salesService.listSalesOrders(params),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

export function useSalesDeliveries() {
  return useQuery({
    queryKey: QK.deliveries(),
    queryFn: () => salesService.deliveries.getAll(),
  });
}

export function useSalesDeliveryById(id: string | undefined) {
  return useQuery({
    queryKey: QK.deliveryById(id ?? ''),
    queryFn: () => salesService.deliveries.getById(id!),
    enabled: !!id,
  });
}

export function useSalesPickListsByDelivery(deliveryId: string | undefined) {
  return useQuery({
    queryKey: QK.pickListsByDelivery(deliveryId ?? ''),
    queryFn: () => salesService.getPickListsByDelivery(deliveryId!),
    enabled: !!deliveryId,
  });
}

export function usePickListDetail(pickId: string | undefined) {
  return useQuery({
    queryKey: QK.pickListDetail(pickId ?? ''),
    queryFn: () => salesService.getPickListDetail(pickId!),
    enabled: !!pickId,
  });
}

export function useSalesReturns() {
  return useQuery({
    queryKey: QK.returns(),
    queryFn: () => salesService.salesReturns.getAll(),
  });
}

// G06: per-customer open credit exposure (open AR + open SO remainders) fed
// by the existing CustomerInvoiceService.getCustomerExposure finder. Same
// queryKey shape as the CustomersPage exposure read so both share cache.
export function useCustomerExposure(customerId?: string) {
  return useQuery({
    queryKey: ['customerExposure', customerId],
    queryFn: () => customerInvoiceService.getCustomerExposure(customerId!),
    enabled: !!customerId,
    staleTime: 30_000,
  });
}

export function useCreateQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: QuotationCreate) => salesService.createQuotation(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.quotations() }),
  });
}

export function useUpdateQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: QuotationUpdate }) => salesService.updateQuotation(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.quotations() }),
  });
}

export function useApproveQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.approveQuotation(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.quotations() }),
  });
}

export function useConvertToOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ quotationId, data }: { quotationId: string; data: SalesOrderCreate }) =>
      salesService.convertToOrder(quotationId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.orders() });
      qc.invalidateQueries({ queryKey: QK.quotations() });
    },
  });
}

export function useConfirmSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, creditOverrideReason }: { id: string; creditOverrideReason?: string }) =>
      salesService.confirmSalesOrder(id, { creditOverrideReason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.orders() });
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['customerExposure'] });
    },
  });
}

export function useCancelSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.cancelSalesOrder(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.orders() });
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['customerExposure'] });
    },
  });
}

export function useShortCloseSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => salesService.shortCloseSalesOrder(id, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.orders() });
      // Short-closing releases the order's stock reservations in its
      // transaction, so inventory reads are stale until they are refetched.
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['customerExposure'] });
    },
  });
}

export function useCreateDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ data, creditOverrideReason }: { data: DeliveryCreate; creditOverrideReason?: string }) =>
      salesService.createDelivery(data, { creditOverrideReason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.deliveries() }),
  });
}

export function useShipDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, carrier, trackingNumber, pickedBy, packedBy }: { id: string; carrier?: string; trackingNumber?: string; pickedBy?: string; packedBy?: string }) =>
      salesService.shipDelivery(id, { carrier, trackingNumber, pickedBy, packedBy }),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.deliveries() }),
  });
}

export function usePickLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ pickId, productId, quantity, options }: {
      pickId: string;
      productId: string;
      quantity: number;
      options?: { lineIndex?: number; binId?: string; lotId?: string; serialNumberId?: string };
    }) => salesService.pickLine(pickId, productId, quantity, options),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.pickLists() }),
  });
}

export function usePackPickList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (pickId: string) => salesService.packPickList(pickId),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.pickLists() }),
  });
}

export function useCompleteDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.completeDelivery(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.deliveries() });
      qc.invalidateQueries({ queryKey: QK.pickLists() });
      qc.invalidateQueries({ queryKey: QK.orders() });
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCreateSalesReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: SalesReturnCreate) => salesService.createSalesReturn(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.returns() });
      qc.invalidateQueries({ queryKey: QK.deliveries() });
    },
  });
}

export function usePostSalesReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.postSalesReturn(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.returns() });
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
      // Posting relieves AR on the linked customer invoices.
      qc.invalidateQueries({ queryKey: ['customerInvoices'] });
    },
  });
}

export function useCancelSalesReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.cancelSalesReturn(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.returns() });
      qc.invalidateQueries({ queryKey: QK.deliveries() });
    },
  });
}

export function useSalesReturnsForNcr(ncrId: string | null) {
  return useQuery({
    queryKey: ['sales', 'returns', 'forNcr', ncrId],
    queryFn: () => salesService.getSalesReturnsForNcr(ncrId!),
    enabled: !!ncrId,
  });
}

export function useSalesDashboard() {
  const quotations = useSalesQuotations();
  const orders = useSalesOrders();
  const deliveries = useSalesDeliveries();

  const data = {
    draftQuotations: quotations.data?.filter((q) => q.status === 'draft').length ?? 0,
    pendingOrders: orders.data?.filter((o) => o.status === 'pending').length ?? 0,
    // Sales orders never carry `processing` (that is a production-order
    // status): the in-progress state of a sales order is partially_delivered.
    processingOrders: orders.data?.filter((o) => o.status === 'partially_delivered').length ?? 0,
    completedOrders: orders.data?.filter((o) => o.status === 'completed').length ?? 0,
    pendingDeliveries: deliveries.data?.filter((d) => d.status === 'pending').length ?? 0,
    completedDeliveries: deliveries.data?.filter((d) => d.status === 'completed').length ?? 0,
    totalRevenue: orders.data?.filter((o) => o.status === 'completed').reduce((sum, o) => sum + o.total, 0) ?? 0,
  };

  return {
    data,
    isLoading: quotations.isLoading || orders.isLoading || deliveries.isLoading,
    // The dashboard shows a retry banner, so it needs the first failure of the
    // three composed queries and a way to re-run all of them.
    error: quotations.error ?? orders.error ?? deliveries.error ?? null,
    refetch: async () => {
      await Promise.all([quotations.refetch(), orders.refetch(), deliveries.refetch()]);
    },
  };
}
