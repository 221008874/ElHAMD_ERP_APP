/**
 * journalValidation -- the authoritative journal-line boundary.
 *
 * `firestore.rules` cannot iterate a list, so it can only check the first line,
 * cannot sum lines against header totals, and cannot read an account per line.
 * Everything structural and arithmetic about a journal entry is decided here,
 * and every one of these refusals is a way a bad entry could otherwise reach
 * the ledger as a posted, audit-logged row.
 */
import { describe, it, expect } from 'vitest';
import { assertValidJournalLines, assertHeaderTotalsMatchLines } from '../journalValidation';

const line = (over: Record<string, unknown> = {}) => ({
  accountId: 'acc-1',
  accountCode: '1100',
  accountName: 'Cash',
  debit: 100,
  credit: 0,
  ...over,
});

const balanced = () => [
  line(),
  line({ accountId: 'acc-2', accountCode: '4100', accountName: 'Revenue', debit: 0, credit: 100 }),
];

describe('assertValidJournalLines', () => {
  it('returns the implied totals for a balanced entry', () => {
    expect(assertValidJournalLines(balanced(), 'test')).toEqual({ totalDebit: 100, totalCredit: 100 });
  });

  it('refuses an empty entry', () => {
    expect(() => assertValidJournalLines([], 'test')).toThrow(/at least one line/);
  });

  it.each([
    ['accountId', { accountId: '  ' }, /missing an accountId/],
    ['accountCode', { accountCode: '' }, /missing an accountCode/],
    ['accountName', { accountName: undefined }, /missing an accountName/],
    ['description type', { description: 42 }, /description must be a string/],
    ['NaN debit', { debit: Number.NaN }, /debit must be a finite number/],
    ['infinite credit', { credit: Number.POSITIVE_INFINITY }, /credit must be a finite number/],
    ['negative debit', { debit: -1 }, /debit cannot be negative/],
    ['negative credit', { credit: -1 }, /credit cannot be negative/],
  ])('refuses a bad %s and names the line', (_label, over, pattern) => {
    expect(() => assertValidJournalLines([line(over), line({ accountId: 'acc-2' })], 'CTX'))
      .toThrow(pattern);
    // The context and the 1-based line number are part of the message.
    expect(() => assertValidJournalLines([line(over)], 'CTX')).toThrow(/CTX: line 1/);
  });

  it('refuses an entry that debits and credits nothing', () => {
    // A zero entry balances and passes every other check, so it would post as
    // a real ledger row with zero movement -- indistinguishable from a real
    // posting, and it hides a failed cost resolution upstream.
    expect(() => assertValidJournalLines([line({ debit: 0, credit: 0 })], 'test'))
      .toThrow(/debits and credits nothing/);
  });

  it('refuses an unbalanced entry', () => {
    expect(() => assertValidJournalLines([line({ debit: 100 }), line({ accountId: 'acc-2', debit: 0, credit: 90 })]))
      .toThrow(/must balance/);
  });

  it('tolerates sub-cent rounding but not more', () => {
    expect(() => assertValidJournalLines([line({ debit: 100.004 }), line({ accountId: 'acc-2', debit: 0, credit: 100 })])).not.toThrow();
    expect(() => assertValidJournalLines([line({ debit: 100.01 }), line({ accountId: 'acc-2', debit: 0, credit: 100 })])).toThrow(/must balance/);
  });
});

describe('assertHeaderTotalsMatchLines', () => {
  it('accepts a header that agrees with its lines', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: balanced(), totalDebit: 100, totalCredit: 100 }, 'test')).not.toThrow();
  });

  it('refuses a header that contradicts its lines', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: balanced(), totalDebit: 100, totalCredit: 90 }, 'test'))
      .toThrow(/header totals do not match/);
  });

  it('refuses a non-numeric header instead of coercing it', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: balanced(), totalDebit: '100', totalCredit: 100 }, 'test'))
      .toThrow(/must be numbers/);
    expect(() => assertHeaderTotalsMatchLines({ lines: balanced(), totalDebit: Number.NaN, totalCredit: 100 }, 'test'))
      .toThrow(/must be numbers/);
  });

  it('validates the lines first', () => {
    expect(() => assertHeaderTotalsMatchLines({ lines: [], totalDebit: 0, totalCredit: 0 }, 'test'))
      .toThrow(/at least one line/);
  });
});
