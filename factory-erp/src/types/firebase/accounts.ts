import type { Timestamps } from './common';

/**
 * The five fundamental account classes of the Chart of Accounts.
 */
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

/**
 * An account in the Chart of Accounts.
 *
 * The chart is a hierarchy (parent -> children). Group accounts sit at the
 * top of the hierarchy and may NOT receive journal postings; posting
 * (leaf) accounts are the only accounts that can carry balances.
 *
 * Account codes follow the hierarchical convention, e.g.:
 *   1000 Assets
 *   ├── 1100 Current Assets
 *   │   ├── 1110 Cash
 *   │   ├── 1120 Banks
 *   │   ├── 1130 Accounts Receivable
 *   │   └── 1140 Inventory
 *   └── 1200 Non-Current Assets
 */
export interface Account extends Timestamps {
  id: string;
  /** Hierarchical account code, unique within the chart (e.g. "1110"). */
  code: string;
  name: string;
  /** Parent account id; undefined for top-level (level 1) classes. */
  parentId?: string;
  parentCode?: string;
  parentName?: string;
  accountType: AccountType;
  /** Depth in the hierarchy: classes are 1, children 2, etc. */
  level: number;
  /** Group accounts cannot receive journal postings. */
  isGroup: boolean;
  isActive: boolean;
  /** Posting accounts can receive journal postings (only when !isGroup). */
  allowPosting: boolean;
  description?: string;
}

export interface AccountCreate {
  code: string;
  name: string;
  parentId?: string;
  accountType: AccountType;
  level?: number;
  isGroup?: boolean;
  allowPosting?: boolean;
  description?: string;
}

export interface AccountUpdate {
  code?: string;
  name?: string;
  parentId?: string;
  accountType?: AccountType;
  level?: number;
  isGroup?: boolean;
  isActive?: boolean;
  allowPosting?: boolean;
  description?: string;
}

export interface AccountListParams {
  parentId?: string;
  accountType?: AccountType;
  isActive?: boolean;
  search?: string;
}
