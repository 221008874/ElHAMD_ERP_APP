import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { salesService } from '../../../services/SalesService';
import type { QuotationCreate } from '../../../types/firebase/quotations';
import type { SalesOrderCreate } from '../../../types/firebase/sales_orders';
import type { DeliveryCreate } from '../../../types/firebase/deliveries';

const QK = {
  all: ['sales'] as const,
  customers: () => [...QK.all, 'customers'] as const,
  quotations: () => [...QK.all, 'quotations'] as const,
  quotationsByStatus: (s: string) => [...QK.quotations(), s] as const,
  orders: () => [...QK.all, 'orders'] as const,
  ordersByStatus: (s: string) => [...QK.orders(), s] as const,
  deliveries: () => [...QK.all, 'deliveries'] as const,
};

export function useSalesCustomers(isActive = true) {
  return useQuery({
    queryKey: [...QK.customers(), isActive],
    queryFn: () => salesService.getCustomersByStatus(isActive),
  });
}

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

export function useSalesDeliveries() {
  return useQuery({
    queryKey: QK.deliveries(),
    queryFn: () => salesService.deliveries.getAll(),
  });
}

export function useCreateQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: QuotationCreate) => salesService.createQuotation(data),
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
    mutationFn: (id: string) => salesService.confirmSalesOrder(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.orders() });
      // Confirming reserves stock, so stock levels/availability must refresh.
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCancelSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.cancelSalesOrder(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.orders() });
      // Cancelling an approved order releases the reserved stock.
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useCreateDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: DeliveryCreate) => salesService.createDelivery(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: QK.deliveries() }),
  });
}

export function useCompleteDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => salesService.completeDelivery(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK.deliveries() });
      qc.invalidateQueries({ queryKey: QK.orders() });
      // Completing a delivery decrements stock, so levels/availability must refresh.
      qc.invalidateQueries({ queryKey: ['stockLevels'] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useSalesDashboard() {
  const quotations = useSalesQuotations();
  const orders = useSalesOrders();
  const deliveries = useSalesDeliveries();

  const data = {
    draftQuotations: quotations.data?.filter((q) => q.status === 'draft').length ?? 0,
    pendingOrders: orders.data?.filter((o) => o.status === 'pending').length ?? 0,
    processingOrders: orders.data?.filter((o) => o.status === 'processing').length ?? 0,
    completedOrders: orders.data?.filter((o) => o.status === 'completed').length ?? 0,
    pendingDeliveries: deliveries.data?.filter((d) => d.status === 'pending').length ?? 0,
    completedDeliveries: deliveries.data?.filter((d) => d.status === 'completed').length ?? 0,
    totalRevenue: orders.data?.filter((o) => o.status === 'completed').reduce((sum, o) => sum + o.total, 0) ?? 0,
  };

  return {
    data,
    isLoading: quotations.isLoading || orders.isLoading || deliveries.isLoading,
  };
}
