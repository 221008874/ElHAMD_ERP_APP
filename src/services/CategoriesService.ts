import { Permissions } from '../constants/permissions';
import { MasterDataService, requireActiveReference } from './MasterDataService';
import { COLLECTIONS } from '../constants/collections';
import type { Category } from '../types/firebase/categories';
import {
  REFERENCE_PICKER_MAX_LIMIT,
  REFERENCE_PICKER_PAGE_LIMIT,
  type ReferencePickerPage,
} from './referencePicker';
import type { TransactionContext } from './TransactionContext';

/**
 * Aliases kept so the existing category-picker call sites and guard rules keep
 * their names. The category picker read itself is `MasterDataService.listForPicker`,
 * shared with every other master-data reference picker.
 */
export const CATEGORY_PICKER_PAGE_LIMIT = REFERENCE_PICKER_PAGE_LIMIT;
export const CATEGORY_PICKER_MAX_LIMIT = REFERENCE_PICKER_MAX_LIMIT;
export type CategoryPickerPage = ReferencePickerPage<Category>;

export class CategoriesService extends MasterDataService<Category> {
  private static instance: CategoriesService;
  protected readonly entityLabel = 'Category';
  protected readonly writePermission = Permissions.CATEGORIES_WRITE;
  private constructor() {
    super(COLLECTIONS.CATEGORIES);
  }

  static getInstance(): CategoriesService {
    if (!CategoriesService.instance) {
      CategoriesService.instance = new CategoriesService();
    }
    return CategoriesService.instance;
  }

  protected override async validateCreateData(
    data: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    if (data.parentId !== undefined) {
      await requireActiveReference(ctx, COLLECTIONS.CATEGORIES, data.parentId, 'Category');
    }
  }

  protected override async validateUpdateData(
    id: string,
    before: Category,
    after: Category,
    incoming: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    if (Object.prototype.hasOwnProperty.call(incoming, 'parentId') && incoming.parentId !== before.parentId) {
      throw new Error(`Category parent cannot be changed: ${id}`);
    }
    if (after.parentId !== undefined) {
      await requireActiveReference(ctx, COLLECTIONS.CATEGORIES, after.parentId, 'Category');
    }
  }
}

export const categoriesService = CategoriesService.getInstance();
