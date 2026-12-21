import type { Timestamp } from 'firebase/firestore';
import type { Timestamps } from './common';

/**
 * CRM leads -- the top of the commercial funnel.
 *
 * A lead is deliberately NOT a customer: it may never buy anything, and
 * `customers` is master data that invoices, orders and credit limits point at.
 * A lead becomes a customer only through an explicit conversion, which records
 * `customerId` here so the two stay linked and a second conversion can be
 * refused.
 */
export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'proposal' | 'won' | 'lost';

export const LEAD_STATUSES: readonly LeadStatus[] = [
  'new', 'contacted', 'qualified', 'proposal', 'won', 'lost',
] as const;

/**
 * The only legal moves. An ALLOW-list, like the NCR transitions: a status added
 * to the vocabulary later is refused until someone decides how it is reached,
 * instead of being silently reachable from anywhere.
 *
 * `won` is reachable only through `convertToCustomer`, which is what creates the
 * customer record -- a lead cannot be marked won without one.
 */
export const LEAD_TRANSITIONS: Readonly<Record<LeadStatus, readonly LeadStatus[]>> = {
  new: ['contacted', 'lost'],
  contacted: ['qualified', 'lost'],
  qualified: ['proposal', 'lost'],
  proposal: ['won', 'lost'],
  won: [],
  lost: ['contacted'],
};

export type LeadSource = 'manual' | 'referral' | 'website' | 'phone' | 'exhibition' | 'other';

export interface CrmLead extends Timestamps {
  id: string;
  name: string;
  company: string;
  phone: string;
  email?: string;
  source: LeadSource;
  status: LeadStatus;
  /** Expected deal value, optional -- a lead may be qualified before pricing. */
  estimatedValue?: number;
  ownerId?: string;
  ownerName?: string;
  notes?: string;
  /** Set by the conversion; its presence is what makes a lead a customer. */
  customerId?: string;
  customerName?: string;
  convertedAt?: Timestamp;
  lastContactAt?: Timestamp;
}

export interface CrmLeadCreate {
  name: string;
  company: string;
  phone: string;
  email?: string;
  source?: LeadSource;
  estimatedValue?: number;
  ownerId?: string;
  ownerName?: string;
  notes?: string;
}

export interface CrmLeadUpdate {
  name?: string;
  company?: string;
  phone?: string;
  email?: string;
  source?: LeadSource;
  estimatedValue?: number;
  ownerId?: string;
  ownerName?: string;
  notes?: string;
  status?: LeadStatus;
}

export interface CrmLeadListParams {
  status?: LeadStatus;
  search?: string;
  limit?: number;
  cursor?: unknown;
}
