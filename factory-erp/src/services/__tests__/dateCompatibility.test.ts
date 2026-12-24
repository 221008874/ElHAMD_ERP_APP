/**
 * Date-compatibility guards (`src/services/dateCompatibility.ts`).
 *
 * Every cross-document date rule in the services layer goes through these, so
 * they get their own tests rather than relying on whichever business flow
 * happens to exercise them. The cases that matter are the ones a hand-rolled
 * `.getTime()` comparison got wrong: a Firestore Timestamp that is not a Date,
 * a `YYYY-MM-DD` string that JS parses as UTC midnight, and a same-day document
 * that must not count as "in the future".
 */
import { describe, it, expect } from 'vitest';
import {
  parseDateOnly,
  tryToMillis,
  toMillis,
  formatForMessage,
  startOfNextLocalDay,
  assertNotInFuture,
  assertOnOrAfter,
  assertOnOrBefore,
  assertOnOrAfterLatest,
  assertWithinWindow,
  assertDateWindowSelfConsistent,
  latestOf,
  earliestOf,
  daysBetween,
  toDateInputValue,
} from '../dateCompatibility';

/** A Firestore `Timestamp` is `{ toDate() }`, never a Date. */
const timestamp = (iso: string) => ({ toDate: () => new Date(iso) });

describe('parseDateOnly', () => {
  it('reads YYYY-MM-DD as a LOCAL calendar date', () => {
    const d = parseDateOnly('2026-10-02')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 9, 2]);
    expect(d.getHours()).toBe(0);
  });

  it('accepts a real leap day and rejects an impossible one', () => {
    expect(parseDateOnly('2024-02-29')).not.toBeNull();
    expect(parseDateOnly('2023-02-29')).toBeNull();
    expect(parseDateOnly('2026-02-31')).toBeNull();
    expect(parseDateOnly('2026-13-01')).toBeNull();
  });

  it('rejects anything that is not exactly YYYY-MM-DD', () => {
    expect(parseDateOnly('')).toBeNull();
    expect(parseDateOnly('2026-1-2')).toBeNull();
    expect(parseDateOnly('2026-10-02T00:00:00Z')).toBeNull();
  });
});

describe('tryToMillis', () => {
  it('accepts every shape the codebase stores', () => {
    const ms = Date.parse('2026-06-01T10:00:00Z');
    expect(tryToMillis(new Date(ms))).toBe(ms);
    expect(tryToMillis(timestamp('2026-06-01T10:00:00Z'))).toBe(ms);
    expect(tryToMillis(ms)).toBe(ms);
    expect(tryToMillis('2026-06-01T10:00:00Z')).toBe(ms);
  });

  it('reads a date-only string as local midnight, like the form does', () => {
    expect(tryToMillis('2026-06-01')).toBe(new Date(2026, 5, 1).getTime());
  });

  it('returns null for absent or unparseable values', () => {
    expect(tryToMillis(null)).toBeNull();
    expect(tryToMillis(undefined)).toBeNull();
    expect(tryToMillis('not a date')).toBeNull();
    expect(tryToMillis(new Date('nope'))).toBeNull();
    expect(tryToMillis({} as never)).toBeNull();
  });
});

describe('toMillis', () => {
  it('throws with the caller label', () => {
    expect(() => toMillis(null, 'Invoice date')).toThrow(/Invoice date is missing/);
    expect(toMillis('2026-06-01', 'Invoice date')).toBe(new Date(2026, 5, 1).getTime());
  });
});

describe('formatForMessage', () => {
  it('renders a calendar date and marks an absent one', () => {
    expect(formatForMessage('2026-06-01')).toBe('2026-06-01');
    expect(formatForMessage(null)).toBe('unset');
  });
});

describe('assertNotInFuture', () => {
  const now = new Date(2026, 5, 15, 14, 0);

  it('allows today at any hour, including later today', () => {
    expect(() => assertNotInFuture(new Date(2026, 5, 15, 23, 59), 'Payment date', now)).not.toThrow();
  });

  it('rejects tomorrow at 00:00', () => {
    expect(() => assertNotInFuture(new Date(2026, 5, 16), 'Payment date', now))
      .toThrow(/Payment date \(2026-06-16\) cannot be in the future/);
  });

  it('rejects an unparseable date rather than silently passing it', () => {
    expect(() => assertNotInFuture('nope', 'Payment date', now)).toThrow(/not a valid date/);
  });
});

