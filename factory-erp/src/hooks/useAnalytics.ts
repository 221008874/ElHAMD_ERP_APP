import { useQuery } from '@tanstack/react-query';
import { analyticsService } from '../services/AnalyticsService';
import type { FactoryKpis } from '../services/AnalyticsService';

const QUERY_KEY = 'analytics';

export function useFactoryKpis() {
  return useQuery<FactoryKpis>({
    queryKey: [QUERY_KEY, 'factory-kpis'],
    queryFn: () => analyticsService.getFactoryKpis(),
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });
}
