import type { Timestamps } from './common';
import type { BomItem } from './boms';

export interface BomRevision extends Timestamps {
  id: string;
  bomId: string;
  version: string;
  revisionNumber: number;
  items: BomItem[];
  totalCost: number;
  changeReason: string;
  changedBy: string;
  changedByName?: string;
  notes?: string;
  status: 'draft' | 'superseded' | 'approved';
}

export interface BomRevisionCreate {
  bomId: string;
  version: string;
  items: BomItem[];
  totalCost: number;
  changeReason: string;
  notes?: string;
}

export interface BomRevisionListParams {
  bomId?: string;
  limit?: number;
  search?: string;
}
