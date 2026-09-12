import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { CostCenter } from '../types/firebase/cost_centers';

export class CostCenterService extends BaseService<CostCenter> {
  constructor() {
    super(COLLECTIONS.COST_CENTERS);
  }
}

export const costCenterService = new CostCenterService();
