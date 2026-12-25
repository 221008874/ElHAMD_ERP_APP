import { describe, expect, it } from 'vitest';
import { hasArabic, prepareContentText, prepareRtlText, reorderRtlRuns } from './rtlText';

/**
 * The renderer shapes Arabic but never reorders runs, so these expectations are
 * written in VISUAL run order: the string that is fed to pdfmake. A reader sees
 * the correct Arabic because the shaper reverses each right-to-left run again.
 */
describe('reorderRtlRuns', () => {
  it('puts the first logical word of a mixed line on the right', () => {
    // "صفحة 1 من 2" -> runs [صفحة][1][من][2] -> reversed -> [2][من][1][صفحة]
    expect(reorderRtlRuns('صفحة 1 من 2')).toBe('2 من 1 صفحة ');
  });

  it('keeps a grouped amount as one LTR unit', () => {
    // The comma/period are neutrals between digits, so the whole amount is one
    // level-2 run and is never split into reversed pieces.
    expect(reorderRtlRuns('إجمالي: 12,500.00')).toBe('12,500.00 إجمالي: ');
  });

  it('moves a label colon to the correct side of its number', () => {
    expect(reorderRtlRuns('السجل الضريبي: 3001234567')).toBe('3001234567 السجل الضريبي: ');
  });

  it('keeps a date-time token intact', () => {
    expect(reorderRtlRuns('2026-09-28 12:00')).toBe('2026-09-28 12:00');
  });

  it('keeps a machine id intact', () => {
    expect(reorderRtlRuns('EXP-20260928-X7QK2M')).toBe('EXP-20260928-X7QK2M');
  });

  it('inserts a space where an LTR run would otherwise touch an RTL one', () => {
    // Without the space the shaper resolves bidi inside the glued token and the
    // number lands on the wrong side of the unit.
    expect(reorderRtlRuns('ألواح 1.2مم')).toBe('مم 1.2 ألواح ');
  });

  it('is identity for a single Arabic run (the shaper reverses it itself)', () => {
    expect(reorderRtlRuns('مصنع الهمد للصناعات')).toBe('مصنع الهمد للصناعات');
  });

  it('is identity for a single LTR run', () => {
    expect(reorderRtlRuns('ELHAMD Factory')).toBe('ELHAMD Factory');
  });

  it('treats Arabic-Indic digits as numbers, not as letters to reverse', () => {
    // ٠١٢ are in the Arabic code block but are AN/EN in UAX #9. Classifying
    // them as strong RTL would let the shaper reverse them ("١٢٣" -> "٣٢١").
    const out = reorderRtlRuns('الكمية ١٢٣');
    expect(out).toContain('١٢٣');
  });

  it('handles an empty string', () => {
    expect(reorderRtlRuns('')).toBe('');
  });
});

describe('prepareRtlText', () => {
  it('leaves text with no Arabic untouched', () => {
    expect(prepareRtlText('12,500.00')).toBe('12,500.00');
    expect(prepareRtlText('EXP-1')).toBe('EXP-1');
  });

  it('leaves a single Arabic run untouched', () => {
    expect(prepareRtlText('الإجمالي')).toBe('الإجمالي');
  });

  it('reorders mixed text', () => {
    expect(prepareRtlText('صفحة 1 من 2')).toBe('2 من 1 صفحة ');
  });
});

describe('hasArabic', () => {
  it('detects Arabic-script letters only', () => {
    expect(hasArabic('مرحبا')).toBe(true);
    expect(hasArabic('123 - ABC')).toBe(false);
    expect(hasArabic('')).toBe(false);
  });
});

describe('prepareContentText', () => {
  it('rewrites every text value in a nested content tree', () => {
    const node = {
      columns: [
        { text: 'صفحة 1 من 2', alignment: 'left' },
        { stack: [{ text: 'السجل الضريبي: 3001234567' }] },
      ],
    };
    prepareContentText(node);
    expect(node.columns[0]!.text).toBe('2 من 1 صفحة ');
    expect(node.columns[0]!.alignment).toBe('left');
    expect(node.columns[1]!.stack[0]!.text).toBe('3001234567 السجل الضريبي: ');
  });

  it('handles the span-array form of text', () => {
    const node = { text: [{ text: 'الإجمالي: ' }, { text: '12,500.00' }] };
    prepareContentText(node);
    expect(node.text[0]!.text).toBe('الإجمالي: ');
    expect(node.text[1]!.text).toBe('12,500.00');
  });

  it('never touches a QR payload, styles or widths', () => {
    const node = {
      qr: 'ELHAMD-DOC&export_id=EXP-1&sha256=abc',
      fit: 120,
      style: 'footerRef',
      width: '*',
    };
    prepareContentText(node);
    expect(node.qr).toBe('ELHAMD-DOC&export_id=EXP-1&sha256=abc');
    expect(node.style).toBe('footerRef');
    expect(node.width).toBe('*');
  });
});
