import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoiceService } from '../../../services/InvoiceService';
import { procurementService } from '../../../services/ProcurementService';
import { useAuthStore } from '../../../stores/authStore';
import type { SupplierInvoiceListParams } from '../../../types/firebase/supplier_invoices';

export function useInvoices(params: SupplierInvoiceListParams = {}) {
  return useQuery({
    queryKey: ['supplierInvoices', params],
    queryFn: () => invoiceService.listInvoices(params),
    select: (data) => data.data,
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
  return useMutation({
    mutationFn: async (_id: string) => {
      // matchInvoice not yet implemented (needs runBusinessTransaction)
      throw new Error('Three-way matching not yet available');
    },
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

export function usePurchaseOrders() {
  return useQuery({
    queryKey: ['purchaseOrders', 'forInvoice'],
    queryFn: () => procurementService.purchaseOrders.query({ constraints: [], orderByField: 'createdAt', orderDirection: 'desc' }),
  });
}

export function useGoodsReceipts() {
  return useQuery({
    queryKey: ['goodsReceipts', 'posted'],
    queryFn: () => procurementService.goodsReceipts.query({ constraints: [], orderByField: 'createdAt', orderDirection: 'desc' }),
  });
}