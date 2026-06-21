import type { Timestamps, Status } from './common';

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
  minStock: number;
  maxStock: number;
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
  minStock: number;
  maxStock: number;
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
  minStock?: number;
  maxStock?: number;
  isActive?: boolean;
  imageURL?: string;
  barcode?: string;
  notes?: string;
}
