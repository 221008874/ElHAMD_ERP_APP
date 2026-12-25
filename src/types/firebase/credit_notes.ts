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
  /**
   * Economic date of the credit note (the date its journal entry is posted
   * on). Optional for notes created before the field existed; posting then
   * falls back to today.
   */
  creditDate?: Timestamp;
  currency: string;
  /**
   * Base-currency amount per one unit of `currency`, captured when the note was
   * created. Required by the accounting handler when `currency` is not the base
   * currency: a credit note that relieves a foreign invoice is converted to base
   * at this rate before it is posted, exactly as the invoice itself was. The
   * foreign amount stays on the note (`amount` / `total`).
   */
  exchangeRate?: number;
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
  /** Economic date; defaults to today when omitted. */
  creditDate?: Date;
  currency?: string;
  /** Base-per-foreign rate at creation; see `CreditNote.exchangeRate`. */
  exchangeRate?: number;
  amount: number;
  taxAmount?: number;
  reason: string;
  notes?: string;
}

export interface CreditNoteUpdate {
  reason?: string;
  notes?: string;
}
