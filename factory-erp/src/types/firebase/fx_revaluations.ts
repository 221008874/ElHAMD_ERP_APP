import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export interface FxRevaluation extends Timestamps {
  id: string;
  runNumber: string;
  asOf: Timestamp;
  /** Realized into the JE (currencies with rates). */
  revaluedInvoices: number;
  /** Foreign currencies skipped for lack of a rate. */
  skippedCurrencies: string[];
  arGain: number;
  arLoss: number;
  apGain: number;
  apLoss: number;
  netUnrealized: number;
  postedEntryId: string;
  createdBy: string;
}
