import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from './useDebouncedValue';
import { costCenterService } from '../services/CostCenterService';
import { REFERENCE_PICKER_MAX_LIMIT } from '../services/referencePicker';

/**
 * Cost centres are a small reference list that only ever feeds a dropdown, so
 * the hook reads ONE bounded page of selectable rows instead of downloading the
 * whole collection and slicing it in the browser. `COST_CENTER_PAGE_SIZE` caps
 * the read; `hasMore` tells the caller the list was truncated so it can say so
 * rather than pretending the list is complete.
 *
 * The read shape (single-field `name` orderBy / range) is owned by
 * `CostCenterService.listForPicker` and is served by Firestore's automatic
 * single-field index — `cost_centers` has no deployed composite, which is why
 * the previous `where('isActive','==',true) + orderBy('name')` read failed and
 * every cost-centre dropdown came back empty.
 */
export const COST_CENTER_PAGE_SIZE = REFERENCE_PICKER_MAX_LIMIT;

export function useCostCenterList(params: { pageSize?: number; search?: string } = {}) {
  const pageSize = Math.min(params.pageSize ?? COST_CENTER_PAGE_SIZE, COST_CENTER_PAGE_SIZE);
  const search = useDebouncedValue(params.search ?? '', 300);
  return useQuery({
    queryKey: ['costCenters', 'list', pageSize, search],
    queryFn: () => costCenterService.listForPicker({ search, limit: pageSize }),
    placeholderData: (prev) => prev,
    staleTime: 5 * 60 * 1000,
  });
}