describe('assertOnOrAfter / assertOnOrBefore', () => {
  it('accepts equality and the correct order', () => {
    expect(() => assertOnOrAfter('2026-06-01', '2026-06-01', 'Payment', 'Invoice')).not.toThrow();
    expect(() => assertOnOrAfter('2026-06-02', '2026-06-01', 'Payment', 'Invoice')).not.toThrow();
    expect(() => assertOnOrBefore('2026-06-01', '2026-06-02', 'Delivery', 'Invoice')).not.toThrow();
  });

  it('refuses the wrong order, naming both dates', () => {
    expect(() => assertOnOrAfter('2026-05-31', '2026-06-01', 'Payment', 'Invoice'))
      .toThrow(/Payment \(2026-05-31\) cannot be earlier than Invoice \(2026-06-01\)/);
    expect(() => assertOnOrBefore('2026-06-03', '2026-06-02', 'Delivery', 'Invoice'))
      .toThrow(/cannot be later than/);
  });

  it('handles a Timestamp parent (the real Firestore shape)', () => {
    expect(() => assertOnOrAfter(new Date('2026-06-02'), timestamp('2026-06-01T00:00:00Z'), 'Payment', 'Invoice'))
      .not.toThrow();
  });
});

describe('assertOnOrAfterLatest', () => {
  it('compares against the LATEST parent, ignoring undated ones', () => {
    const parents = [
      { value: '2026-01-01', label: 'Invoice A' },
      { value: '2026-05-01', label: 'Invoice B' },
      { value: null, label: 'Invoice C' },
    ];
    expect(() => assertOnOrAfterLatest('2026-05-02', parents, 'Payment')).not.toThrow();
    expect(() => assertOnOrAfterLatest('2026-04-30', parents, 'Payment'))
      .toThrow(/Payment \(2026-04-30\) cannot be earlier than Invoice B \(2026-05-01\)/);
  });

  it('does nothing when no parent carries a date', () => {
    expect(() => assertOnOrAfterLatest('2026-05-02', [{ value: null, label: 'A' }], 'Payment')).not.toThrow();
  });
});

describe('assertWithinWindow', () => {
  it('is inclusive on both ends', () => {
    expect(() => assertWithinWindow('2026-06-01', '2026-06-01', '2026-06-30', 'Date')).not.toThrow();
    expect(() => assertWithinWindow('2026-06-30', '2026-06-01', '2026-06-30', 'Date')).not.toThrow();
  });

  it('refuses a date outside the window', () => {
    expect(() => assertWithinWindow('2026-07-01', '2026-06-01', '2026-06-30', 'Date'))
      .toThrow(/outside the window/);
  });
});

describe('assertDateWindowSelfConsistent', () => {
  it('requires end >= start and treats an absent end as open-ended', () => {
    expect(() => assertDateWindowSelfConsistent('2026-01-01', '2026-12-31', 'Start', 'End')).not.toThrow();
    expect(() => assertDateWindowSelfConsistent('2026-01-01', null, 'Start', 'End')).not.toThrow();
    expect(() => assertDateWindowSelfConsistent('2026-01-01', '2025-12-31', 'Start', 'End'))
      .toThrow(/End \(2025-12-31\) cannot be earlier than Start/);
  });
});

describe('latestOf / earliestOf', () => {
  it('ignores absent values', () => {
    const values = ['2026-03-01', null, timestamp('2026-01-15T00:00:00Z'), undefined];
    expect(latestOf(values)?.toISOString()).toBe(new Date(2026, 2, 1).toISOString());
    expect(earliestOf(values)?.toISOString()).toBe(new Date('2026-01-15T00:00:00Z').toISOString());
    expect(latestOf([null, undefined])).toBeNull();
  });
});

describe('daysBetween', () => {
  it('is positive when the child is later, and rounds to whole days', () => {
    expect(daysBetween('2026-06-01', '2026-06-11')).toBe(10);
    expect(daysBetween('2026-06-11', '2026-06-01')).toBe(-10);
  });
});

describe('toDateInputValue', () => {
  it('renders local YYYY-MM-DD for an input, or empty', () => {
    expect(toDateInputValue(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toDateInputValue(timestamp('2026-11-30T12:00:00Z'))).toMatch(/^2026-11-30$|^2026-12-01$/);
    expect(toDateInputValue(null)).toBe('');
  });
});

describe('startOfNextLocalDay', () => {
  it('is midnight tomorrow in local time', () => {
    const now = new Date(2026, 5, 15, 23, 30);
    expect(startOfNextLocalDay(now)).toBe(new Date(2026, 5, 16).getTime());
  });
});
