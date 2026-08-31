import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import { salesService } from '../../../services/SalesService';
import { useAuthStore } from '../../../stores/authStore';
import type { CustomerInvoiceListParams } from '../../../types/firebase/customer_invoices';

export function useCustomerInvoices(params: CustomerInvoiceListParams = {}) {
  return useQuery({
    queryKey: ['customerInvoices', params],
    queryFn: () => customerInvoiceService.listInvoices(params),
    select: (data) => data.data,
  });
}

export function useCustomerInvoice(id: string) {
  return useQuery({
    queryKey: ['customerInvoice', id],
    queryFn: () => customerInvoiceService.getById(id),
    enabled: !!id,
  });
}

function useActor() {
  const { user } = useAuthStore();
  return { userId: user?.id ?? '', userEmail: user?.email ?? '' };
}

export function useCreateCustomerInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (data: unknown) => customerInvoiceService.createInvoice(data as Parameters<typeof customerInvoiceService.createInvoice>[0], actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customerInvoices'] }),
  });
}

export function useUpdateCustomerInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof customerInvoiceService.updateInvoice>[1] }) => customerInvoiceService.updateInvoice(id, data, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customerInvoices'] }),
  });
}

export function usePostCustomerInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => customerInvoiceService.postInvoice(id, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customerInvoices'] }),
  });
}

export function useCancelCustomerInvoice() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => customerInvoiceService.cancelInvoice(id, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['customerInvoices'] }),
  });
}

export function useCustomers() {
  return useQuery({
    queryKey: ['customers', 'active'],
    queryFn: () => salesService.customers.query({ constraints: [], orderByField: 'name' }),
  });
}
