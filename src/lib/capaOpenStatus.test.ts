/**
 * Regression test: `verifying` IS an open CAPA, and there is exactly one
 * definition of "open" shared by the KPI and the page.
 *
 * The defect: the definition was written out twice and the copies disagreed. The
 * Quality KPI allow-listed `open, investigating, action_planned, implementing`
 * and so excluded `verifying`, while `CapasPage` used a deny-list
 * (`closed` / `effective` / `cancelled`) and therefore included it. A `verifying`
 * CAPA past its target date was drawn **overdue** on the page while the dashboard
 * reported **0** open and **0** overdue, from the same documents.
 *
 * Approved decision: `verifying` is open — the corrective actions are complete but
 * the CAPA is not signed off, and `capaTransitions` (QualityService.ts:34-43)
 * permits `verifying -> open`, so it is unresolved work.
 *
 * Preserved by this decision: `closed` and `cancelled` are terminal and not open;
 * `effective` is settled. Transition legality is untouched.
 *
 * ZERO Firestore I/O — the helper is a pure function over a status string.
 */
import { describe, it, expect } from 'vitest';
import {
  isOpenCapa,
  isSettledCapa,
  OPEN_CAPA_STATUSES,
} from './capaOpenStatus';
import type { CapaStatus } from '../types/firebase/capa';

const ALL_STATUSES: CapaStatus[] = [
  'open', 'investigating', 'action_planned', 'implementing',
  'verifying', 'effective', 'closed', 'cancelled',
];

describe('isOpenCapa', () => {
  it('counts `verifying` as OPEN (the approved decision)', () => {
    expect(isOpenCapa('verifying')).toBe(true);
  });

  it('counts the four in-flight states as open', () => {
    for (const s of ['open', 'investigating', 'action_planned', 'implementing'] as const) {
      expect(isOpenCapa(s)).toBe(true);
    }
  });

  it('does NOT count `closed` or `cancelled` as open (preserved)', () => {
    expect(isOpenCapa('closed')).toBe(false);
    expect(isOpenCapa('cancelled')).toBe(false);
  });

  it('does NOT count `effective` as open (preserved)', () => {
    expect(isOpenCapa('effective')).toBe(false);
  });

  it('classifies every member of CapaStatus — no status is unclassified', () => {
    // Pinned so adding a status to the type without deciding whether it is open
    // fails here rather than silently defaulting. `[...].sort()` copies — sorting
    // the shared array in place would reorder it for every later test.
    const expected: Record<CapaStatus, boolean> = {
      open: true,
      investigating: true,
      action_planned: true,
      implementing: true,
      verifying: true,
      effective: false,
      closed: false,
      cancelled: false,
    };
    expect([...ALL_STATUSES].sort()).toEqual(Object.keys(expected).sort());
    for (const s of ALL_STATUSES) expect(isOpenCapa(s)).toBe(expected[s]);
  });

  it('handles a missing status safely', () => {
    expect(isOpenCapa(undefined)).toBe(false);
    expect(isOpenCapa(null)).toBe(false);
    expect(isOpenCapa('')).toBe(false);
  });
});

describe('the shared list backs both the predicate and the dashboard query', () => {
  it('OPEN_CAPA_STATUSES is exactly the open set, `verifying` included', () => {
    expect([...OPEN_CAPA_STATUSES]).toEqual([
      'open', 'investigating', 'action_planned', 'implementing', 'verifying',
    ]);
  });

  it('the list and the predicate can never disagree', () => {
    for (const s of ALL_STATUSES) {
      expect(OPEN_CAPA_STATUSES.includes(s)).toBe(isOpenCapa(s));
    }
  });

  it('excludes exactly the settled statuses', () => {
    expect(ALL_STATUSES.filter((s) => !OPEN_CAPA_STATUSES.includes(s)))
      .toEqual(['effective', 'closed', 'cancelled']);
  });
});

describe('isSettledCapa', () => {
  it('is the exact inverse of isOpenCapa', () => {
    for (const s of ALL_STATUSES) {
      expect(isSettledCapa(s)).toBe(!isOpenCapa(s));
    }
  });

  it('treats a missing status as not settled', () => {
    expect(isSettledCapa(undefined)).toBe(false);
  });
});
