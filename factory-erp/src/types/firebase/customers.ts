import type { Timestamps, Address } from './common';

export interface Customer extends Timestamps {
  id: string;
  code: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  mobile?: string;
  address: Address;
  taxId?: string;
  creditLimit?: number;
  paymentTerms?: string;
  isActive: boolean;
  notes?: string;
}

export interface CustomerCreate {
  code: string;
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  mobile?: string;
  address: Address;
  taxId?: string;
  creditLimit?: number;
  paymentTerms?: string;
  notes?: string;
}

export interface CustomerUpdate {
  code?: never;
  name?: string;
  contactPerson?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  address?: Address;
  taxId?: string;
  creditLimit?: number;
  paymentTerms?: string;
  isActive?: boolean;
  notes?: string;
}
