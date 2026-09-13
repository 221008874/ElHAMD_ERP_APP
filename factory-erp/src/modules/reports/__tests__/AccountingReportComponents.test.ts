import { describe, it, expect } from 'vitest';
import {
  ACCOUNTING_SUB_TABS,
  today,
  startOfYear,
  toInputDate,
} from '../components/accountingReportConstants';

describe('ACCOUNTING_SUB_TABS', () => {
  it('should contain 11 report tabs', () => {
    expect(ACCOUNTING_SUB_TABS).toHaveLength(11);
  });

  it('should have unique keys for each tab', () => {
    const keys = ACCOUNTING_SUB_TABS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('should start with general-ledger', () => {
    expect(ACCOUNTING_SUB_TABS[0]!.key).toBe('general-ledger');
    expect(ACCOUNTING_SUB_TABS[0]!.label).toBe('دفتر الأستاذ العام');
  });

  it('should end with fx-exposure', () => {
    expect(ACCOUNTING_SUB_TABS[10]!.key).toBe('fx-exposure');
    expect(ACCOUNTING_SUB_TABS[10]!.label).toBe('التعرض للعملات');
  });

  it('should include all required report keys', () => {
    const required = [
      'general-ledger',
      'trial-balance',
      'income-statement',
      'balance-sheet',
      'cash-flow',
      'ar-aging',
      'ap-aging',
      'inventory-valuation',
      'vat-summary',
      'dunning',
      'fx-exposure',
    ];
    for (const key of required) {
      expect(ACCOUNTING_SUB_TABS.some((t) => t.key === key)).toBe(true);
    }
  });
});

describe('today()', () => {
  it('should return a Date', () => {
    expect(today()).toBeInstanceOf(Date);
  });

  it('should return a date close to now', () => {
    const now = Date.now();
    const d = today().getTime();
    expect(Math.abs(d - now)).toBeLessThan(1000);
  });
});

describe('startOfYear()', () => {
  it('should return January 1 of the current year', () => {
    const d = startOfYear();
    expect(d.getMonth()).toBe(0);
    expect(d.getDate()).toBe(1);
  });

  it('should return the current year', () => {
    const d = startOfYear();
    expect(d.getFullYear()).toBe(new Date().getFullYear());
  });
});

describe('toInputDate()', () => {
  it('should format as YYYY-MM-DD', () => {
    const d = new Date(Date.UTC(2025, 5, 15)); // June 15, 2025 UTC
    expect(toInputDate(d)).toBe('2025-06-15');
  });

  it('should zero-pad single-digit months', () => {
    const d = new Date(Date.UTC(2025, 0, 5)); // Jan 5 UTC
    expect(toInputDate(d)).toBe('2025-01-05');
  });

  it('should zero-pad single-digit days', () => {
    const d = new Date(Date.UTC(2025, 11, 3)); // Dec 3 UTC
    expect(toInputDate(d)).toBe('2025-12-03');
  });
});
