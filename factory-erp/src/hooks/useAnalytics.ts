import { useQuery } from '@tanstack/react-query';
import { analyticsService } from '../services/AnalyticsService';
import type { FactoryKpis } from '../services/AnalyticsService';

const QUERY_KEY = 'analytics';

/**
 * Firebase error codes that can never succeed on retry. Retrying the default
 * three times per domain (~18 doomed round-trips for a six-domain dashboard)
 * only delays the error message the user needs to see.
 */
const PERMANENT_ERROR_CODES = [
  'permission-denied',
  'failed-precondition',
  'unauthenticated',
  'invalid-argument',
  'not-found',
];

function errorCode(error: unknown): string {
  return error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : '';
}

export function isPermanentKpiError(error: unknown): boolean {
  const code = errorCode(error);
  return PERMANENT_ERROR_CODES.some((c) => code.includes(c));
}

export function useFactoryKpis() {
  return useQuery<FactoryKpis>({
    queryKey: [QUERY_KEY, 'factory-kpis'],
    queryFn: () => analyticsService.getFactoryKpis(),
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: (failureCount, error) => !isPermanentKpiError(error) && failureCount < 2,
  });
}
