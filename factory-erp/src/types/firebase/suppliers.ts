import type { Timestamps, Status, Address, ContactInfo } from './common';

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
  paymentTerms?: string;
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
  paymentTerms?: string;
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
  paymentTerms?: string;
  isActive?: boolean;
  notes?: string;
}
