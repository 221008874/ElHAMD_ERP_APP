import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export interface FxRevaluation extends Timestamps {
  id: string;
  runNumber: string;
  asOf: Timestamp;
  /**
   * `asOf` as a `YYYY-MM-DD` calendar key. The revaluation service checks for
   * an already-posted run for a reporting date with an equality query on this
   * field rather than a range over `asOf`: a single-field equality is served by
   * Firestore's automatic index, whereas a range would demand a deployed
   * composite and the deployed index set is not under this code's control.
   */
  asOfDate: string;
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
