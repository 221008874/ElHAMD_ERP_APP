import type { Timestamps, Address } from './common';

/** Structured payment terms. */
export interface PaymentTerms {
  /** Days until due (e.g., 30 for Net 30) */
  days: number;
  /** Early payment discount percent (e.g., 2 for 2%) */
  discountPercent?: number;
  /** Days to qualify for discount (e.g., 10 for 2/10 Net 30) */
  discountDays?: number;
  /** Description */
  description?: string;
}

/** Supplier banking details. */
export interface SupplierBankAccount {
  bankName: string;
  accountName: string;
  iban: string;
  swiftBic?: string;
  branch?: string;
  currency: string;
  isDefault: boolean;
}

/** Tax registration details. */
export interface SupplierTaxInfo {
  taxId: string;
  taxType?: 'vat' | 'gst' | 'sales_tax' | 'withholding' | 'other';
  taxRegistrationNumber?: string;
  isTaxRegistered: boolean;
  withholdingTaxRate?: number; // e.g., 0.05 for 5%
}

export interface Supplier extends Timestamps {
  id: string;
  code: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  mobile?: string;
  address: Address;
  taxId?: string;
  taxInfo?: SupplierTaxInfo;
  paymentTerms?: PaymentTerms;
  paymentTermsText?: string; // legacy free-text
  currency?: string; // default currency for this supplier
  bankAccounts?: SupplierBankAccount[];
  isActive: boolean;
  notes?: string;
}

export interface SupplierCreate {
  code: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  mobile?: string;
  address: Address;
  taxId?: string;
  taxInfo?: SupplierTaxInfo;
  paymentTerms?: PaymentTerms;
  paymentTermsText?: string;
  currency?: string;
  bankAccounts?: SupplierBankAccount[];
  notes?: string;
}

export interface SupplierUpdate {
  name?: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  address?: Address;
  taxId?: string;
  taxInfo?: SupplierTaxInfo;
  paymentTerms?: PaymentTerms;
  paymentTermsText?: string;
  currency?: string;
  bankAccounts?: SupplierBankAccount[];
  isActive?: boolean;
  notes?: string;
}
