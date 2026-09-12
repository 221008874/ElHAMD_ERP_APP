import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export interface FxRate extends Timestamps {
  id: string;
  baseCurrency: string; // e.g. SAR
  targetCurrency: string; // e.g. USD
  rate: number; // target per base, e.g. 0.27 USD per SAR
  effectiveDate: Timestamp;
  notes?: string;
}

export interface FxRateCreate {
  baseCurrency: string;
  targetCurrency: string;
  rate: number;
  effectiveDate: Date;
  notes?: string;
}
