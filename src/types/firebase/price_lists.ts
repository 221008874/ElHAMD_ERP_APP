import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export interface PriceListEntry extends Timestamps {
  id: string;
  customerId: string; // or '*' for default
  productId: string;
  unitPrice: number;
  currency?: string;
  effectiveFrom?: Timestamp;
  effectiveTo?: Timestamp;
  isActive: boolean;
}

export interface PriceListEntryCreate {
  customerId: string;
  productId: string;
  unitPrice: number;
  currency?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
}
