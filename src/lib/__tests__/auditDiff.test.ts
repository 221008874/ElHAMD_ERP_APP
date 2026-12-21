/**
 * G10 — audit before/after diff helper tests.
 *
 * Covers the drawer contract: new financial entries render field rows
 * (field label, before → after); old entries without the fields render
 * exactly as before (flat stored-details list, nothing dropped).
 */
import { describe, it, expect } from 'vitest';
import {
  diffFieldMaps,
  extractRelatedDiffs,
  formatAuditValue,
  prettyAuditField,
  remainingDetailEntries,
} from '../auditDiff';

describe('prettyAuditField', () => {
  it('splits camelCase into words', () => {
    expect(prettyAuditField('paidAmount')).toBe('Paid Amount');
    expect(prettyAuditField('postedEntryId')).toBe('Posted Entry Id');
    expect(prettyAuditField('status')).toBe('Status');
  });
});

describe('formatAuditValue', () => {
  it('renders primitives and missing values', () => {
    expect(formatAuditValue('posted')).toBe('posted');
    expect(formatAuditValue(100)).toBe('100');
    expect(formatAuditValue(false)).toBe('false');
    expect(formatAuditValue(null)).toBe('—');
    expect(formatAuditValue(undefined)).toBe('—');
  });

  it('renders Date and Firestore-Timestamp shapes as ISO', () => {
    const d = new Date('2026-06-20T00:00:00.000Z');
    expect(formatAuditValue(d)).toBe('2026-06-20T00:00:00.000Z');
    expect(formatAuditValue({ toDate: () => d })).toBe('2026-06-20T00:00:00.000Z');
  });

  it('truncates long objects', () => {
    const big = { items: Array.from({ length: 50 }, (_, i) => `item-${i}`) };
    const out = formatAuditValue(big);
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBe(201);
  });
});

describe('diffFieldMaps', () => {
  it('returns one row per changed after-key with before → after text', () => {
    const rows = diffFieldMaps(
      { status: 'matched', total: 100 },
      { status: 'posted', postedEntryId: 'mock-3' },
    );
    expect(rows).toEqual([
      { key: 'status', label: 'Status', before: 'matched', after: 'posted' },
      { key: 'postedEntryId', label: 'Posted Entry Id', before: '—', after: 'mock-3' },
    ]);
  });

  it('skips unchanged keys and before-only context keys', () => {
    const rows = diffFieldMaps(
      { status: 'draft', invoiceNumber: 'SI-001', total: 100 },
      { status: 'draft', total: 100 },
    );
    expect(rows).toEqual([]);
  });

  it('renders whole-doc before snapshots as changed-fields diffs', () => {
    // Pre-existing updateWithAudit convention: before = whole stored doc,
    // after = written payload.
    const rows = diffFieldMaps(
      { id: 'inv-1', status: 'draft', total: 100, paidAmount: 0 },
      { status: 'cancelled' },
    );
    expect(rows).toEqual([
      { key: 'status', label: 'Status', before: 'draft', after: 'cancelled' },
    ]);
  });

  it('returns [] when either side is absent (old entries predate the feature)', () => {
    expect(diffFieldMaps(undefined, { status: 'posted' })).toEqual([]);
    expect(diffFieldMaps({ status: 'draft' }, undefined)).toEqual([]);
    expect(diffFieldMaps(undefined, undefined)).toEqual([]);
    expect(diffFieldMaps('draft', { status: 'posted' })).toEqual([]);
  });
});

describe('extractRelatedDiffs', () => {
  it('expands the invoices map into per-invoice row groups', () => {
    const related = extractRelatedDiffs({
      invoices: {
        'inv-1': {
          before: { paidAmount: 0, balance: 100, status: 'posted' },
          after: { paidAmount: 100, balance: 0, status: 'paid' },
        },
      },
    });
    expect(related).toHaveLength(1);
    expect(related[0]!.resourceId).toBe('inv-1');
    expect(related[0]!.rows.map((r) => r.key)).toEqual(['paidAmount', 'balance', 'status']);
    expect(related[0]!.rows[0]).toMatchObject({ label: 'Paid Amount', before: '0', after: '100' });
  });

  it('is graceful when invoices is absent or malformed', () => {
    expect(extractRelatedDiffs({})).toEqual([]);
    expect(extractRelatedDiffs(undefined)).toEqual([]);
    expect(extractRelatedDiffs(null)).toEqual([]);
    expect(extractRelatedDiffs({ invoices: 'nope' })).toEqual([]);
    expect(extractRelatedDiffs({ invoices: { 'inv-1': 'nope' } })).toEqual([]);
    expect(extractRelatedDiffs({ invoices: { 'inv-1': { before: { a: 1 }, after: { a: 1 } } } })).toEqual([]);
  });
});

describe('remainingDetailEntries', () => {
  it('keeps old entries intact: every stored entry, none dropped', () => {
    const details = { invoiceNumber: 'SI-001', supplierId: 'sup-1', total: 100 };
    expect(remainingDetailEntries(details, new Set())).toEqual([
      { label: 'invoiceNumber', value: 'SI-001' },
      { label: 'supplierId', value: 'sup-1' },
      { label: 'total', value: '100' },
    ]);
  });

  it('hides diff structure keys and keys already shown as diff rows', () => {
    const details = {
      invoiceNumber: 'SI-001',
      status: 'posted',
      before: { status: 'matched' },
      after: { status: 'posted', postedEntryId: 'mock-3' },
      invoices: {},
    };
    expect(remainingDetailEntries(details, new Set(['status']))).toEqual([
      { label: 'invoiceNumber', value: 'SI-001' },
    ]);
  });

  it('returns [] for absent details', () => {
    expect(remainingDetailEntries(undefined, new Set())).toEqual([]);
    expect(remainingDetailEntries(null, new Set())).toEqual([]);
  });
});
