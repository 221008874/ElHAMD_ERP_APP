import { makeEntityHooks } from './useEntityData';
import { categoriesService } from '../services/CategoriesService';
import type { Category } from '../types/firebase/categories';

export const { useList: useCategoryList, useById: useCategory, useCreate: useCreateCategory, useUpdate: useUpdateCategory, useDelete: useDeleteCategory } = makeEntityHooks<Category>(categoriesService, 'categories');
