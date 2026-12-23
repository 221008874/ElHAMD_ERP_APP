import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { BaseEntityService } from '../services/BaseEntityService';
import type { PaginatedResult } from '../services/BaseService';
import { useDebouncedValue } from './useDebouncedValue';

export interface EntityListParams {
  search?: string;
  /**
   * Which field the prefix search targets. The list service's own search field
   * is the default; a page whose records are found by number as often as by
   * name (products: code) can ask for another one.
   */
  searchField?: string;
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

/**
 * A base entity service that MAY expose the audited status change
 * (`MasterDataService.setActive`). Optional so the same hook factory still
 * serves services without a status field.
 */
export type ActivatableEntityService<T extends { id: string }> = BaseEntityService<T> & {
  setActive?: (id: string, isActive: boolean, userId: string, userEmail: string) => Promise<void>;
};

export function makeEntityHooks<T extends { id: string }>(
  service: ActivatableEntityService<T>,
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
    // A range filter and the ordering must be on the SAME field, so the chosen
    // search field is the order field unless the entity declares its own.
    const effectiveSearchField = queryParams.searchField ?? searchField;
    return useQuery({
      queryKey: [...LIST_KEY, queryParams],
      queryFn: async (): Promise<EntityListResult<T>> => {
        const result: PaginatedResult<T> = await service.listActive({
          search: queryParams.search,
          cursor: queryParams.cursor,
          pageSize: queryParams.pageSize ?? 20,
          searchField: effectiveSearchField,
          orderByField: orderByField ?? effectiveSearchField,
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

  /**
   * Activate/deactivate. Only meaningful for entities exposing `setActive`
   * (master data); the mutation refuses clearly for the rest rather than
   * writing a field the document does not have.
   */
  function useSetActive() {
    const queryClient = useQueryClient();
    return useMutation({
      mutationFn: async (input: { id: string; isActive: boolean; userId: string; userEmail: string }) => {
        if (!service.setActive) {
          throw new Error('هذا السجل لا يدعم تغيير حالة التفعيل');
        }
        return service.setActive(input.id, input.isActive, input.userId, input.userEmail);
      },
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: [queryKey] });
      },
    });
  }

  return { useList, useById, useCreate, useUpdate, useDelete, useSetActive };
}
