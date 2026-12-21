import { describe, it, expect } from 'vitest';
import { fmtPct, fmtNum, fmtCurrency, toLocaleString, fmtDateShort } from './arLocale';

/**
 * Read the numeric magnitude back out of a locale-formatted string.
 *
 * `ar-EG` emits Arabic-Indic digits (U+0660..U+0669) with the Arabic decimal
 * separator U+066B and thousands separator U+066C, and JavaScript's `\d` matches
 * ASCII digits ONLY — so a naive `replace(/[^\d.]/g, '')` silently yields an
 * empty string and every assertion would read 0. Normalising both numbering
 * systems here also keeps these tests valid after the digit-system unification
 * (Latin `0-9` with `,` / `.`), so the suite does not have to be rewritten when
 * `AR_EG` changes.
 */
function magnitude(formatted: string): number {
  const normalised = [...formatted]
    .map((ch) => {
      const cp = ch.codePointAt(0)!;
      if (cp >= 0x0660 && cp <= 0x0669) return String(cp - 0x0660); // ٠-٩ -> 0-9
      if (ch === '\u066B') return '.'; // Arabic decimal separator
      if (ch === '\u066C') return ''; // Arabic thousands separator
      if (ch === '\u066A' || ch === '%') return ''; // percent signs carry no magnitude
      return /[0-9.-]/.test(ch) ? ch : '';
    })
    .join('');
  return Number(normalised.replace(/,/g, ''));
}

describe('arLocale', () => {
  describe('fmtPct', () => {
    // The defect: the implementation rendered the raw ratio with a percent sign
    // appended and never multiplied by 100, so 0.15 produced "0.2%" while its
    // own docblock promised "15.0%". It had zero live callers, because
    // BomCostSheetDialog.tsx declared a module-local fmtPct that shadowed it,
    // which is why the off-by-100 survived unnoticed.
    it('treats the input as a ratio and scales it to a percentage', () => {
      expect(magnitude(fmtPct(0.15))).toBeCloseTo(15, 1);
      expect(magnitude(fmtPct(1))).toBeCloseTo(100, 1);
      expect(magnitude(fmtPct(0))).toBeCloseTo(0, 1);
      expect(magnitude(fmtPct(0.075))).toBeCloseTo(7.5, 1);
    });

    it('is 100x larger than the pre-fix output for the same input', () => {
      // Explicit regression lock: the old code returned ~0.2 for 0.15.
      expect(magnitude(fmtPct(0.15))).toBeGreaterThan(10);
    });

    it('appends the Arabic percent sign', () => {
      expect(fmtPct(0.5)).toContain('٪');
    });

    it('returns an em dash for absent or invalid input rather than NaN', () => {
      expect(fmtPct(undefined)).toBe('—');
      expect(fmtPct(null)).toBe('—');
      expect(fmtPct(Number.NaN)).toBe('—');
    });
  });

  describe('sibling formatters are unaffected', () => {
    it('fmtNum and fmtCurrency do not scale their input', () => {
      // Guards against a "fix" that leaked the x100 into the money formatters,
      // which would have silently inflated every amount in the app.
      expect(magnitude(fmtNum(1234))).toBeCloseTo(1234, 0);
      expect(magnitude(fmtCurrency(1234.5))).toBeCloseTo(1234.5, 1);
      expect(magnitude(toLocaleString(42))).toBeCloseTo(42, 0);
    });

    it('fmtDateShort returns a non-empty date string for a real date', () => {
      expect(fmtDateShort(new Date(2026, 0, 15))).not.toBe('—');
      expect(fmtDateShort(null)).toBe('—');
    });
  });
});
