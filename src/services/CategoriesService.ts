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

  /** A child cannot be reactivated while its parent category is inactive. */
  protected override async validateActiveChange(
    _id: string,
    _before: Category,
    after: Category,
    ctx: TransactionContext,
  ): Promise<void> {
    if (!after.isActive || after.parentId === undefined) return;
    await requireActiveReference(ctx, COLLECTIONS.CATEGORIES, after.parentId, 'Category');
  }

  /**
   * Refuse the soft-delete while the category is still referenced.
   *
   * A category is the parent of products and of other categories. Deleting it
   * left those documents pointing at a row that no longer resolves (the
   * product's own guard only runs on its NEXT edit), and every screen that
   * joins the category name then showed a bare id. Mirrors the
   * `ProductsService` / `WarehousesService` usage guards.
   */
  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    const category = await this.getById(id);
    if (!category) throw new Error('الفئة غير موجودة');

    await this.assertNotReferencedBy(
      COLLECTIONS.PRODUCTS,
      'categoryId',
      id,
      `لا يمكن حذف الفئة "${category.name}" لأنها مستخدمة في منتجات`,
    );
    await this.assertNotReferencedBy(
      COLLECTIONS.CATEGORIES,
      'parentId',
      id,
      `لا يمكن حذف الفئة "${category.name}" لأنها تحتوي فئات فرعية`,
    );

    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const categoriesService = CategoriesService.getInstance();
