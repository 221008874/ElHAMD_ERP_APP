import { describe, it, expect } from 'vitest';
import { periodRangeForGranularity, type FiscalGranularity } from '../fiscalYear';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('periodRangeForGranularity', () => {
  it('spans the whole calendar month for a monthly period', () => {
    const r = periodRangeForGranularity('monthly', 1, new Date(2026, 8, 26));
    expect(iso(r.start)).toBe('2026-09-01');
    expect(iso(r.end)).toBe('2026-09-30');
  });

  it('spans February of a leap year for a monthly period', () => {
    const r = periodRangeForGranularity('monthly', 1, new Date(2028, 1, 10));
    expect(iso(r.start)).toBe('2028-02-01');
    expect(iso(r.end)).toBe('2028-02-29');
  });

  it('spans the whole calendar month for a monthly period in every month', () => {
    const spans: Record<string, [string, string]> = {
      '2026-01': ['2026-01-01', '2026-01-31'],
      '2026-04': ['2026-04-01', '2026-04-30'],
      '2026-12': ['2026-12-01', '2026-12-31'],
    };
    for (const [month, [start, end]] of Object.entries(spans)) {
      const today = new Date(`${month}-15T00:00:00`);
      const r = periodRangeForGranularity('monthly', 1, today);
      expect([iso(r.start), iso(r.end)]).toEqual([start, end]);
    }
  });

  it('never produces a one-day period — the failure that stranded the books', () => {
    // A period whose startDate == endDate covers exactly one day, so the very
    // next day's posting is refused by the open-period gate with no open
    // period to point at. Every granularity must return a multi-day span.
    const today = new Date(2026, 8, 26);
    for (const g of ['monthly', 'quarterly', 'yearly'] as FiscalGranularity[]) {
      for (const startMonth of [1, 4, 7, 10]) {
        const r = periodRangeForGranularity(g, startMonth, today);
        expect(r.end.getTime()).toBeGreaterThan(r.start.getTime());
        expect(iso(r.start)).not.toBe(iso(r.end));
      }
    }
  });

  it('always returns a range that contains the anchor date', () => {
    const today = new Date(2026, 8, 26);
    for (const g of ['monthly', 'quarterly', 'yearly'] as FiscalGranularity[]) {
      for (const startMonth of [1, 3, 6, 9, 12]) {
        const r = periodRangeForGranularity(g, startMonth, today);
        expect(r.start.getTime()).toBeLessThanOrEqual(today.getTime());
        expect(r.end.getTime()).toBeGreaterThanOrEqual(today.getTime());
      }
    }
  });

  it('aligns the quarter to the configured fiscal-year start month', () => {
    // Fiscal year starts in April -> Q1 is Apr-Jun, so September sits in Q2.
    const today = new Date(2026, 8, 26);
    const r = periodRangeForGranularity('quarterly', 4, today);
    expect(iso(r.start)).toBe('2026-07-01');
    expect(iso(r.end)).toBe('2026-09-30');
  });

  it('keeps the calendar month as the monthly period even when the fiscal year starts mid-month-year', () => {
    // A monthly bucket is a calendar month; it must not shift to the fiscal year.
    const r = periodRangeForGranularity('monthly', 7, new Date(2026, 8, 26));
    expect(iso(r.start)).toBe('2026-09-01');
    expect(iso(r.end)).toBe('2026-09-30');
  });

  it('derives the yearly period from the configured fiscal-year start', () => {
    const r = periodRangeForGranularity('yearly', 4, new Date(2026, 8, 26));
    expect(iso(r.start)).toBe('2026-04-01');
    expect(iso(r.end)).toBe('2027-03-31');
  });

  it('falls back to January for an out-of-range or missing start month', () => {
    for (const bad of [undefined, null, 0, 13, Number.NaN]) {
      const r = periodRangeForGranularity('yearly', bad, new Date(2026, 8, 26));
      expect(iso(r.start)).toBe('2026-01-01');
      expect(iso(r.end)).toBe('2026-12-31');
    }
  });
});
