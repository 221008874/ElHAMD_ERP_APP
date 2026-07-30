import type { Timestamps, Status } from './common';

export interface BomItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitCost: number;
  wastePercentage?: number;
}

export interface Bom extends Timestamps {
  id: string;
  productId: string;
  name: string;
  version: string;
  status: Status;
  items: BomItem[];
  totalCost: number;
  notes?: string;
}

export interface BomCreate {
  productId: string;
  name: string;
  version: string;
  items: BomItem[];
  totalCost: number;
  notes?: string;
}

export interface BomUpdate {
  name?: string;
  version?: string;
  status?: Status;
  items?: BomItem[];
  totalCost?: number;
  notes?: string;
}
