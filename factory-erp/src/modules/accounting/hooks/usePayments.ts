import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { paymentService } from '../../../services/PaymentService';
import { invoiceService } from '../../../services/InvoiceService';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import { procurementService } from '../../../services/ProcurementService';
import { salesService } from '../../../services/SalesService';
import { accountingService } from '../../../services/AccountingService';
import { useAuthStore } from '../../../stores/authStore';
import type { PaymentListParams, PaymentMethod, PaymentDirection } from '../../../types/firebase/payments';

export function usePayments(params: PaymentListParams = {}) {
  return useQuery({
    queryKey: ['payments', params],
    queryFn: () => paymentService.listPayments(params),
  });
}

export function usePayment(id: string) {
  return useQuery({
    queryKey: ['payment', id],
    queryFn: () => paymentService.getById(id),
    enabled: !!id,
  });
}

function useActor() {
  const { user } = useAuthStore();
  return { userId: user?.id ?? '', userEmail: user?.email ?? '' };
}

export function useCreatePayment() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (data: unknown) => paymentService.createPayment(data as Parameters<typeof paymentService.createPayment>[0], actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
}

export function useUpdatePayment() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof paymentService.updatePayment>[1] }) => paymentService.updatePayment(id, data, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
}

export function usePostPayment() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => paymentService.postPayment(id, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
}

export function useCancelPayment() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) => paymentService.cancelPayment(id, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
}

export function useReversePayment() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: ({ id, reversalDate }: { id: string; reversalDate: Date }) => paymentService.reversePayment(id, reversalDate, actor.userId, actor.userEmail),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
}

export function useApplyAdvance() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: ({ paymentId, invoiceId, amount }: { paymentId: string; invoiceId: string; amount: number }) =>
      paymentService.applyAdvanceToInvoice(paymentId, invoiceId, amount, actor.userId, actor.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}

export function useMarkCleared() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, clearedAt }: { id: string; clearedAt?: Date }) => paymentService.markPaymentCleared(id, clearedAt),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['payments'] }),
  });
}

export function useMarkBounced() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => paymentService.markPaymentBounced(id, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}

export function useSuppliers() {
  return useQuery({
    queryKey: ['suppliers', 'active'],
    queryFn: () => procurementService.suppliers.query({ constraints: [], orderByField: 'name' }),
  });
}

export function useCustomers() {
  return useQuery({
    queryKey: ['customers', 'active'],
    queryFn: () => salesService.customers.query({ constraints: [], orderByField: 'name' }),
  });
}

export interface OutstandingInvoice {
  id: string;
  invoiceNumber: string;
  refNumber: string;
  counterpartyId: string;
  counterpartyName: string;
  balance: number;
  currency: string;
}

const OUTSTANDING = ['posted', 'partially_paid'] as const;

export function useInvoicesForPayment(direction: PaymentDirection) {
  return useQuery({
    queryKey: ['invoices', 'forPayment', direction],
    queryFn: async (): Promise<{ invoices: OutstandingInvoice[]; truncated: boolean }> => {
      if (direction === 'receivable') {
        const result = await customerInvoiceService.listInvoices({ pageSize: 100 });
        return {
          invoices: result.data
            .filter(i => i.balance > 0.005 && (OUTSTANDING as readonly string[]).includes(i.status))
            .map(i => ({
              id: i.id,
              invoiceNumber: i.invoiceNumber,
              refNumber: i.invoiceNumber,
              counterpartyId: i.customerId,
              counterpartyName: i.customerName,
              balance: i.balance,
              currency: i.currency,
            })),
          truncated: result.hasMore,
        };
      }
      const result = await invoiceService.listInvoices({ pageSize: 100 });
      return {
        invoices: result.data
          .filter(i => i.balance > 0.005 && (OUTSTANDING as readonly string[]).includes(i.status))
          .map(i => ({
            id: i.id,
            invoiceNumber: i.invoiceNumber,
            refNumber: i.supplierInvoiceNumber || i.invoiceNumber,
            counterpartyId: i.supplierId,
            counterpartyName: i.supplierName,
            balance: i.balance,
            currency: i.currency,
          })),
        truncated: result.hasMore,
      };
    },
  });
}

export function usePostingAccounts() {
  return useQuery({
    queryKey: ['accounts', 'posting'],
    queryFn: () => accountingService.getPostingAccounts(),
  });
}

export const paymentMethods: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'نقدي' },
  { value: 'bank_transfer', label: 'تحويل بنكي' },
  { value: 'check', label: 'شيك' },
  { value: 'credit_card', label: 'بطاقة ائتمان' },
  { value: 'online', label: 'أونلاين' },
  { value: 'other', label: 'أخرى' },
];

export const paymentDirections: { value: PaymentDirection; label: string }[] = [
  { value: 'payable', label: 'مستحقة الدفع (للموردين)' },
  { value: 'receivable', label: 'مستحقة القبض (من العملاء)' },
];
