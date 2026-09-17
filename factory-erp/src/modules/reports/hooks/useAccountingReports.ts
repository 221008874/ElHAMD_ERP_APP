import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accountingReportService } from '../../../services/AccountingReportService';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
import { fxRevaluationService } from '../../../services/FxRevaluationService';

export function useGeneralLedger(from: Date | null, to: Date | null) {
  return useQuery({
    queryKey: ['report-general-ledger', from?.toISOString(), to?.toISOString()],
    queryFn: () => accountingReportService.getGeneralLedger(from!, to!),
    enabled: !!from && !!to,
    staleTime: 2 * 60_000,
  });
}

export function useTrialBalance(from: Date | null, to: Date | null) {
  return useQuery({
    queryKey: ['report-trial-balance', from?.toISOString(), to?.toISOString()],
    queryFn: () => accountingReportService.getTrialBalance(from!, to!),
    enabled: !!from && !!to,
    staleTime: 2 * 60_000,
  });
}

export function useIncomeStatement(from: Date | null, to: Date | null) {
  return useQuery({
    queryKey: ['report-income-statement', from?.toISOString(), to?.toISOString()],
    queryFn: () => accountingReportService.getIncomeStatement(from!, to!),
    enabled: !!from && !!to,
    staleTime: 2 * 60_000,
  });
}

export function useBalanceSheet(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-balance-sheet', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getBalanceSheet(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useCashFlow(from: Date | null, to: Date | null) {
  return useQuery({
    queryKey: ['report-cash-flow', from?.toISOString(), to?.toISOString()],
    queryFn: () => accountingReportService.getCashFlow(from!, to!),
    enabled: !!from && !!to,
    staleTime: 2 * 60_000,
  });
}

export function useArAging(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-ar-aging', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getArAging(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useApAging(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-ap-aging', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getApAging(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useArAgingDetail(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-ar-aging-detail', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getArAgingDetail(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useApAgingDetail(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-ap-aging-detail', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getApAgingDetail(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useInventoryValuation() {
  return useQuery({
    queryKey: ['report-inventory-valuation'],
    queryFn: () => accountingReportService.getInventoryValuation(),
    staleTime: 2 * 60_000,
  });
}

export function useVatSummary(from: Date | null, to: Date | null) {
  return useQuery({
    queryKey: ['report-vat-summary', from?.toISOString(), to?.toISOString()],
    queryFn: () => accountingReportService.getVatSummary(from!, to!),
    enabled: !!from && !!to,
    staleTime: 2 * 60_000,
  });
}

export function useDunning(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-dunning', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getDunning(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useFxExposure(asOfDate: Date | null) {
  return useQuery({
    queryKey: ['report-fx-exposure', asOfDate?.toISOString()],
    queryFn: () => accountingReportService.getFxExposure(asOfDate!),
    enabled: !!asOfDate,
    staleTime: 2 * 60_000,
  });
}

export function useRecordDunningNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof customerInvoiceService.recordDunningNotice>[0]) =>
      customerInvoiceService.recordDunningNotice(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['report-dunning'] }),
  });
}

export function useFxRevaluation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (asOf: Date) => fxRevaluationService.run(asOf),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['report-fx-exposure'] });
      qc.invalidateQueries({ queryKey: ['report-trial-balance'] });
    },
  });
}
