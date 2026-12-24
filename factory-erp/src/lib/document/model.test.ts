import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  buildCanonicalDocument,
  canonicalHashInput,
  formatCellValue,
  withInferredTypes,
  type BusinessReportData,
} from './model';

vi.mock('../apiAuth', () => ({ getAuthHeaders: async () => ({}) }));
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    getGeneralSettings: async () => ({ companyName: 'مصنع الاختبار', taxId: '3001234567' }),
  },
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: { getState: () => ({ user: null }) },
}));

// The exact dataset from the specification, which states there are TWO business
// rows and whose (defective) reference metadata claimed Rows: 3.
const spec = (): BusinessReportData => ({
  title: 'دفتر الأستاذ العام',
  reportCode: 'general-ledger',
  kind: 'report',
  filename: 'general-ledger',
  columns: [
    { key: 'accountCode', label: 'رقم الحساب' },
    { key: 'accountName', label: 'الحساب' },
    { key: 'entryNumber', label: 'رقم القيد' },
    { key: 'entryDate', label: 'التاريخ', type: 'date' },
    { key: 'description', label: 'البيان' },
    { key: 'sourceModule', label: 'المصدر' },
    { key: 'sourceDocumentType', label: 'نوع المستند' },
    { key: 'debit', label: 'مدين', type: 'number', aggregate: 'sum' },
    { key: 'credit', label: 'دائن', type: 'number', aggregate: 'sum' },
    { key: 'balance', label: 'الرصيد', type: 'number', aggregate: 'none' },
  ],
  rows: [
    {
      accountCode: '1141',
      accountName: 'المواد الخام',
      entryNumber: 'JE-000024',
      entryDate: '2026-09-28',
      description: 'GR-000013 - Probe Widget (10 × 20)',
      sourceModule: 'procurement',
      sourceDocumentType: 'purchase_receipt',
      debit: 200,
      credit: 0,
      balance: 200,
    },
    {
      accountCode: '2110',
      accountName: 'حسابات الدفع',
      entryNumber: 'JE-000024',
      entryDate: '2026-09-28',
      description: 'Goods Receipt GR-000013 - Probe Supplier',
      sourceModule: 'procurement',
      sourceDocumentType: 'purchase_receipt',
      debit: 0,
      credit: 200,
      balance: -200,
    },
  ],
});

describe('canonical model', () => {
  it('reports the number of DATA rows, not the number of hashed lines', () => {
    const model = buildCanonicalDocument(spec());
    expect(model.rows).toHaveLength(2);
    expect(model.rowCount).toBe(2);
    // The hashed payload legitimately has a header line, which is why the
    // published row count must be passed explicitly.
    expect(canonicalHashInput(model).split('\n')).toHaveLength(3);
  });

  it('is a pure function of the data: same input, byte-identical canonical string', () => {
    const a = canonicalHashInput(buildCanonicalDocument(spec()));
    const b = canonicalHashInput(buildCanonicalDocument(spec()));
    expect(a).toBe(b);
    expect(a.split('\n')).toHaveLength(3);
    expect(a.split('\n')[0]).toBe(
      'رقم الحسابالحسابرقم القيدالتاريخالبيانالمصدرنوع المستندمديندائنالرصيد',
    );
    expect(a.split('\n')[1]).toContain('200.00');
  });

  it('keeps the header out of the data rows and the data rows out of the header', () => {
    const model = buildCanonicalDocument(spec());
    expect(model.rows[0]?.byKey.accountName?.text).toBe('المواد الخام');
    expect(model.rows[0]?.byKey.description?.text).toContain('Probe Widget');
    expect(model.rows[1]?.byKey.description?.text).toContain('Probe Supplier');
  });

  it('derives a totals row only for columns marked aggregate', () => {
    const model = buildCanonicalDocument(spec());
    expect(model.totals?.label).toBe('الإجمالي');
    expect(model.totals?.byKey.debit).toBe('200.00');
    expect(model.totals?.byKey.credit).toBe('200.00');
    // `balance` is a running total, so summing it would be meaningless.
    expect(model.totals?.byKey.balance).toBeUndefined();
  });

  it('honours an explicit totals override', () => {
    const model = buildCanonicalDocument({
      ...spec(),
      totals: { label: 'إجمالي الحركة', values: { debit: 200, credit: 200 } },
    });
    expect(model.totals?.label).toBe('إجمالي الحركة');
    expect(model.totals?.byKey.debit).toBe('200.00');
  });

  it('infers number only from real numbers, never from numeric-looking text', () => {
    const columns = withInferredTypes(
      [
        { key: 'phone', label: 'الهاتف' },
        { key: 'qty', label: 'الكمية' },
        { key: 'flag', label: 'العلم' },
      ],
      [
        { phone: '01001234567', qty: 2, flag: true },
        { phone: '01100000000', qty: 3, flag: false },
      ],
    );
    const typeOf = (key: string) => columns.find((c) => c.key === key)?.type;
    // A numeric-looking string is an identifier far more often than an amount:
    // typing it as a number would drop the leading zero and add grouping.
    expect(typeOf('phone')).toBeUndefined();
    expect(typeOf('qty')).toBe('number');
    // Booleans render as نعم/لا; as numbers they would render 1/0.
    expect(typeOf('flag')).toBeUndefined();
  });

  it('sanitises the filename once, for every renderer', () => {
    const model = buildCanonicalDocument({ ...spec(), filename: 'تقارير/المخزون 2026' });
    expect(model.filename).toBe('تقارير-المخزون-2026');
  });

  it('picks landscape past the column threshold and portrait before it', () => {
    const many = buildCanonicalDocument({
      ...spec(),
      columns: Array.from({ length: 9 }, (_, i) => ({ key: 'k' + i, label: 'عمود ' + i })),
    });
    const few = buildCanonicalDocument({
      ...spec(),
      columns: Array.from({ length: 4 }, (_, i) => ({ key: 'k' + i, label: 'عمود ' + i })),
    });
    expect(many.orientation).toBe('landscape');
    expect(few.orientation).toBe('portrait');
  });
});

