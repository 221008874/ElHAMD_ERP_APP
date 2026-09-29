import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { StatusBadge } from '../StatusBadge';

/**
 * Values passed to StatusBadge that are not members of any `*Status` /
 * `*State` union. Every call site in `src/modules/**` passes either a status
 * union member, a `*Status` field, or one of these two literals (for
 * `isActive`-style boolean flags). Kept explicit so adding a new literal at a
 * call site without a label is a deliberate, visible decision.
 *
 * NOT included: other string-literal unions in the type layer
 * (`PaymentMethod`, `ZoneType`, `AccountCategory`, `CashFlowCategory`, ...)
 * because those are rendered by selects and their own label maps, never by
 * StatusBadge. Labelling them here would be dead entries.
 */
const NON_UNION_STATUSES = ['active', 'inactive'] as const;

/**
 * `export type <Name>Status = 'a' | 'b' | ...;` and the `...State` equivalent.
 * Multi-line unions are the norm in this codebase, so the body is captured up
 * to the terminating semicolon rather than to the end of the line.
 */
function extractStatusUnions(): Record<string, string[]> {
  const dir = join(process.cwd(), 'src', 'types', 'firebase');
  const out: Record<string, string[]> = {};

  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(join(dir, file), 'utf8');
    const re = /export type (\w*(?:Status|State))\s*=\s*([^;]+);/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const members = [...m[2].matchAll(/'([a-z_0-9]+)'/g)].map((x) => x[1]);
      if (members.length > 1) out[m[1]] = members;
    }
  }
  return out;
}

const UNIONS = extractStatusUnions();
const ALL_STATUSES = [...new Set(Object.values(UNIONS).flat())];

/**
 * The unlabelled-status marker is the warning icon in the fallback branch. It
 * used to be the literal U+26A0 glyph, but a text glyph inherits the cell's
 * font and is announced as punctuation by some screen readers, so it is now an
 * inline `<svg>` — which makes it trivially distinguishable from the labelled
 * branch (a label renders as text only, never as an icon). This is the test's
 * structural stand-in for "did this status fall through to the raw token?".
 */
function hasWarningIcon(container: HTMLElement): boolean {
  return container.querySelector('span > svg') !== null;
}

describe('StatusBadge Arabic label coverage', () => {
  it('found the status unions to check (guards the extractor itself)', () => {
    // If this fails the extractor is broken and the coverage tests below would
    // pass vacuously over an empty set.
    expect(Object.keys(UNIONS).length).toBeGreaterThan(20);
    expect(ALL_STATUSES.length).toBeGreaterThan(50);
  });

  it('every member of every status union has an Arabic label', () => {
    // Render one badge per status and check which ones hit the raw-token
    // fallback. A status with no label renders the warning icon plus the
    // untranslated token, so the icon is what we assert against rather than
    // reaching into the module internals.

    const missing: string[] = [];

    for (const status of ALL_STATUSES) {
      const { container, unmount } = render(<StatusBadge status={status} />);
      if (hasWarningIcon(container)) missing.push(status);
      unmount();
    }

    expect(
      missing,
      `these statuses render as raw English because statusLabelsAr has no entry. `
        + `Add them to statusLabelsAr in src/components/data-display/StatusBadge.tsx: ${missing.join(', ')}`,
    ).toEqual([]);
  });

  it('covers the 14 statuses that previously shipped untranslated', () => {
    // Regression lock for the concrete defect: these 14 were members of a
    // status union with no Arabic label, so they rendered as the bare English
    // token inside an otherwise-Arabic table cell.
    const regression = [
      'matched', 'counted', 'consumed', 'reserved', 'released', 'awarded',
      'reconciled', 'frozen', 'converted', 'exhausted', 'partially_matched',
      'partially_delivered', 'partially_completed', 'unmatched',
    ];

    for (const status of regression) {
      const { container, unmount } = render(<StatusBadge status={status} />);
      const text = screen.getByText(/\S/).textContent ?? '';
      expect(hasWarningIcon(container), `"${status}" must not fall through to the raw-token fallback`).toBe(false);
      expect(text, `"${status}" must not fall through to the raw-token fallback`).not.toMatch(/^⚠/);
      // An Arabic label contains no ASCII letters, which is a cheap and
      // language-independent way to assert it was actually translated.
      expect(text, `"${status}" label should be Arabic, got "${text}"`).not.toMatch(/[A-Za-z]/);
      unmount();
    }
  });

  it('falls back loudly and visibly for an unknown status', () => {
    const { container } = render(<StatusBadge status="a_status_that_does_not_exist" />);
    // The point of the marker is that an untranslated status is noticeable in
    // the UI rather than reading as a legitimate English word. The marker is an
    // inline <svg> rather than the old U+26A0 text glyph (which inherited the
    // cell's font and was announced as punctuation), so it is asserted
    // structurally rather than by its old literal character.
    expect(hasWarningIcon(container)).toBe(true);
    expect(container.textContent).toContain('a_status_that_does_not_exist');
  });


  it('resolves labels case-insensitively', () => {
    render(<StatusBadge status="MATCHED" />);
    expect(screen.getByText(/^مطابق$/)).toBeTruthy();
  });

  it('isolates the raw token so the surrounding RTL cell cannot reorder it', () => {
    const { container } = render(<StatusBadge status="a_status_that_does_not_exist" />);
    // The token is a Latin identifier inside an Arabic table cell; without a
    // `dir="ltr"` isolate the bidi algorithm reorders around it and it becomes
    // unreadable.
    const bdi = container.querySelector('bdi');
    expect(bdi).not.toBeNull();
    expect(bdi!.getAttribute('dir')).toBe('ltr');
    expect(bdi!.textContent).toBe('a_status_that_does_not_exist');
  });

  it('a labelled status renders no warning icon and no isolate', () => {
    const { container } = render(<StatusBadge status="posted" />);
    expect(hasWarningIcon(container)).toBe(false);
    expect(container.querySelector('bdi')).toBeNull();
  });
});

