import { Permissions } from '../constants/permissions';
import { where } from 'firebase/firestore';
import { CodedMasterDataService } from './MasterDataService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Customer } from '../types/firebase/customers';
import { AuthorizationService } from './AuthorizationService';

export class CustomersService extends CodedMasterDataService<Customer> {
  private static instance: CustomersService;
  protected readonly entityLabel = 'Customer';
  protected readonly writePermission = Permissions.CUSTOMERS_WRITE;  protected readonly codeLabel = 'Customer';

  private constructor() {
    super(COLLECTIONS.CUSTOMERS);
  }

  static getInstance(): CustomersService {
    if (!CustomersService.instance) {
      CustomersService.instance = new CustomersService();
    }
    return CustomersService.instance;
  }

  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.CUSTOMERS_WRITE);
    const customer = await this.getById(id);
    if (!customer) throw new Error('العميل غير موجود');
    const orders = new BaseService(COLLECTIONS.SALES_ORDERS) as unknown as BaseService<{ id: string; customerId: string; status: string }>;
    const openOrders = await orders.query({ constraints: [where('customerId', '==', id), where('status', 'in', ['pending', 'approved', 'partially_delivered'])], limitCount: 1 });
    if (openOrders.length > 0) throw new Error(`لا يمكن حذف العميل "${customer.name}" لأنه مرتبط بطلبات مبيعات مفتوحة`);
    const invoices = new BaseService(COLLECTIONS.CUSTOMER_INVOICES) as unknown as BaseService<{ id: string; customerId: string; status: string }>;
    const openInv = await invoices.query({ constraints: [where('customerId', '==', id), where('status', 'in', ['draft', 'posted', 'partially_paid'])], limitCount: 1 });
    if (openInv.length > 0) throw new Error(`لا يمكن حذف العميل "${customer.name}" لأنه مرتبط بفواتير عملاء مفتوحة`);
    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const customersService = CustomersService.getInstance();
