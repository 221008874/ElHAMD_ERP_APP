import { where } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Supplier } from '../types/firebase/suppliers';

export class SuppliersService extends BaseEntityService<Supplier> {
  private static instance: SuppliersService;

  private constructor() {
    super(COLLECTIONS.SUPPLIERS);
  }

  static getInstance(): SuppliersService {
    if (!SuppliersService.instance) {
      SuppliersService.instance = new SuppliersService();
    }
    return SuppliersService.instance;
  }

  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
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
