import type { Timestamps } from './common';

export interface Product extends Timestamps {
  id: string;
  code: string;
  name: string;
  description?: string;
  categoryId: string;
  supplierId?: string;
  unitPrice: number;
  costPrice: number;
  unit: string;
  isActive: boolean;
  imageURL?: string;
  barcode?: string;
  notes?: string;
}

export interface ProductCreate {
  code: string;
  name: string;
  description?: string;
  categoryId: string;
  supplierId?: string;
  unitPrice: number;
  costPrice: number;
  unit: string;
  barcode?: string;
  notes?: string;
}

export interface ProductUpdate {
  name?: string;
  description?: string;
  categoryId?: string;
  supplierId?: string;
  unitPrice?: number;
  costPrice?: number;
  unit?: string;
  isActive?: boolean;
  imageURL?: string;
  barcode?: string;
  notes?: string;
}
