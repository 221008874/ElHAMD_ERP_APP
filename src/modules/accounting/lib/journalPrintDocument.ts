import type { JournalEntry } from '../../../types/firebase/journal_entries';
import type { BusinessReportData } from '../../../lib/document/model';
import { arDate } from '../../../lib/arLocale';

/**
 * The printable journal entry, as a canonical document.
 *
 * It feeds the SAME governed export pipeline as every other printed document
 * (`prepareGovernedExport` → SHA-256 + export id → audit row → print sheet with
 * the verification QR). The page's print button used `window.print()` on the
 * screen, so a printed journal entry carried no hash and left no audit-trail
 * entry at all, while every invoice, voucher and delivery print did.
 *
 * Pure and exported so the mapping (which line is a debit, what the totals are)
 * is testable without rendering the page.
 */
export function buildJournalPrintDocument(entry: JournalEntry): BusinessReportData {
  return {
    title: `قيد يومية ${entry.entryNumber}`,
    reportCode: 'journal-entry',
    // A business document, not a report: its audit gate is the document one.
    kind: 'document',
    columns: [
      { key: 'account', label: 'الحساب', type: 'text' },
      { key: 'code', label: 'الكود', type: 'text' },
      { key: 'debit', label: 'مدين', type: 'currency', aggregate: 'sum' },
      { key: 'credit', label: 'دائن', type: 'currency', aggregate: 'sum' },
      { key: 'lineDescription', label: 'البيان', type: 'text' },
    ],
    rows: entry.lines.map((line) => ({
      account: line.accountName,
      code: line.accountCode,
      // The empty side of a line stays empty rather than printing 0.00.
      debit: line.debit > 0 ? line.debit : '',
      credit: line.credit > 0 ? line.credit : '',
      lineDescription: line.description ?? '',
    })),
    totals: {
      label: 'الإجمالي',
      values: { debit: entry.totalDebit, credit: entry.totalCredit },
    },
    meta: {
      'رقم القيد': entry.entryNumber,
      'تاريخ القيد': arDate(entry.entryDate, '-'),
      'العملة': entry.currency,
      'الحالة': entry.status,
      'البيان': entry.description,
    },
    filename: `journal-entry-${entry.entryNumber}`,
  };
}
