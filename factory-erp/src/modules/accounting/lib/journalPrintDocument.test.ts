/**
 * The printable journal entry.
 *
 * This is the mapping that used to not exist at all: the page printed the
 * SCREEN with `window.print()`, so the paper carried no hash and left no audit
 * row. The test pins the two things that make the governed print meaningful:
 * the document identity (`kind: 'document'` + a machine `reportCode` the audit
 * endpoint accepts) and the ledger figures (each line on its own side, totals
 * from the entry header).
 */
import { describe, it, expect } from 'vitest';
import { buildJournalPrintDocument } from './journalPrintDocument';
import type { JournalEntry } from '../../../types/firebase/journal_entries';

const entry = {
  id: 'je-1',
  entryNumber: 'JE-000042',
  entryDate: new Date('2026-12-23T00:00:00Z'),
  currency: 'EGP',
  status: 'posted',
  description: 'صرف مواد لأمر الإنتاج PO-1',
  totalDebit: 150,
  totalCredit: 150,
  lines: [
    { id: 'l1', accountId: 'a1', accountCode: '1145', accountName: 'مخزون تحت التشغيل', debit: 150, credit: 0, description: 'مواد' },
    { id: 'l2', accountId: 'a2', accountCode: '1141', accountName: 'المواد الخام', debit: 0, credit: 150, description: '' },
  ],
} as unknown as JournalEntry;

describe('buildJournalPrintDocument', () => {
  it('is a business document with a machine code the audit endpoint accepts', () => {
    const doc = buildJournalPrintDocument(entry);
    expect(doc.kind).toBe('document');
    expect(doc.reportCode).toBe('journal-entry');
    // `/^[A-Za-z0-9_.:-]{1,100}$/` on the server -- an Arabic title here would
    // be refused with 400 and the print would lose its verification block.
    expect(doc.reportCode).toMatch(/^[A-Za-z0-9_.:-]{1,100}$/);
  });

  it('puts each line on its own side and leaves the other side empty', () => {
    const doc = buildJournalPrintDocument(entry);
    expect(doc.rows).toEqual([
      { account: 'مخزون تحت التشغيل', code: '1145', debit: 150, credit: '', lineDescription: 'مواد' },
      { account: 'المواد الخام', code: '1141', debit: '', credit: 150, lineDescription: '' },
    ]);
  });

  it('carries the entry header totals and metadata', () => {
    const doc = buildJournalPrintDocument(entry);
    expect(doc.totals).toEqual({ label: 'الإجمالي', values: { debit: 150, credit: 150 } });
    expect(doc.meta).toMatchObject({
      'رقم القيد': 'JE-000042',
      'العملة': 'EGP',
      'الحالة': 'posted',
      'البيان': 'صرف مواد لأمر الإنتاج PO-1',
    });
  });

  it('declares money columns as currency with a summed totals row', () => {
    const doc = buildJournalPrintDocument(entry);
    const debit = doc.columns.find((c) => c.key === 'debit');
    expect(debit).toMatchObject({ type: 'currency', aggregate: 'sum' });
  });
});