describe('locale-independent formatting', () => {
  it('groups thousands without Intl, so the hash cannot vary by machine locale', () => {
    expect(formatCellValue(1234567.5, 'number')).toBe('1,234,567.50');
    expect(formatCellValue(-1234.5, 'number')).toBe('-1,234.50');
    expect(formatCellValue(200, 'integer')).toBe('200');
    expect(formatCellValue(0, 'number')).toBe('0.00');
    expect(formatCellValue(12.345, 'percent')).toBe('12.35%');
  });

  it('renders dates in UTC so they match what the existing CSV emitted', () => {
    expect(formatCellValue('2026-09-28', 'date')).toBe('2026-09-28');
    expect(formatCellValue(new Date(Date.UTC(2026, 8, 28, 23, 59)), 'date')).toBe('2026-09-28');
    expect(formatCellValue(new Date(Date.UTC(2026, 8, 28, 9, 5)), 'datetime')).toBe('2026-09-28 09:05');
  });

  it('accepts a Firestore Timestamp-like object', () => {
    const ts = { toDate: () => new Date(Date.UTC(2026, 8, 28)) };
    expect(formatCellValue(ts, 'date')).toBe('2026-09-28');
  });

  it('tolerates pre-formatted numeric strings instead of zeroing them', () => {
    expect(formatCellValue('1,234.50', 'number')).toBe('1,234.50');
    expect(formatCellValue('', 'number')).toBe('');
    expect(formatCellValue(null, 'number')).toBe('');
    expect(formatCellValue('غير رقم', 'number')).toBe('غير رقم');
  });

  it('renders a nested object as JSON instead of a silent blank', () => {
    // Objects without toDate() used to vanish from every export format with no
    // signal at all; the data is kept visible instead.
    expect(formatCellValue({ nested: { a: 1 } }, 'text')).toBe('{"nested":{"a":1}}');
    expect(formatCellValue([1, 2], 'text')).toBe('[1,2]');
  });

  it('cannot be made to forge a row break, so two datasets cannot collide', () => {
    const oneCellWithNewline = buildCanonicalDocument({
      ...spec(),
      rows: [{ accountCode: 'a\nb', accountName: 'x', entryNumber: '', entryDate: '', description: '', sourceModule: '', sourceDocumentType: '', debit: 0, credit: 0, balance: 0 }],
    });
    // The embedded newline is escaped, so it cannot open a new canonical line.
    expect(canonicalHashInput(oneCellWithNewline).split('\n')).toHaveLength(2);

    // The collision this prevents: one cell holding "a\nb" must NOT serialise
    // the same as two cells holding "a" and "b".
    const twoCells = buildCanonicalDocument({
      ...spec(),
      columns: [{ key: 'v', label: 'قيمة' }],
      rows: [{ v: 'a' }, { v: 'b' }],
    });
    const oneCell = buildCanonicalDocument({
      ...spec(),
      columns: [{ key: 'v', label: 'قيمة' }],
      rows: [{ v: 'a\nb' }],
    });
    expect(canonicalHashInput(oneCell)).not.toBe(canonicalHashInput(twoCells));
  });
});
