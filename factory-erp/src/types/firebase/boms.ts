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
  /** Plant / warehouse scope — when set, this BOM is specific to that plant. */
  plantId?: string;
  /** Effective window; null means open-ended. Only one active BOM per product+plant+window may be effective at a given time. */
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

export interface BomCreate {
  productId: string;
  name: string;
  version: string;
  items: BomItem[];
  totalCost: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
}

export interface BomUpdate {
  name?: string;
  version?: string;
  status?: Status;
  items?: BomItem[];
  totalCost?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}
