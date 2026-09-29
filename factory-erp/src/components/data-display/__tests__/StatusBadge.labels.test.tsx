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

describe('StatusBadge Arabic label coverage', () => {
  it('found the status unions to check (guards the extractor itself)', () => {
    // If this fails the extractor is broken and the coverage tests below would
    // pass vacuously over an empty set.
    expect(Object.keys(UNIONS).length).toBeGreaterThan(20);
    expect(ALL_STATUSES.length).toBeGreaterThan(50);
  });

  it('every member of every status union has an Arabic label', () => {
    // Render one badge per status and collect the visible text. A status with no
    // label renders as "\u26A0 <token>" (the loud fallback), so the marker is
    // what we assert against rather than reaching into the module internals.
    const missing: string[] = [];

    for (const status of ALL_STATUSES) {
      const { unmount } = render(<StatusBadge status={status} />);
      const text = screen.getByText(/\S/).textContent ?? '';
      if (text.startsWith('⚠')) missing.push(status);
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
      const { unmount } = render(<StatusBadge status={status} />);
      const text = screen.getByText(/\S/).textContent ?? '';
      expect(text, `"${status}" must not fall through to the raw-token fallback`).not.toMatch(/^⚠/);
      // An Arabic label contains no ASCII letters, which is a cheap and
      // language-independent way to assert it was actually translated.
      expect(text, `"${status}" label should be Arabic, got "${text}"`).not.toMatch(/[A-Za-z]/);
      unmount();
    }
  });

  it('falls back loudly and visibly for an unknown status', () => {
    render(<StatusBadge status="a_status_that_does_not_exist" />);
    // The point of the marker is that an untranslated status is noticeable in
    // the UI rather than reading as a legitimate English word.
    expect(screen.getByText(/\u26A0/).textContent).toContain('a_status_that_does_not_exist');
  });

  it('resolves labels case-insensitively', () => {
    render(<StatusBadge status="MATCHED" />);
    expect(screen.getByText(/^مطابق$/)).toBeTruthy();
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
      const { unmount } = render(<StatusBadge status={status} />);
      const text = screen.getByText(/\S/).textContent ?? '';
      expect(text.startsWith('\u26A0'), `"${status}" is rendered by StatusBadge but has no label`).toBe(false);
      unmount();
    }
  });
});
