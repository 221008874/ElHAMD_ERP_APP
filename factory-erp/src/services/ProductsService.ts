import { Permissions } from '../constants/permissions';
import { where, type QueryConstraint } from 'firebase/firestore';
import { CodedMasterDataService, requireActiveReference } from './MasterDataService';
import { isSelectableReference } from './referencePicker';
import type { PaginatedResult } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Product } from '../types/firebase/products';
import { BaseService } from './BaseService';
import { ProductionService } from './ProductionService';
import { OPEN_PO_STATUSES, OPEN_SALES_ORDER_STATUSES } from './openOrderStatuses';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { Bom } from '../types/firebase/boms';
import type { SerialNumber } from '../types/firebase/serial_numbers';
import type { SalesOrder } from '../types/firebase/sales_orders';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { ProductionOrder } from '../types/firebase/production_orders';
import type { TransactionContext } from './TransactionContext';
import { AuthorizationService } from './AuthorizationService';

export class ProductsService extends CodedMasterDataService<Product> {
  private static instance: ProductsService;
  protected readonly entityLabel = 'Product';
  protected readonly writePermission = Permissions.PRODUCTS_WRITE;  protected readonly codeLabel = 'Product';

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

  protected override async validateCreateData(
    data: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    await requireActiveReference(ctx, COLLECTIONS.CATEGORIES, data.categoryId, 'Category');
  }

  protected override async validateUpdateData(
    _id: string,
    _before: Product,
    after: Product,
    _incoming: Record<string, unknown>,
    ctx: TransactionContext,
  ): Promise<void> {
    await requireActiveReference(ctx, COLLECTIONS.CATEGORIES, after.categoryId, 'Category');
  }

  /**
   * One bounded, ordered page of selectable products.
   *
   * `isActive` is dropped in the browser rather than filtered server-side: the
   * `isActive` equality would need an `(isActive, deletedAt, name)` composite
   * that has never been deployed and failed the read outright, leaving every
   * product dropdown empty. The shapes below are the deployed ones —
   * `products(deletedAt, name)` and `products(deletedAt, categoryId, name)`.
   * See `./referencePicker` and `docs/FIRESTORE-INDEXES.md`.
   */
  async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    categoryId?: string;
    includeInactive?: boolean;
  }): Promise<PaginatedResult<Product>> {
    // Written out literally (rather than via referencePickerConstraints) so the
    // index guard can read the real shape straight from this method.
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
    const page = await this.queryPaginated({
      constraints,
      orderByField: 'name',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
    if (options?.includeInactive) return page;
    return { ...page, data: page.data.filter(isSelectableReference) };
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
    await AuthorizationService.requirePermission(Permissions.PRODUCTS_WRITE);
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

    // Open transactional references — versioning/effective dates matter, so
    // changing master data must not strand open documents.
    //
    // Each list is owned by the service that WRITES those statuses. The sales
    // and purchase guards used to hand-spell their own copies, which is the
    // drift the production-order guard below documents having suffered twice.
    const salesOrders = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    const openSales = await salesOrders.query({
      constraints: [where('status', 'in', [...OPEN_SALES_ORDER_STATUSES])],
    });
    if (openSales.some((o) => o.items?.some((i) => i.productId === id))) {
      throw new Error(`لا يمكن حذف المنتج "${product.code} - ${product.name}" لأنه مرتبط بطلبات مبيعات مفتوحة`);
    }

    const purchaseOrders = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
    const openPos = await purchaseOrders.query({
      constraints: [where('status', 'in', [...OPEN_PO_STATUSES])],
    });
    if (openPos.some((o) => o.items?.some((i) => i.productId === id))) {
      throw new Error(`لا يمكن حذف المنتج "${product.code} - ${product.name}" لأنه مرتبط بأوامر شراء مفتوحة`);
    }

    const productionOrders = new BaseService<ProductionOrder>(COLLECTIONS.PRODUCTION_ORDERS);
    // `ProductionService.OPEN_ORDER_STATUSES` is the canonical "every
    // non-terminal production-order status" list. This guard used to spell out
    // its own set and got it wrong twice: it listed 'in_progress', which is not a
    // member of `OrderStatus` and is never written to `production_orders` (it
    // belongs to `production_stages` / `maintenance_work_orders`), and it omitted
    // the two statuses production actually writes while an order is in flight,
    // 'processing' and 'partially_completed'. The result was a delete guard that
    // silently never fired for in-flight production.
    const openProd = await productionOrders.query({
      constraints: [where('status', 'in', [...ProductionService.OPEN_ORDER_STATUSES])],
    });
    if (openProd.some((o) => o.productId === id)) {
      throw new Error(`لا يمكن حذف المنتج "${product.code} - ${product.name}" لأنه مرتبط بأوامر إنتاج مفتوحة`);
    }

    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const productsService = ProductsService.getInstance();
