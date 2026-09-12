import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

export type CreditNoteStatus = 'draft' | 'posted' | 'cancelled';
export type CreditNoteDirection = 'ar' | 'ap'; // ar = customer (reduces AR), ap = supplier (reduces AP)

export interface CreditNote extends Timestamps {
  id: string;
  creditNoteNumber: string;
  direction: CreditNoteDirection;
  counterpartyId: string;
  counterpartyName: string;
  counterpartyType: 'customer' | 'supplier';
  /** Optional link to the invoice this credit reduces. */
  invoiceId?: string;
  invoiceNumber?: string;
  currency: string;
  /** Net amount before tax. */
  amount: number;
  taxAmount?: number;
  /** amount + taxAmount */
  total: number;
  reason: string;
  notes?: string;
  status: CreditNoteStatus;
  postedAt?: Timestamp;
  postedEntryId?: string;
  createdBy: string;
}

export interface CreditNoteCreate {
  direction: CreditNoteDirection;
  counterpartyId: string;
  invoiceId?: string;
  currency?: string;
  amount: number;
  taxAmount?: number;
  reason: string;
  notes?: string;
}

export interface CreditNoteUpdate {
  reason?: string;
  notes?: string;
}
