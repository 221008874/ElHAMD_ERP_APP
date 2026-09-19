import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bankReconciliationService } from '../../../services/BankReconciliationService';
import type { BankStatementCreate } from '../../../types/firebase/bank_statements';
import { useToast } from '../../../components/feedback/toast/Toast';

export function useBankStatements() {
  return useQuery({
    queryKey: ['bankStatements'],
    queryFn: () => bankReconciliationService.listStatements(),
  });
}

export function useBankTransactions(statementId: string | null) {
  return useQuery({
    queryKey: ['bankTransactions', statementId],
    queryFn: () => bankReconciliationService.getTransactions(statementId as string),
    enabled: !!statementId,
  });
}

export function useUnmatchedBankTransactions(bankAccountId?: string) {
  return useQuery({
    queryKey: ['bankTransactions', 'unmatched', bankAccountId ?? 'all'],
    queryFn: () => bankReconciliationService.getUnmatchedTransactions(bankAccountId),
  });
}

export function useImportStatement() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ data, importedBy }: { data: BankStatementCreate; importedBy: string }) =>
      bankReconciliationService.importStatement(data, importedBy),
    onSuccess: (stmt) => {
      qc.invalidateQueries({ queryKey: ['bankStatements'] });
      qc.invalidateQueries({ queryKey: ['bankTransactions'] });
      toast({ type: 'success', title: 'تم الاستيراد', description: `تم استيراد كشف البنك ${stmt.statementNumber}.` });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل استيراد كشف البنك' });
    },
  });
}

export function useMatchBankTransaction() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ bankTransactionId, paymentId }: { bankTransactionId: string; paymentId: string }) =>
      bankReconciliationService.matchTransaction(bankTransactionId, paymentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bankTransactions'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
      toast({ type: 'success', title: 'تم المطابقة', description: 'تمت مطابقة الحركة البنكية مع السداد.' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت المطابقة' });
    },
  });
}

export function useUnmatchBankTransaction() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (bankTransactionId: string) => bankReconciliationService.unmatchTransaction(bankTransactionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bankTransactions'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
      toast({ type: 'success', title: 'تم فك المطابقة', description: 'أُعيدت الحركة والسداد لحالتهما قبل المطابقة.' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل فك المطابقة' });
    },
  });
}

export function useReconcileBankTransaction() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ bankTransactionId, reconciledBy }: { bankTransactionId: string; reconciledBy: string }) =>
      bankReconciliationService.reconcileTransaction(bankTransactionId, reconciledBy),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bankTransactions'] });
      toast({ type: 'success', title: 'تم التسوية', description: 'اعتُبرت الحركة بنكية مسوّاة نهائياً.' });
    },
    onError: (e) => {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت التسوية' });
    },
  });
}
