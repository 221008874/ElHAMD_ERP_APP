/**
 * تفقيط (amount in Arabic words).
 *
 * The one example that matters is the print template's own:
 * 148,500 -> "مائة وثمانية وأربعون ألفاً وخمسمائة". The rest pin the scale
 * forms (singular / dual / plural / accusative), the 11-19 band, hundreds after
 * a scale word, and the refusal of values the helper cannot state correctly.
 */
import { describe, it, expect } from 'vitest';
import { numberToArabicWords, tafqeet } from './tafqeet';

describe('numberToArabicWords', () => {
  it('speaks the template example exactly', () => {
    expect(numberToArabicWords(148_500)).toBe('مائة وثمانية وأربعون ألفاً وخمسمائة');
  });

  it.each([
    [0, 'صفر'],
    [1, 'واحد'],
    [2, 'اثنان'],
    [9, 'تسعة'],
    [10, 'عشرة'],
    [11, 'أحد عشر'],
    [12, 'اثنا عشر'],
    [19, 'تسعة عشر'],
    [20, 'عشرون'],
    [21, 'واحد وعشرون'],
    [48, 'ثمانية وأربعون'],
    [100, 'مائة'],
    [200, 'مائتان'],
    [900, 'تسعمائة'],
    [999, 'تسعمائة وتسعة وتسعون'],
  ])('%i -> %s', (value, words) => {
    expect(numberToArabicWords(value)).toBe(words);
  });

  it.each([
    [1_000, 'ألف'],
    [2_000, 'ألفان'],
    [3_000, 'ثلاثة آلاف'],
    [10_000, 'عشرة آلاف'],
    [11_000, 'أحد عشر ألفاً'],
    [100_000, 'مائة ألف'],
    [148_000, 'مائة وثمانية وأربعون ألفاً'],
    [1_000_000, 'مليون'],
    [2_000_000, 'مليونان'],
    [3_000_000, 'ثلاثة ملايين'],
    [1_500_000, 'مليون وخمسمائة ألف'],
    [1_000_000_000, 'مليار'],
    [2_000_000_000, 'ملياران'],
  ])('scales %i -> %s', (value, words) => {
    expect(numberToArabicWords(value)).toBe(words);
  });

  it('joins groups and the remainder with و', () => {
    expect(numberToArabicWords(1234)).toBe('ألف ومائتان وأربعة وثلاثون');
    expect(numberToArabicWords(1001)).toBe('ألف وواحد');
    expect(numberToArabicWords(1_002_003)).toBe('مليون وألفان وثلاثة');
  });

  it('refuses values it cannot state correctly', () => {
    expect(() => numberToArabicWords(-1)).toThrow(/non-negative/);
    expect(() => numberToArabicWords(Number.NaN)).toThrow(/non-negative finite/);
    expect(() => numberToArabicWords(1_000_000_000_000)).toThrow(/one trillion/);
  });
});

describe('tafqeet', () => {
  it('wraps the amount in the conventional sentence', () => {
    expect(tafqeet(148_500, { currencyName: 'جنيه مصري' }))
      .toBe('فقط مائة وثمانية وأربعون ألفاً وخمسمائة جنيه مصري لا غير');
  });

  it('omits the currency when the caller has none configured', () => {
    expect(tafqeet(125)).toBe('فقط مائة وخمسة وعشرون لا غير');
  });

  it('speaks the minor unit when the amount has piastres', () => {
    expect(tafqeet(125.5, { currencyName: 'جنيه مصري' }))
      .toBe('فقط مائة وخمسة وعشرون جنيه مصري وخمسون قرش لا غير');
  });

  it('rounds to the minor unit so the words match the printed figure', () => {
    expect(tafqeet(10.005, { currencyName: 'جنيه' })).toBe(tafqeet(10.01, { currencyName: 'جنيه' }));
    expect(tafqeet(10.004, { currencyName: 'جنيه' })).toBe(tafqeet(10, { currencyName: 'جنيه' }));
  });

  it('states only the piastres when there is no whole unit', () => {
    expect(tafqeet(0.75)).toBe('فقط خمسة وسبعون قرش لا غير');
  });

  it('keeps the sign', () => {
    expect(tafqeet(-50)).toBe('فقط سالب خمسون لا غير');
  });

  it('says zero rather than nothing', () => {
    expect(tafqeet(0)).toBe('فقط صفر لا غير');
  });

  it('refuses a non-finite amount', () => {
    expect(() => tafqeet(Number.POSITIVE_INFINITY)).toThrow(/finite/);
  });
});
