import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type TaxCodeType = 'vat' | 'gst' | 'sales_tax' | 'withholding' | 'other';

export interface TaxCode extends Timestamps {
  id: string;
  code: string; // e.g. VAT15, WHT5
  name: string;
  type: TaxCodeType;
  /** Rate as decimal, e.g. 0.15 for 15% */
  rate: number;
  /** Inclusive period; null means open-ended */
  effectiveFrom?: Timestamp;
  effectiveTo?: Timestamp;
  isActive: boolean;
  notes?: string;
}

export interface TaxCodeCreate {
  code: string;
  name: string;
  type: TaxCodeType;
  rate: number;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  notes?: string;
}

export interface TaxCodeUpdate {
  name?: string;
  type?: TaxCodeType;
  rate?: number;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  isActive?: boolean;
  notes?: string;
}
