import type { Timestamps, Address } from './common';

/** Structured payment terms. */
export interface PaymentTerms {
  type?: string;
  /** Days until due (e.g., 30 for Net 30) */
  days: number;
  /** Early payment discount percent (e.g., 2 for 2%) */
  discountPercent?: number;
  /** Days to qualify for discount (e.g., 10 for 2/10 Net 30) */
  discountDays?: number;
  /** Description */
  description?: string;
}

function parsePaymentTermsString(value: string): PaymentTerms {
  const text = value.trim();
  const netDays = text.match(/(?:net|صافي|صافى)\s*(\d+)/i)?.[1]
    ?? text.match(/(\d+)\s*(?:days?|أيام|يوم|يوما)/i)?.[1];
  const discountPercent = text.match(/(\d+(?:\.\d+)?)\s*\/\s*\d+/i)?.[1];

  if (netDays !== undefined) {
    return {
      type: 'net',
      days: Number(netDays),
      ...(discountPercent !== undefined ? { discountPercent: Number(discountPercent) } : {}),
    };
  }
  if (/^(?:نقدي|cash|immediate|due upon receipt)$/i.test(text)) {
    return { type: 'cash', days: 0 };
  }
  return { type: 'custom', days: 0 };
}

export function canonicalSupplierPaymentTerms(value: unknown): PaymentTerms | undefined {
  if (typeof value === 'string') {
    return value.trim() ? parsePaymentTermsString(value) : undefined;
  }
  if (!value || typeof value !== 'object') return undefined;

  const record = value as Record<string, unknown>;
  const days = typeof record.days === 'number' && Number.isFinite(record.days)
    ? Math.max(0, record.days)
    : undefined;
  if (days === undefined) return undefined;

  const type = typeof record.type === 'string' && record.type.trim() ? record.type.trim() : undefined;
  const discountPercent = typeof record.discountPercent === 'number'
    && Number.isFinite(record.discountPercent)
    && record.discountPercent >= 0
    && record.discountPercent <= 100
    ? record.discountPercent
    : undefined;

  return {
    days,
    ...(type ? { type } : {}),
    ...(discountPercent !== undefined ? { discountPercent } : {}),
  };
}

export function supplierPaymentTermsForForm(value: PaymentTerms | string | undefined): PaymentTerms {
  if (!value) return { type: '', days: 0 };

  if (typeof value === 'string') return parsePaymentTermsString(value);

  const days = Number.isFinite(value.days) ? Math.max(0, value.days) : 0;
  const type = value.type?.trim() || (days > 0 ? 'net' : '');
  return {
    type,
    days,
    ...(value.discountPercent !== undefined ? { discountPercent: value.discountPercent } : {}),
  };
}

export function supplierPaymentTermsLabel(
  value: PaymentTerms | string | undefined,
  fallbackText?: string,
): string {
  if (typeof value === 'string') return value.trim() || fallbackText?.trim() || '';
  if (!value) return fallbackText?.trim() || '';

  const days = Number.isFinite(value.days) ? Math.max(0, value.days) : 0;
  const type = value.type?.trim().toLowerCase();
  const base = type === 'cash'
    ? 'نقدي'
    : days > 0
      ? `صافي ${days} يوم`
      : value.description?.trim() || fallbackText?.trim() || 'أخرى';
  const discount = typeof value.discountPercent === 'number'
    && Number.isFinite(value.discountPercent)
    && value.discountPercent > 0
    ? ` · خصم ${value.discountPercent}%`
    : '';
  return `${base}${discount}`;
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
  paymentTerms?: PaymentTerms | string;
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
  code?: never;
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
