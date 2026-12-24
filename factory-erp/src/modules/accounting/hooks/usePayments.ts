import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { paymentService } from '../../../services/PaymentService';
import { invoiceService } from '../../../services/InvoiceService';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import { procurementService } from '../../../services/ProcurementService';
import { salesService } from '../../../services/SalesService';
import { accountingService } from '../../../services/AccountingService';
import { useAuthStore } from '../../../stores/authStore';
import type { PaymentListParams, PaymentMethod, PaymentDirection } from '../../../types/firebase/payments';
import { tryToMillis, type DateLike } from '../../../services/dateCompatibility';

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

/**
 * Posting a payment is a Firestore transaction with no server-side deadline the
 * client can influence, and `postPayment` takes neither an AbortSignal nor a
 * timeout — Firestore does not accept one, so `AbortSignal.timeout` around the
 * call would be inert. The only way to bound the wait is to stop AWAITING it.
 *
 * WHY THAT IS NOT SIMPLY "THROW A TIMEOUT ERROR": the transaction may still
 * commit after the UI stops waiting. The payment, its journal entry, the invoice
 * allocations and the balance cache can all land with nobody watching. So the
 * outcome is genuinely UNKNOWN, not failed, and the caller must not offer a
 * plain retry: a blind retry can double-allocate the same invoice and post a
 * second journal entry for one payment.
 *
 * The underlying promise is intentionally NOT aborted and its rejection is
 * swallowed, because an unhandled rejection from a detached promise would
 * surface as an unhandledrejection and, in dev, could be mistaken for a real
 * failure. `discardLateOutcome` is a no-op sink used for that.
 */
export const PAYMENT_POST_TIMEOUT_MS = 20_000;

export class PaymentOutcomeUnknownError extends Error {
  /** Distinguishes "we stopped waiting" from "the operation failed". */
  readonly outcomeUnknown = true;
  constructor(ms: number) {
    super(
      `Payment posting did not respond within ${Math.round(ms / 1000)}s. ` +
        'It may still complete. Check payment history before retrying.',
    );
    this.name = 'PaymentOutcomeUnknownError';
  }
}

/** Swallow a detached promise's late settle so it cannot become unhandled. */
function discardLateOutcome(p: Promise<unknown>): void {
  p.then(undefined, () => undefined);
}

/**
 * Await `work`, but give up waiting after `ms`.
 *
 * Rejects with {@link PaymentOutcomeUnknownError} on timeout; the work itself is
 * left running and its result discarded.
 */
export async function withUnknownOutcomeTimeout<T>(
  work: Promise<T>,
  ms: number = PAYMENT_POST_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new PaymentOutcomeUnknownError(ms)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    // Only meaningful on the timeout branch; on the happy path the caller already
    // owns `work`. Detaching here keeps a late rejection from surfacing.
    discardLateOutcome(work);
  }
}

export function usePostPayment() {
  const qc = useQueryClient();
  const actor = useActor();
  return useMutation({
    mutationFn: (id: string) =>
      withUnknownOutcomeTimeout(
        paymentService.postPayment(id, actor.userId, actor.userEmail),
      ),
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
  invoiceDate: DateLike;
  dueDate: DateLike | null;
  total: number;
  exchangeRate: number | null;
}

const OUTSTANDING = ['posted', 'partially_paid'] as const;

/**
 * Pages through a paged list up to a hard cap.
 *
 * The allocation picker used to read exactly ONE page of 100 invoices, so an
 * invoice older than that could never be paid. Reading every page unbounded
 * would blow the read budget on a large ledger, so the cap stays explicit and
 * `truncated` keeps the UI honest when it is hit.
 */
const MAX_INVOICE_PAGES = 5;
async function collectAllPages<T>(
  fetchPage: (cursor?: unknown) => Promise<{ data: T[]; hasMore: boolean; nextCursor?: unknown }>,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  let cursor: unknown;
  for (let page = 0; page < MAX_INVOICE_PAGES; page += 1) {
    const result = await fetchPage(cursor);
    rows.push(...result.data);
    if (!result.hasMore) return { rows, truncated: false };
    cursor = result.nextCursor;
    if (cursor == null) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export function useInvoicesForPayment(direction: PaymentDirection) {
  return useQuery({
    queryKey: ['invoices', 'forPayment', direction],
    queryFn: async (): Promise<{ invoices: OutstandingInvoice[]; truncated: boolean }> => {
      if (direction === 'receivable') {
        const { rows, truncated } = await collectAllPages((cursor) =>
          customerInvoiceService.listInvoices({ pageSize: 100, cursor }));
        const invoices = rows
          .filter(i => i.balance > 0.005 && (OUTSTANDING as readonly string[]).includes(i.status))
          .map(i => ({
            id: i.id,
            invoiceNumber: i.invoiceNumber,
            refNumber: i.invoiceNumber,
            counterpartyId: i.customerId,
            counterpartyName: i.customerName,
            balance: i.balance,
            currency: i.currency,
            invoiceDate: i.invoiceDate,
            dueDate: i.dueDate,
            total: i.total,
            exchangeRate: i.exchangeRate ?? null,
          }));
        invoices.sort((a, b) => {
          const aMs = tryToMillis(a.dueDate);
          const bMs = tryToMillis(b.dueDate);
          if (aMs === null && bMs === null) return 0;
          if (aMs === null) return 1;
          if (bMs === null) return -1;
          return aMs - bMs;
        });
        return {
          invoices,
          truncated,
        };
      }
      const { rows, truncated } = await collectAllPages((cursor) =>
        invoiceService.listInvoices({ pageSize: 100, cursor }));
      const invoices = rows
        .filter(i => i.balance > 0.005 && (OUTSTANDING as readonly string[]).includes(i.status))
        .map(i => ({
          id: i.id,
          invoiceNumber: i.invoiceNumber,
          refNumber: i.supplierInvoiceNumber || i.invoiceNumber,
          counterpartyId: i.supplierId,
          counterpartyName: i.supplierName,
          balance: i.balance,
          currency: i.currency,
          invoiceDate: i.invoiceDate,
          dueDate: i.dueDate,
          total: i.total,
          exchangeRate: i.exchangeRate ?? null,
        }));
      invoices.sort((a, b) => {
        const aMs = tryToMillis(a.dueDate);
        const bMs = tryToMillis(b.dueDate);
        if (aMs === null && bMs === null) return 0;
        if (aMs === null) return 1;
        if (bMs === null) return -1;
        return aMs - bMs;
      });
      return {
        invoices,
        truncated,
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
