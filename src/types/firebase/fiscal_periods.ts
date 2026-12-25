import type { Timestamps } from './common';
import type { Timestamp } from 'firebase/firestore';

/**
 * Fiscal Period status lifecycle:
 * - open: accepts journal entries
 * - closed: period finalized, retained earnings entry created, no more entries allowed
 * - locked: permanently locked (year-end processed)
 */
export type FiscalPeriodStatus = 'open' | 'closed' | 'locked';

/**
 * A fiscal period — monthly, quarterly, or yearly.
 * Journal entries can only be posted to open periods.
 */
export interface FiscalPeriod extends Timestamps {
  id: string;
  /** Unique period number, e.g. "2026-01", "2026-Q1", "2026" */
  periodNumber: string;
  /** Human-readable name */
  name: string;
  /** Period start (inclusive) */
  startDate: Timestamp;
  /** Period end (inclusive) */
  endDate: Timestamp;
  /** Granularity of the period */
  granularity: 'monthly' | 'quarterly' | 'yearly';
  /** Status */
  status: FiscalPeriodStatus;
  /** ID of the closing journal entry (retained earnings transfer) */
  closingEntryId?: string;
  /** User who closed the period */
  closedBy?: string;
  /** When the period was closed */
  closedAt?: Timestamp;
  /** User who locked the period (year-end) */
  lockedBy?: string;
  /** When the period was locked */
  lockedAt?: Timestamp;
  /** User who reopened a closed period (never set while locked) */
  reopenedBy?: string;
  /** When the period was reopened */
  reopenedAt?: Timestamp;
  depreciationPeriods?: Record<string, string>;
}

export interface FiscalPeriodCreate {
  name: string;
  startDate: Date;
  endDate: Date;
  granularity: 'monthly' | 'quarterly' | 'yearly';
}

export interface FiscalPeriodUpdate {
  name?: string;
  status?: FiscalPeriodStatus;
}
