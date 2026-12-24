/**
 * Bidi isolation for option lines that mix machine tokens with Arabic prose.
 *
 * The defect: `goodsReceiptOption` builds `PO-000002 · ١٠ أصناف · 2026-11-02`.
 * The app is RTL, ` · ` is bidi-NEUTRAL, and a neutral separator between two
 * differently-directed runs resolves to the paragraph direction — which lets the
 * LTR run be reordered across it. The chip rendered as
 * `GR-000014 · 10 PO-000002 · أصناف`: same information, wrong order, and the
 * count attached to the wrong token.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { splitBidiRuns, bidiIsolated } from './bidiRuns';
import { BidiText } from './BidiText';

describe('splitBidiRuns', () => {
  it('finds machine tokens and leaves Arabic prose in the RTL flow', () => {
    expect(splitBidiRuns('PO-000002 · ١٠ أصناف · 2026-11-02')).toEqual([
      { text: 'PO-000002', machine: true },
      { text: ' · ١٠ أصناف · ', machine: false },
      { text: '2026-11-02', machine: true },
    ]);
  });

  it('keeps an Arabic-Indic number with the Arabic words around it', () => {
    // Arabic digits are Arabic numbers: isolating them would be wrong, and they
    // already sit correctly in an RTL run.
    const runs = splitBidiRuns('١٠ أصناف');
    expect(runs.every((r) => !r.machine)).toBe(true);
  });

  it('recognises codes, emails and dates as single tokens', () => {
    for (const token of ['CC-01', 'ahmed@example.com', '2026-09-01', 'SAR']) {
      const runs = splitBidiRuns(`المورد: ${token}`);
      expect(runs.filter((r) => r.machine).map((r) => r.text)).toEqual([token]);
    }
  });

  it('returns nothing machine-like for pure Arabic', () => {
    expect(splitBidiRuns('لا توجد عناصر لعرضها')).toEqual([
      { text: 'لا توجد عناصر لعرضها', machine: false },
    ]);
  });
});

describe('BidiText', () => {
  it('wraps each machine token in its own isolate, preserving textContent', () => {
    const text = 'PO-000002 · ١٠ أصناف · 2026-11-02';
    const { container } = render(<BidiText text={text} />);

    const bdis = [...container.querySelectorAll('bdi')];
    expect(bdis.map((b) => b.textContent)).toEqual(['PO-000002', '2026-11-02']);
    // every isolate is explicitly LTR, which is what stops the reordering
    expect(bdis.every((b) => b.getAttribute('dir') === 'ltr')).toBe(true);
    // and the readable text is byte-for-byte what the caller passed
    expect(container.textContent).toBe(text);
  });

  it('adds no elements at all for pure Arabic', () => {
    const { container } = render(<BidiText text="لا توجد عناصر لعرضها" />);
    expect(container.querySelectorAll('bdi')).toHaveLength(0);
    expect(container.textContent).toBe('لا توجد عناصر لعرضها');
  });

  it('renders an empty string without crashing', () => {
    const { container } = render(<BidiText text="" />);
    expect(container.textContent).toBe('');
  });
});

describe('bidiIsolated (the string form, for title= attributes)', () => {
  it('wraps machine tokens in LRI/PDI without touching the Arabic', () => {
    const out = bidiIsolated('PO-000002 · ١٠ أصناف');
    expect(out).toContain('⁦PO-000002⁩');
    expect(out).toContain('١٠ أصناف');
    // stripping the isolate characters gives back exactly the input
    expect(out.replace(/[⁦⁩]/g, '')).toBe('PO-000002 · ١٠ أصناف');
  });

  it('leaves a pure-Arabic title untouched', () => {
    expect(bidiIsolated('لا يوجد موردون مسجلون')).toBe('لا يوجد موردون مسجلون');
  });
});
