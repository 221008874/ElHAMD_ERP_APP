import { describe, it, expect } from 'vitest';
import {
  PERIOD_PRESETS,
  matchesPeriodPreset,
  previousPeriod,
  resolvePeriodPreset,
} from '../services/reportPeriod';

const NOW = new Date(2026, 4, 20, 14, 30); // 20 May 2026, 14:30 local

describe('resolvePeriodPreset', () => {
  it('exposes one preset per key with Arabic labels', () => {
    expect(PERIOD_PRESETS.map((p) => p.key)).toEqual([
      'today', 'last_7_days', 'this_month', 'last_month', 'this_quarter', 'this_year', 'last_year',
    ]);
    expect(PERIOD_PRESETS.every((p) => p.label.length > 0)).toBe(true);
  });

  it('today spans the whole day', () => {
    const { from, to } = resolvePeriodPreset('today', NOW);
    expect(from).toEqual(new Date(2026, 4, 20, 0, 0, 0, 0));
    expect(to).toEqual(new Date(2026, 4, 20, 23, 59, 59, 999));
  });

  it('the last 7 days include today and cross a month boundary', () => {
    const { from, to } = resolvePeriodPreset('last_7_days', new Date(2026, 4, 3, 9, 0));
    expect(from).toEqual(new Date(2026, 3, 27, 0, 0, 0, 0));
    expect(to).toEqual(new Date(2026, 4, 3, 23, 59, 59, 999));
  });

  it('this month starts on the 1st and stops at the end of today', () => {
    const { from, to } = resolvePeriodPreset('this_month', NOW);
    expect(from).toEqual(new Date(2026, 4, 1));
    expect(to).toEqual(new Date(2026, 4, 20, 23, 59, 59, 999));
  });

  it('last month is the full previous calendar month', () => {
    const { from, to } = resolvePeriodPreset('last_month', NOW);
    expect(from).toEqual(new Date(2026, 3, 1));
    expect(to).toEqual(new Date(2026, 3, 30, 23, 59, 59, 999));
  });

  it('last month in January falls back to December of the previous year', () => {
    const { from, to } = resolvePeriodPreset('last_month', new Date(2026, 0, 15));
    expect(from).toEqual(new Date(2025, 11, 1));
    expect(to).toEqual(new Date(2025, 11, 31, 23, 59, 59, 999));
  });

  it('last month keeps 29 February in a leap year', () => {
    const { to } = resolvePeriodPreset('last_month', new Date(2028, 2, 10));
    expect(to).toEqual(new Date(2028, 1, 29, 23, 59, 59, 999));
  });

  it('this quarter starts at the quarter boundary', () => {
    expect(resolvePeriodPreset('this_quarter', new Date(2026, 4, 20)).from).toEqual(new Date(2026, 3, 1));
    expect(resolvePeriodPreset('this_quarter', new Date(2026, 10, 2)).from).toEqual(new Date(2026, 9, 1));
    expect(resolvePeriodPreset('this_quarter', new Date(2026, 0, 2)).from).toEqual(new Date(2026, 0, 1));
    expect(resolvePeriodPreset('this_quarter', new Date(2026, 11, 31)).from).toEqual(new Date(2026, 9, 1));
  });

  it('this year starts on 1 January', () => {
    const { from, to } = resolvePeriodPreset('this_year', NOW);
    expect(from).toEqual(new Date(2026, 0, 1));
    expect(to).toEqual(new Date(2026, 4, 20, 23, 59, 59, 999));
  });

  it('last year is the full previous year', () => {
    const { from, to } = resolvePeriodPreset('last_year', NOW);
    expect(from).toEqual(new Date(2025, 0, 1));
    expect(to).toEqual(new Date(2025, 11, 31, 23, 59, 59, 999));
  });

  it('does not mutate the supplied clock', () => {
    const now = new Date(2026, 4, 20, 14, 30);
    const copy = new Date(now);
    resolvePeriodPreset('last_month', now);
    expect(now).toEqual(copy);
  });
});

describe('previousPeriod', () => {
  it('ends one millisecond before the current period and keeps its duration', () => {
    const current = resolvePeriodPreset('this_month', NOW);
    const previous = previousPeriod(current);
    expect(previous.to.getTime()).toBe(current.from.getTime() - 1);
    expect(previous.to.getTime() - previous.from.getTime()).toBe(current.to.getTime() - current.from.getTime());
  });

  it('walks across a month boundary', () => {
    const current = { from: new Date(2026, 3, 1), to: new Date(2026, 3, 30, 23, 59, 59, 999) };
    const previous = previousPeriod(current);
    expect(previous.to.getTime()).toBe(current.from.getTime() - 1);
    // Duration arithmetic is DST-agnostic by construction: the span is equal
    // even when the wall clock shifts by an hour inside the window.
    expect(previous.to.getTime() - previous.from.getTime()).toBe(current.to.getTime() - current.from.getTime());
    expect(previous.from.getMonth()).toBe(2); // March
  });

  it('is symmetric for a single day', () => {
    const previous = previousPeriod({ from: new Date(2026, 4, 20), to: new Date(2026, 4, 20, 23, 59, 59, 999) });
    expect(previous.from).toEqual(new Date(2026, 4, 19, 0, 0, 0, 0));
    expect(previous.to).toEqual(new Date(2026, 4, 19, 23, 59, 59, 999));
  });
});

describe('matchesPeriodPreset', () => {
  it('matches by calendar day, ignoring the time of day', () => {
    expect(matchesPeriodPreset({ from: new Date(2026, 4, 1, 12), to: new Date(2026, 4, 20, 8) }, 'this_month', NOW)).toBe(true);
  });

  it('rejects a range that differs by one day', () => {
    const period = resolvePeriodPreset('this_month', NOW);
    expect(matchesPeriodPreset({ from: period.from, to: new Date(2026, 4, 19) }, 'this_month', NOW)).toBe(false);
  });

  it('rejects a custom range that matches no preset', () => {
    expect(matchesPeriodPreset({ from: new Date(2026, 1, 3), to: new Date(2026, 1, 9) }, 'this_month', NOW)).toBe(false);
  });
});
