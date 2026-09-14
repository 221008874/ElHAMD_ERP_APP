import { useQuery } from '@tanstack/react-query';
import { costCenterService } from '../services/CostCenterService';

export function useCostCenterList(params: { pageSize?: number } = {}) {
  return useQuery({
    queryKey: ['costCenters', 'list', params.pageSize ?? 200],
    queryFn: async () => {
      const all = await costCenterService.getAll();
      const data = (params.pageSize ? all.slice(0, params.pageSize) : all) ?? [];
      return { data };
    },
    placeholderData: (prev) => prev,
    staleTime: 5 * 60 * 1000,
  });
}