/**
 * Row-height alignment (audit D2). The pill is the tallest fixed element in most
 * rows; with no `whitespace-nowrap`, a long Arabic status ("تم الاستلام",
 * "تسليم جزئي", "إرجاع للمورد") wrapped onto two lines and the row grew to fit
 * it, so one row was visibly taller than every other row in the table.
 */
describe('StatusBadge pill layout', () => {
  // Real statuses whose Arabic labels are the longest in the map — these are the
  // ones that wrapped.
  const LONG_LABELS = ['received', 'partially_delivered', 'return_to_supplier', 'partially_received'];

  it('never wraps and never shrinks, whatever the label length', () => {
    for (const status of LONG_LABELS) {
      const { container, unmount } = render(<StatusBadge status={status} />);
      const cls = container.querySelector('span')!.className;
      expect(cls, `"${status}" must not be allowed to wrap`).toContain('whitespace-nowrap');
      expect(cls, `"${status}" must not be allowed to wrap`).not.toContain('whitespace-normal');
      // Without `shrink-0` a narrow column squeezed the pill until it wrapped
      // anyway.
      expect(cls, `"${status}" pill must not shrink`).toContain('shrink-0');
      unmount();
    }
  });

  it('keeps the single-line label text intact for a long Arabic status', () => {
    const { container } = render(<StatusBadge status="partially_delivered" />);
    // "تسليم جزئي" is the real label; the assertion is that the whole phrase is
    // present as one text run rather than split across wrapped lines.
    expect(container.querySelector('span')!.textContent).toBe('تسليم جزئي');
  });
});

describe('StatusBadge variant map parity', () => {
  it('every status with an Arabic label also has a colour variant', () => {
    // A missing variant falls back to `inactive` (grey), so a new status would
    // look inert rather than obviously wrong. The component exposes no colour
    // prop, so parity is asserted through the rendered class list: every
    // variant carries a `dark:text-*` colour utility.
    const withoutVariant: string[] = [];
    for (const status of ALL_STATUSES) {
      const { container, unmount } = render(<StatusBadge status={status} />);
      const cls = container.querySelector('span')?.className ?? '';
      if (!cls.includes('dark:text-')) withoutVariant.push(status);
      unmount();
    }
    expect(withoutVariant).toEqual([]);
  });

  it('the explicitly declared non-union statuses are all labelled', () => {
    for (const status of NON_UNION_STATUSES) {
      const { container, unmount } = render(<StatusBadge status={status} />);
      const text = screen.getByText(/\S/).textContent ?? '';
      expect(hasWarningIcon(container), `"${status}" is rendered by StatusBadge but has no label`).toBe(false);
      expect(text.startsWith('⚠'), `"${status}" is rendered by StatusBadge but has no label`).toBe(false);
      unmount();
    }

  });
});
