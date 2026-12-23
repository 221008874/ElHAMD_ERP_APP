import { useQuery } from '@tanstack/react-query';
import { makeEntityHooks } from './useEntityData';
import { useDebouncedValue } from './useDebouncedValue';
import {
  categoriesService,
  CATEGORY_PICKER_MAX_LIMIT,
  CATEGORY_PICKER_PAGE_LIMIT,
  type CategoryPickerPage,
} from '../services/CategoriesService';
import type { Category } from '../types/firebase/categories';

export const { useList: useCategoryList, useById: useCategory, useCreate: useCreateCategory, useUpdate: useUpdateCategory, useDelete: useDeleteCategory, useSetActive: useSetCategoryActive } = makeEntityHooks<Category>(categoriesService, 'categories');

export interface CategoryOptionsParams {
  search?: string;
  pageSize?: number;
  enabled?: boolean;
}

export function useCategoryOptions(params: CategoryOptionsParams = {}) {
  const search = useDebouncedValue(params.search ?? '', 300);
  const pageSize = Math.min(params.pageSize ?? CATEGORY_PICKER_PAGE_LIMIT, CATEGORY_PICKER_MAX_LIMIT);
  return useQuery<CategoryPickerPage>({
    queryKey: ['categories', 'options', { search, pageSize }],
    queryFn: () => categoriesService.listForPicker({ search, limit: pageSize }),
    enabled: params.enabled ?? true,
    placeholderData: (prev) => prev,
    staleTime: 5 * 60 * 1000,
  });
}
