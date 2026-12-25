import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export interface SupplierPrice extends Timestamps {
  id: string;
  supplierId: string;
  supplierName?: string;
  productId: string;
  productCode?: string;
  productName?: string;
  unitPrice: number;
  currency?: string;
  effectiveFrom?: Timestamp;
  effectiveTo?: Timestamp;
  isActive: boolean;
  sourceRfqId?: string;
  notes?: string;
}

export interface SupplierPriceCreate {
  supplierId: string;
  productId: string;
  unitPrice: number;
  currency?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  sourceRfqId?: string;
  notes?: string;
}
