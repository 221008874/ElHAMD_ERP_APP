import { BaseEntityService } from './BaseEntityService';
import { COLLECTIONS } from '../constants/collections';
import type { Category } from '../types/firebase/categories';

export class CategoriesService extends BaseEntityService<Category> {
  private static instance: CategoriesService;

  private constructor() {
    super(COLLECTIONS.CATEGORIES);
  }

  static getInstance(): CategoriesService {
    if (!CategoriesService.instance) {
      CategoriesService.instance = new CategoriesService();
    }
    return CategoriesService.instance;
  }
}

export const categoriesService = CategoriesService.getInstance();
