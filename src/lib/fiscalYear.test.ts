import { describe, expect, it } from 'vitest';
import { clampFiscalMonth, currentFiscalYearRange, fiscalYearLabel } from './fiscalYear';

/** Local-time components — avoids any timezone drift in assertions. */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('clampFiscalMonth', () => {
  it('defaults to January for missing or invalid values', () => {
    expect(clampFiscalMonth(undefined)).toBe(1);
    expect(clampFiscalMonth(null)).toBe(1);
    expect(clampFiscalMonth(0)).toBe(1);
    expect(clampFiscalMonth(13)).toBe(1);
    expect(clampFiscalMonth(Number.NaN)).toBe(1);
    expect(clampFiscalMonth(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('truncates and keeps valid months', () => {
    expect(clampFiscalMonth(6)).toBe(6);
    expect(clampFiscalMonth(6.7)).toBe(6);
    expect(clampFiscalMonth(12)).toBe(12);
    expect(clampFiscalMonth(1)).toBe(1);
  });
});

describe('currentFiscalYearRange', () => {
  it('covers the calendar year when the start month is January', () => {
    const range = currentFiscalYearRange(1, new Date(2026, 8, 24));
    expect(ymd(range.start)).toBe('2026-01-01');
    expect(ymd(range.end)).toBe('2026-12-31');
  });

  it('spans the year boundary for a mid-year start month', () => {
    const range = currentFiscalYearRange(7, new Date(2026, 8, 24));
    expect(ymd(range.start)).toBe('2026-07-01');
    expect(ymd(range.end)).toBe('2027-06-30');
  });

  it('uses the previous start year when today precedes the start month', () => {
    const range = currentFiscalYearRange(7, new Date(2026, 2, 15));
    expect(ymd(range.start)).toBe('2025-07-01');
    expect(ymd(range.end)).toBe('2026-06-30');
  });

  it('treats today exactly on the start date as the new fiscal year', () => {
    const range = currentFiscalYearRange(7, new Date(2026, 6, 1));
    expect(ymd(range.start)).toBe('2026-07-01');
    expect(ymd(range.end)).toBe('2027-06-30');
  });

  it('falls back to a calendar year for an invalid start month', () => {
    const range = currentFiscalYearRange(99, new Date(2026, 8, 24));
    expect(ymd(range.start)).toBe('2026-01-01');
    expect(ymd(range.end)).toBe('2026-12-31');
  });
});

describe('fiscalYearLabel', () => {
  it('labels a cross-year range by its boundary years', () => {
    expect(fiscalYearLabel(currentFiscalYearRange(7, new Date(2026, 8, 24)))).toBe('2026/2027');
  });

  it('collapses a calendar-year fiscal year to a single year', () => {
    expect(fiscalYearLabel(currentFiscalYearRange(1, new Date(2026, 8, 24)))).toBe('2026');
  });
});
