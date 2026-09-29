import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAccountingSettings, useChartOfAccounts } from '../modules/accounting/hooks/useAccounts';
import { fiscalPeriodService } from '../services/FiscalPeriodService';
import {
  FLOW_REQUIREMENTS,
  checkPostingReadiness,
  type PostingFlowKey,
} from '../lib/postingGates';

export interface PostingGateOptions {
  /** Entry/posting date (server uses "now" for GR/delivery/credit/returns). */
  entryDate?: Date | null;
  /** Whether the document carries tax (drives the VAT-account requirement). */
  hasTax?: boolean;
  /** Extra form-selected accounts to existence-check (e.g. payment legs). */
  extraAccounts?: Array<{ id: string | undefined | null; label: string }>;
  /** Extra settings account fields required beyond the flow default. */
  extraRequiredFields?: string[];
}

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Pre-submit posting gate (WI-2): mirrors the server's fail-loud gates
 * (auto-post, required default accounts incl. deleted-account detection,
 * open fiscal period for the entry date) so forms can explain a block
 * before submit instead of after a failed mutation.
 */
export function usePostingGate(flow: PostingFlowKey, options: PostingGateOptions = {}) {
  const entryDate = options.entryDate ?? null;
  const { data: settings, isLoading: settingsLoading } = useAccountingSettings();
  const { data: chart, isLoading: chartLoading } = useChartOfAccounts();
  const dateKey = entryDate ? toDateKey(entryDate) : null;
  const {
    data: openPeriod,
    isLoading: periodLoading,
    isError: periodError,
    refetch: refetchPeriod,
  } = useQuery({
    queryKey: ['posting-gate', 'open-period', dateKey],
    queryFn: () => fiscalPeriodService.getOpenPeriodForDate(entryDate!),
    enabled: entryDate !== null,
    staleTime: 60 * 1000,
  });

  const existingIds = useMemo(() => new Set((chart ?? []).map((a) => a.id)), [chart]);
  const issues = useMemo(() => {
    if (settingsLoading || chartLoading || (entryDate !== null && periodLoading)) return [];
    const req = FLOW_REQUIREMENTS[flow];
    return checkPostingReadiness({
      settings,
      accountExists: (id) => existingIds.has(id),
      requiredFields: [...req.fields, ...(options.extraRequiredFields ?? [])],
      vatField: req.vatField,
      hasTax: options.hasTax,
      extraAccounts: options.extraAccounts,
      // A failed query leaves `openPeriod` undefined, which is indistinguishable
      // from "no open period covers this date" unless the error is carried
      // through — and the second reading is a false business block.
      periodCheckFailed: periodError,
      openPeriodFound: entryDate === null ? null : openPeriod ? true : false,
      entryDate,
    });
  }, [settings, existingIds, flow, options.hasTax, options.extraAccounts, options.extraRequiredFields, openPeriod, entryDate, settingsLoading, chartLoading, periodLoading, periodError]);

  return {
    issues,
    blocked: issues.length > 0,
    loading: settingsLoading || chartLoading || (entryDate !== null && periodLoading),
    /** Re-read the open period, used by the retry affordance on the gate alert. */
    retryPeriodCheck: refetchPeriod,
  };
}
