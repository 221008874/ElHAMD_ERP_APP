import { Permissions } from '../constants/permissions';
import { where } from 'firebase/firestore';
import { CodedMasterDataService } from './MasterDataService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import {
  canonicalSupplierPaymentTerms,
  type Supplier,
} from '../types/firebase/suppliers';
import { AuthorizationService } from './AuthorizationService';

function normalizePaymentTermsData(data: Record<string, unknown>): Record<string, unknown> {
  if (!Object.prototype.hasOwnProperty.call(data, 'paymentTerms')) return data;
  const normalized = { ...data };
  const paymentTerms = canonicalSupplierPaymentTerms(data.paymentTerms);
  if (paymentTerms) normalized.paymentTerms = paymentTerms;
  else delete normalized.paymentTerms;
  return normalized;
}

export class SuppliersService extends CodedMasterDataService<Supplier> {
  private static instance: SuppliersService;
  protected readonly entityLabel = 'Supplier';
  protected readonly writePermission = Permissions.SUPPLIERS_WRITE;  protected readonly codeLabel = 'Supplier';

  private constructor() {
    super(COLLECTIONS.SUPPLIERS);
  }

  static getInstance(): SuppliersService {
    if (!SuppliersService.instance) {
      SuppliersService.instance = new SuppliersService();
    }
    return SuppliersService.instance;
  }

  override async createWithAudit(
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<Supplier> {
    return super.createWithAudit(normalizePaymentTermsData(data), userId, userEmail);
  }

  override async updateWithAudit(
    id: string,
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    return super.updateWithAudit(id, normalizePaymentTermsData(data), userId, userEmail);
  }

  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SUPPLIERS_WRITE);
    const supplier = await this.getById(id);
    if (!supplier) throw new Error('المورد غير موجود');
    const pos = new BaseService(COLLECTIONS.PURCHASE_ORDERS) as unknown as BaseService<{ id: string; supplierId: string; status: string }>;
    const openPos = await pos.query({ constraints: [where('supplierId', '==', id), where('status', 'in', ['draft', 'approved', 'sent', 'partially_received'])], limitCount: 1 });
    if (openPos.length > 0) throw new Error(`لا يمكن حذف المورد "${supplier.name}" لأنه مرتبط بأوامر شراء مفتوحة`);
    const invoices = new BaseService(COLLECTIONS.SUPPLIER_INVOICES) as unknown as BaseService<{ id: string; supplierId: string; status: string }>;
    const openInv = await invoices.query({ constraints: [where('supplierId', '==', id), where('status', 'in', ['draft', 'matched', 'posted', 'partially_paid'])], limitCount: 1 });
    if (openInv.length > 0) throw new Error(`لا يمكن حذف المورد "${supplier.name}" لأنه مرتبط بفواتير موردين مفتوحة`);
    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

export const suppliersService = SuppliersService.getInstance();
