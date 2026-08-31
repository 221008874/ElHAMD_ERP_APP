import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import type { PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Product } from '../types/firebase/products';
import { BaseService } from './BaseService';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { Bom } from '../types/firebase/boms';
import type { SerialNumber } from '../types/firebase/serial_numbers';

export class ProductsService extends BaseEntityService<Product> {
  private static instance: ProductsService;

  private stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
  private boms = new BaseService<Bom>(COLLECTIONS.BOMS);
  private serialNumbers = new BaseService<SerialNumber>(COLLECTIONS.SERIAL_NUMBERS);

  private constructor() {
    super(COLLECTIONS.PRODUCTS);
  }

  static getInstance(): ProductsService {
    if (!ProductsService.instance) {
      ProductsService.instance = new ProductsService();
    }
    return ProductsService.instance;
  }

  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    categoryId?: string;
  }): Promise<PaginatedResult<Product>> {
    const constraints: QueryConstraint[] = [where('deletedAt', '==', null)];
    if (options?.categoryId) {
      constraints.push(where('categoryId', '==', options.categoryId));
    }
    if (options?.search) {
      constraints.push(
        where('name', '>=', options.search),
        where('name', '<=', options.search + '\uf8ff'),
      );
    }
    return this.queryPaginated({
      constraints,
      orderByField: 'name',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
  }

  async searchByCode(code: string): Promise<Product[]> {
    return this.query({
      constraints: [
        where('deletedAt', '==', null),
        where('code', '>=', code),
        where('code', '<=', code + '\uf8ff'),
      ],
      orderByField: 'code',
      limitCount: 10,
    });
  }

  /**
   * Since attempting to delete a product that's still referenced leaves
   * orphaned stock/serials/BOMs, refuse the soft-delete when references exist.
   */
  override async softDeleteWithAudit(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    const product = await this.getById(id);
    if (!product) throw new Error('المنتج غير موجود');

    const stockLevels = await this.stockLevels.query({
      constraints: [where('productId', '==', id)],
      limitCount: 1,
    });
    if (stockLevels.length > 0) {
      throw new Error(`لا يمكن حذف المنتج "${product.code} - ${product.name}" لأنه مرتبط بأرصدة مخزنية`);
    }

    const serials = await this.serialNumbers.query({
      constraints: [where('productId', '==', id)],
      limitCount: 1,
    });
    if (serials.length > 0) {
      throw new Error(`لا يمكن حذف المنتج "${product.code} - ${product.name}" لأنه مرتبط بأرقام تسلسلية`);
    }

    const boms = await this.boms.query({
      constraints: [where('productId', '==', id)],
      limitCount: 1,
    });
    if (boms.length > 0) {
      throw new Error(`لا يمكن حذف المنتج "${product.code} - ${product.name}" لأنه مرتبط بقوائم مكونات`);
    }

    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const productsService = ProductsService.getInstance();
