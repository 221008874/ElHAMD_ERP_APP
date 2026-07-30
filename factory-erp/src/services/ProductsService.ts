import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import type { PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Product } from '../types/firebase/products';

export class ProductsService extends BaseEntityService<Product> {
  private static instance: ProductsService;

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
}

export const productsService = ProductsService.getInstance();
