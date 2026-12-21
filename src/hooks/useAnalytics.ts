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

const KPI_REFETCH_MS = 5 * 60 * 1000;

export function useFactoryKpis() {
  return useQuery<FactoryKpis>({
    queryKey: [QUERY_KEY, 'factory-kpis'],
    queryFn: () => analyticsService.getFactoryKpis(),
    staleTime: 2 * 60 * 1000,
    // `refetchInterval` as a fixed number is NOT gated on the error state — the
    // timer keeps firing whatever the outcome. So a `permission-denied` on the
    // KPI read re-raised the global `QueryCache.onError` toast every 5 minutes
    // for as long as the tab stayed focused: a laptop left open on the dashboard
    // all day toasts all day, and the duplicate-suppression window (4s) could
    // never help because each poll landed long after the previous toast expired.
    // This is the same shape as the NotificationBell bug — a persistent
    // condition with no backoff.
    //
    // Returning `false` stops the interval once the query is in error. The page
    // already renders the reason inline with its own retry button, so the user
    // keeps a way forward; they just stop being re-notified about a condition
    // they have already been told about. A successful fetch resumes polling.
    refetchInterval: (query) => (query.state.status === 'error' ? false : KPI_REFETCH_MS),
    retry: (failureCount, error) => !isPermanentKpiError(error) && failureCount < 2,
  });
}
