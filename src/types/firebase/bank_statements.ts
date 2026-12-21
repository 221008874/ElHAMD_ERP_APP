import type { Timestamps } from './common';
import type { Timestamp } from 'firebase/firestore';

export type BankTransactionStatus = 'unmatched' | 'matched' | 'partially_matched' | 'reconciled';

export interface BankStatement extends Timestamps {
  id: string;
  statementNumber: string;
  bankAccountId: string;
  bankAccountName: string;
  statementDate: Timestamp;
  totalAmount: number;
  transactionCount: number;
  importedBy: string;
  status: 'imported' | 'reconciling' | 'reconciled';
}

export interface BankStatementCreate {
  bankAccountId: string;
  statementDate: Date;
  transactions: Array<{
    externalId: string;
    transactionDate: Date;
    amount: number;
    description?: string;
    reference?: string;
  }>;
}

export interface BankTransaction extends Timestamps {
  id: string;
  statementId: string;
  bankAccountId: string;
  externalId: string;
  transactionDate: Timestamp;
  amount: number;
  description?: string;
  reference?: string;
  status: BankTransactionStatus;
  matchedPaymentId?: string;
  matchedAmount?: number;
  reconciledAt?: Timestamp;
  reconciledBy?: string;
}

export interface BankTransactionMatch {
  bankTransactionId: string;
  paymentId: string;
  amount?: number; // partial match amount, defaults to full
}
