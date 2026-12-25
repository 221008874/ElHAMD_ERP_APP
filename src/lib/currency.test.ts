import { describe, it, expect } from 'vitest';
import {
  normalizeCurrencyCode,
  resolveCurrencyConversion,
  assertDocumentCurrency,
} from './currency';

/**
 * The rule that decides whether a document's amounts are translated into the
 * ledger. It is shared by creation (`assertDocumentCurrency`) and posting
 * (`resolveCurrencyConversion`) so the two can never disagree — the disagreement
 * is what made invoices sit un-postable, or post wrongly.
 */
describe('normalizeCurrencyCode', () => {
  it('trims and upper-cases, so case can never fake a foreign currency', () => {
    expect(normalizeCurrencyCode('egp')).toBe('EGP');
    expect(normalizeCurrencyCode(' Egp ')).toBe('EGP');
    expect(normalizeCurrencyCode('SAR')).toBe('SAR');
  });

  it('returns empty for anything that is not a non-empty string', () => {
    expect(normalizeCurrencyCode(undefined)).toBe('');
    expect(normalizeCurrencyCode(null)).toBe('');
    expect(normalizeCurrencyCode('')).toBe('');
    expect(normalizeCurrencyCode('   ')).toBe('');
    expect(normalizeCurrencyCode(42)).toBe('');
  });
});

describe('resolveCurrencyConversion (posting)', () => {
  it('takes a base-currency document at face value', () => {
    expect(resolveCurrencyConversion({ currency: 'EGP' }, 'EGP')).toEqual({
      foreignCurrency: null,
      rate: 1,
    });
  });

  it('treats an undeclared currency as base — the majority of the app', () => {
    expect(resolveCurrencyConversion({}, 'EGP')).toEqual({ foreignCurrency: null, rate: 1 });
  });

  it('matches the declared currency case-insensitively against the base', () => {
    // A document saved as 'egp' must NOT be read as foreign against an 'EGP'
    // ledger; that would demand a rate for a base-currency document.
    expect(resolveCurrencyConversion({ currency: 'egp', exchangeRate: 1 }, 'EGP')).toEqual({
      foreignCurrency: null,
      rate: 1,
    });
  });

  it('converts a foreign document at its declared rate', () => {
    expect(resolveCurrencyConversion({ currency: 'SAR', exchangeRate: 48.5 }, 'EGP')).toEqual({
      foreignCurrency: 'SAR',
      rate: 48.5,
    });
  });

  it.each([undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, '48.5'])(
    'refuses a foreign document whose rate is %s',
    (rate) => {
      expect(() => resolveCurrencyConversion({ currency: 'SAR', exchangeRate: rate }, 'EGP'))
        .toThrow(/valid exchangeRate/);
    },
  );

  it('does NOT treat an unconfigured base currency as a silent face-value posting', () => {
    // With no base configured, a declared currency must still be treated as
    // foreign (and so need a rate) rather than quietly posted unconverted.
    expect(() => resolveCurrencyConversion({ currency: 'SAR' }, ''))
      .toThrow(/valid exchangeRate/);
  });
});

describe('assertDocumentCurrency (creation)', () => {
  it('defaults an undeclared currency to the CONFIGURED base', () => {
    expect(assertDocumentCurrency(undefined, undefined, 'EGP')).toEqual({
      currency: 'EGP',
      exchangeRate: 1,
    });
  });

  it('defaults to whatever base is configured, not to a fixed code', () => {
    // The regression: the form hardcoded 'SAR'. This asserts the resolver is
    // driven by configuration alone.
    expect(assertDocumentCurrency('', 1, 'EGP').currency).toBe('EGP');
    expect(assertDocumentCurrency('', 1, 'SAR').currency).toBe('SAR');
    expect(assertDocumentCurrency('', 1, 'USD').currency).toBe('USD');
  });

  it('normalises a base-currency document and discards a stray rate', () => {
    // A rate typed next to a base-currency document is not a conversion anyone
    // intended; storing it would claim a translation that never happened.
    expect(assertDocumentCurrency('egp', 5, 'EGP')).toEqual({ currency: 'EGP', exchangeRate: 1 });
  });

  it('keeps a genuinely foreign currency and its rate', () => {
    expect(assertDocumentCurrency('SAR', 48.5, 'EGP')).toEqual({
      currency: 'SAR',
      exchangeRate: 48.5,
    });
  });

  it('refuses a foreign currency with no usable rate, naming the fix', () => {
    expect(() => assertDocumentCurrency('SAR', undefined, 'EGP'))
      .toThrow(/Cannot create a SAR document in a EGP ledger without a valid exchangeRate/);
    expect(() => assertDocumentCurrency('SAR', undefined, 'EGP'))
      .toThrow(/or set the currency to EGP/);
  });

  it.each([0, -2, Number.NaN])('refuses the unusable rate %s', (rate) => {
    expect(() => assertDocumentCurrency('SAR', rate, 'EGP')).toThrow(/valid exchangeRate/);
  });

  it('refuses to create anything when the base currency is unconfigured', () => {
    // Failing here is the whole point: the alternative is inventing a currency.
    expect(() => assertDocumentCurrency('EGP', 1, '')).toThrow(/Ledger base currency is not configured/);
  });

  it('never creates a document that posting would then reject', () => {
    // The invariant that matters: whatever creation accepts must post cleanly at
    // the SAME rate. A document accepted here and refused (or re-rated) at
    // posting is the "saved fine, will not post, no reason given" failure.
    const accepted: Array<[string, number | undefined]> = [
      ['', undefined],
      ['EGP', undefined],
      ['egp', 7],
      ['SAR', 48.5],
    ];
    for (const [currency, rate] of accepted) {
      const created = assertDocumentCurrency(currency, rate, 'EGP');
      const posted = resolveCurrencyConversion(created, 'EGP');
      expect(posted.rate).toBe(created.exchangeRate);
      expect(posted.foreignCurrency === null).toBe(created.currency === 'EGP');
    }
  });

  it('refuses at creation exactly what it would refuse at posting', () => {
    // A foreign currency with no rate is rejected by creation, so it can never
    // reach the posting rule that would have rejected it later.
    expect(() => assertDocumentCurrency('SAR', undefined, 'EGP')).toThrow();
    expect(() => resolveCurrencyConversion({ currency: 'SAR' }, 'EGP')).toThrow();
  });
});
