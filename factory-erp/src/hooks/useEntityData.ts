import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { BaseEntityService } from '../services/BaseEntityService';
import type { PaginatedResult } from '../services/BaseService';

export interface EntityListParams {
  search?: string;
  cursor?: unknown;
  pageSize?: number;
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
) {
  const LIST_KEY = [queryKey, 'list'] as const;

  function useList(params: EntityListParams = {}) {
    return useQuery({
      queryKey: [...LIST_KEY, params],
      queryFn: async (): Promise<EntityListResult<T>> => {
        const result: PaginatedResult<T> = await service.listActive({
          search: params.search,
          cursor: params.cursor,
          pageSize: params.pageSize ?? 20,
          searchField,
        });
        return result as EntityListResult<T>;
      },
      placeholderData: (prev) => prev,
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
