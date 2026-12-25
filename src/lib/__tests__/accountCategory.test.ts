/**
 * lib/accountCategory — the single source of truth for classifying an account
 * into a financial-statement category.
 *
 * This behaviour is load-bearing in two places at once, so it is pinned here:
 * the accounting reports (which must keep classifying a chart that has no
 * `category` metadata) and the opening-balance guard (which must reject exactly
 * the accounts the Balance Sheet would never show).
 */
import { describe, it, expect } from 'vitest';
import {
  resolveAccountCategory,
  isBalanceSheetCategory,
  canCarryOpeningBalance,
} from '../accountCategory';

describe('resolveAccountCategory', () => {
  it('prefers explicit category metadata over accountType', () => {
    expect(resolveAccountCategory({ accountType: 'asset', category: 'non_current_asset' })).toBe('non_current_asset');
    // Metadata may even point an asset at an income-statement category; the
    // report layer trusts it, so the opening guard must too.
    expect(resolveAccountCategory({ accountType: 'asset', category: 'other_income' })).toBe('other_income');
  });

  it('falls back to accountType when no metadata is present', () => {
    expect(resolveAccountCategory({ accountType: 'asset' })).toBe('current_asset');
    expect(resolveAccountCategory({ accountType: 'liability' })).toBe('current_liability');
    expect(resolveAccountCategory({ accountType: 'equity' })).toBe('equity');
    expect(resolveAccountCategory({ accountType: 'revenue' })).toBe('revenue');
    expect(resolveAccountCategory({ accountType: 'expense' })).toBe('operating_expense');
  });

  it('treats an unknown account type as a current asset', () => {
    // A report row synthesised for a journal line whose account no longer
    // exists carries an empty type; it must keep classifying as before.
    expect(resolveAccountCategory({ accountType: '' })).toBe('current_asset');
  });
});

describe('balance-sheet membership', () => {
  it('accepts every balance-sheet category', () => {
    for (const c of [
      'current_asset',
      'non_current_asset',
      'accum_depreciation',
      'current_liability',
      'non_current_liability',
      'equity',
    ] as const) {
      expect(isBalanceSheetCategory(c)).toBe(true);
    }
  });

  it('rejects every income-statement category', () => {
    for (const c of [
      'revenue',
      'cogs',
      'operating_expense',
      'other_income',
      'other_expense',
    ] as const) {
      expect(isBalanceSheetCategory(c)).toBe(false);
    }
  });
});

describe('canCarryOpeningBalance', () => {
  it('is true for assets, liabilities and equity, with or without metadata', () => {
    expect(canCarryOpeningBalance({ accountType: 'asset' })).toBe(true);
    expect(canCarryOpeningBalance({ accountType: 'liability' })).toBe(true);
    expect(canCarryOpeningBalance({ accountType: 'equity' })).toBe(true);
    expect(canCarryOpeningBalance({ accountType: 'asset', category: 'accum_depreciation' })).toBe(true);
    expect(canCarryOpeningBalance({ accountType: 'liability', category: 'non_current_liability' })).toBe(true);
  });

  it('is false for revenue and expense, with or without metadata', () => {
    expect(canCarryOpeningBalance({ accountType: 'revenue' })).toBe(false);
    expect(canCarryOpeningBalance({ accountType: 'expense' })).toBe(false);
    expect(canCarryOpeningBalance({ accountType: 'expense', category: 'cogs' })).toBe(false);
    expect(canCarryOpeningBalance({ accountType: 'revenue', category: 'other_income' })).toBe(false);
  });
});