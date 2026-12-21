import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { BaseEntityService } from '../services/BaseEntityService';
import type { PaginatedResult } from '../services/BaseService';
import { useDebouncedValue } from './useDebouncedValue';

export interface EntityListParams {
  search?: string;
  cursor?: unknown;
  pageSize?: number;
  includeInactive?: boolean;
  // PHASE 5: opt-in soft-delete visibility. Deliberately separate from
  // includeInactive, because the two flags answer different questions (the
  // `isActive` switch vs the soft delete). Conflating them is what let a
  // soft-deleted account render as an ordinary deactivated one.
  includeDeleted?: boolean;
  enabled?: boolean;
}

export interface EntityListResult<T> {
  data: T[];
  hasMore: boolean;
  lastCursor?: unknown;
  totalCount?: number;
}

export function makeEntityHooks<T extends { id: string }>(
  service: BaseEntityService<T>,
  queryKey: string,
  searchField = 'name',
  // Sort field for list queries. Defaults to the search field: sorting by a
  // field the documents don't have (e.g. 'name' on users, which use
  // displayName) builds a query no composite index can serve, so the list
  // silently fails and every dropdown fed by it renders empty.
  orderByField?: string,
) {
  const LIST_KEY = [queryKey, 'list'] as const;

  function useList(params: EntityListParams = {}) {
    const debouncedSearch = useDebouncedValue(params.search, 300);
    const enabled = params.enabled ?? true;
    const queryParams: EntityListParams = { ...params, search: debouncedSearch };
    return useQuery({
      queryKey: [...LIST_KEY, queryParams],
      queryFn: async (): Promise<EntityListResult<T>> => {
        const result: PaginatedResult<T> = await service.listActive({
          search: queryParams.search,
          cursor: queryParams.cursor,
          pageSize: queryParams.pageSize ?? 20,
          searchField,
          orderByField: orderByField ?? searchField,
          includeInactive: queryParams.includeInactive,
          includeDeleted: queryParams.includeDeleted,
        });
        return result as EntityListResult<T>;
      },
      enabled,
      placeholderData: (prev) => prev,
      staleTime: 5 * 60 * 1000, // 5 minutes
    });
  }

  function useById(id: string | null) {
    return useQuery({
      queryKey: [queryKey, id],
      queryFn: () => service.getById(id!),
      enabled: !!id,
    });
  }

  function useCreate() {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: (input: { values: Record<string, unknown>; userId: string; userEmail: string }) =>
        service.createWithAudit(input.values, input.userId, input.userEmail),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: [queryKey] });
      },
    });
  }

  function useUpdate() {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: (input: { id: string; values: Record<string, unknown>; userId: string; userEmail: string }) =>
        service.updateWithAudit(input.id, input.values, input.userId, input.userEmail),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: [queryKey] });
      },
    });
  }

  function useDelete() {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: (input: { id: string; userId: string; userEmail: string }) =>
        service.softDeleteWithAudit(input.id, input.userId, input.userEmail),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: [queryKey] });
      },
    });
  }

  return { useList, useById, useCreate, useUpdate, useDelete };
}
