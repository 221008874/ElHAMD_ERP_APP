import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { payrollService } from '../services/PayrollService';
import { accountingSettingsService } from '../services/AccountingService';
import type { PayrollPaymentMethod, PayrollRun } from '../types/firebase/payroll_runs';

/** Runs, newest period first. */
export function usePayrollRuns() {
  return useQuery({
    queryKey: ['payroll', 'runs'],
    queryFn: () => payrollService.listRuns(),
    staleTime: 2 * 60 * 1000,
  });
}

export function usePayrollRun(id: string | null) {
  return useQuery({
    queryKey: ['payroll', 'run', id],
    queryFn: () => payrollService.getById(id!),
    enabled: !!id,
  });
}

export function useAccountingSettings() {
  return useQuery({
    queryKey: ['accounting', 'settings'],
    queryFn: () => accountingSettingsService.getSettings(),
    staleTime: 5 * 60 * 1000,
  });
}

export function useCreatePayrollDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { period: string; payDate: Date; userId: string; userEmail: string; notes?: string }) =>
      payrollService.createDraft(input.period, input.payDate, input.userId, input.userEmail, input.notes),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payroll'] });
    },
  });
}

export function useRecomputePayrollDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { runId: string; userId: string; userEmail: string }) =>
      payrollService.recomputeDraft(input.runId, input.userId, input.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payroll'] });
    },
  });
}

/**
 * Delete a DRAFT run. The service refuses an approved one (its journal entry is
 * already in the ledger), so this never needs a reversal.
 */
export function useDeletePayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { runId: string; userId: string; userEmail: string }) =>
      payrollService.deleteDraftRun(input.runId, input.userId, input.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payroll'] });
    },
  });
}

export function useApprovePayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { runId: string; userId: string; userEmail: string }) =>
      payrollService.approveRun(input.runId, input.userId, input.userEmail),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payroll'] });
      // The run posted a journal entry, so the GL views are now stale.
      qc.invalidateQueries({ queryKey: ['accounting'] });
      qc.invalidateQueries({ queryKey: ['journal'] });
    },
  });
}

/**
 * Settle the payroll payable after approval. Posts the disbursement journal, so
 * the GL views are invalidated together with the run.
 */
export function useSettlePayrollRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      runId: string;
      paymentMethod: PayrollPaymentMethod;
      paymentDate: Date;
      userId: string;
      userEmail: string;
    }) => payrollService.settleRun(
      input.runId,
      input.paymentMethod,
      input.paymentDate,
      input.userId,
      input.userEmail,
    ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payroll'] });
      qc.invalidateQueries({ queryKey: ['accounting'] });
      qc.invalidateQueries({ queryKey: ['journal'] });
    },
  });
}

export function useUpdatePayslip() {  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      runId: string;
      payslipId: string;
      adjustments: { otherDeduction?: number; otherAddition?: number; notes?: string };
      userId: string;
      userEmail: string;
    }) => payrollService.updatePayslipAdjustments(
      input.runId,
      input.payslipId,
      input.adjustments,
      input.userId,
      input.userEmail,
    ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payroll'] });
    },
  });
}

export type { PayrollRun };
