import { describe, it, expect, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { buildCanonicalDocument, type BusinessReportData } from './model';
import { buildFactoryDocumentIdentity, type FactoryDocumentIdentity } from './identity';
import { buildXlsxWorkbook } from './renderXlsx';

vi.mock('../apiAuth', () => ({ getAuthHeaders: async () => ({}) }));
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    getGeneralSettings: async () => ({
      companyName: 'مصنع الهمد',
      companyNameEn: 'ELHAMD Factory',
      taxId: '3001234567',
      address: 'المنصورة - الجمهورية',
      contactPhone: '0100000000',
      contactEmail: 'info@elhamd.example',
    }),
  },
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: {
    getState: () => ({ user: { id: 'u1', displayName: 'محمد', email: 'm@x.com', roleId: 'admin' } }),
  },
}));

const data = (): BusinessReportData => ({
  title: 'دفتر الأستاذ العام',
  subtitle: 'من 2026-09-01 إلى 2026-09-30',
  reportCode: 'general-ledger',
  kind: 'report',
  filename: 'general-ledger',
  orientation: 'landscape',
  meta: { الفترة: 'سبتمبر 2026', الحساب: '1141' },
  columns: [
    { key: 'accountCode', label: 'رقم الحساب' },
    { key: 'accountName', label: 'الحساب' },
    { key: 'entryNumber', label: 'رقم القيد' },
    { key: 'entryDate', label: 'التاريخ', type: 'date' },
    { key: 'description', label: 'البيان' },
    { key: 'debit', label: 'مدين', type: 'number', aggregate: 'sum' },
    { key: 'credit', label: 'دائن', type: 'number', aggregate: 'sum' },
  ],
  rows: [
    { accountCode: '1141', accountName: 'المواد الخام', entryNumber: 'JE-000024', entryDate: '2026-09-28', description: 'GR-000013 - Probe Widget (10 × 20)', debit: 200, credit: 0 },
    { accountCode: '2110', accountName: 'حسابات الدفع', entryNumber: 'JE-000024', entryDate: '2026-09-28', description: 'Goods Receipt GR-000013 - Probe Supplier', debit: 0, credit: 200 },
  ],
});

async function build() {
  const model = buildCanonicalDocument(data());
  const identity = await buildFactoryDocumentIdentity(model);
  const workbook = buildXlsxWorkbook(ExcelJS, model, identity);
  return { model, identity, workbook };
}

function findRow(sheet: ExcelJS.Worksheet, predicate: (values: unknown[]) => boolean): ExcelJS.Row | undefined {
  for (let i = 1; i <= sheet.rowCount; i += 1) {
    const values = sheet.getRow(i).values as unknown[];
    if (predicate(values)) return sheet.getRow(i);
  }
  return undefined;
}

describe('XLSX renderer', () => {
  it('creates exactly two sheets: the business sheet and the export-info sheet', async () => {
    const { workbook } = await build();
    expect(workbook.worksheets).toHaveLength(2);
    expect(workbook.worksheets.map((w) => w.name)).toContain('معلومات التصدير');
  });

  it('keeps export metadata OFF the business sheet', async () => {
    const { workbook, identity } = await build();
    const business = workbook.worksheets[0]!;

    // No cell in the business table may carry an export-metadata key.
    const tableKeys = ['export_id', 'generated_at_utc', 'sha256', 'generated_by', 'verify', 'rows'];
    for (let r = 1; r <= business.rowCount; r += 1) {
      const values = (business.getRow(r).values as unknown[]).map((v) =>
        v === null || v === undefined ? '' : String(v),
      );
      for (const key of tableKeys) {
        // The verification strip is allowed, but only BELOW the table.
        const startsWithKey = values.some((v) => v.startsWith(key + ':'));
        if (startsWithKey) {
          const isHash = values.some((v) => v.includes(identity.sha256));
          expect(isHash, `row ${r} carries ${key} — must be the strip, not a data row`).toBe(true);
        }
      }
    }
  });

  it('never writes metadata as a business row inside the data table', async () => {
    const { workbook } = await build();
    const business = workbook.worksheets[0]!;
    const headerIdx = (() => {
      for (let i = 1; i <= business.rowCount; i += 1) {
        if ((business.getRow(i).getCell(1).value as string) === 'رقم الحساب') return i;
      }
      return -1;
    })();
    expect(headerIdx).toBeGreaterThan(0);

    // Exactly two data rows follow the header, then the totals row.
    const r1 = (business.getRow(headerIdx + 1).getCell(2).value as string) ?? '';
    const r2 = (business.getRow(headerIdx + 2).getCell(2).value as string) ?? '';
    expect(r1).toBe('المواد الخام');
    expect(r2).toBe('حسابات الدفع');
    expect(business.getRow(headerIdx + 3).getCell(1).value).toBe('الإجمالي');
  });

  it('puts the full verification block on the export-info sheet', async () => {
    const { workbook, identity } = await build();
    const info = workbook.worksheets[1]!;
    const all = collectText(info);
    expect(all).toContain(identity.sha256);
    expect(all).toContain(identity.exportId);
    expect(all).toContain('عدد صفوف البيانات');
    expect(all).toContain('لا يُعتبر هذا المستند صحيحاً');
    // The row count must be the DATA row count, never the hashed line count.
    const pair = findRow(info, (v) => v[1] === 'عدد صفوف البيانات');
    expect(pair?.getCell(2).value).toBe('2');
  });

  it('is right-to-left with a frozen, repeating header row', async () => {
    const { workbook } = await build();
    const business = workbook.worksheets[0]!;
    expect(business.views[0]?.rightToLeft).toBe(true);
    expect(business.views[0]?.state).toBe('frozen');
    expect(business.pageSetup.printTitlesRow).toMatch(/^\d+:\d+$/);
  });

  it('configures the print area, A4 and the requested orientation', async () => {
    const { workbook } = await build();
    const ps = workbook.worksheets[0]!.pageSetup;
    expect(ps.paperSize).toBe(9);
    expect(ps.orientation).toBe('landscape');
    expect(ps.fitToPage).toBe(true);
    expect(ps.fitToWidth).toBe(1);
    expect(ps.fitToHeight).toBe(0);
    expect(ps.printArea).toMatch(/^A1:[A-Z]+\d+$/);
  });

  it('auto-filters the header through the last data row, excluding the totals row', async () => {
    const { workbook } = await build();
    const business = workbook.worksheets[0]!;
    expect(business.autoFilter).toBeDefined();
    const headerIdx = business.autoFilter!.from.row;
    // The filter must stop one row before the totals row.
    expect(business.autoFilter!.to.row).toBe(headerIdx + 2);
  });

  it('writes numbers as real numbers and dates as text, so the hash value is what displays', async () => {
    const { workbook } = await build();
    const business = workbook.worksheets[0]!;
    const row = findRow(business, (v) => v[2] === 'المواد الخام')!;
    const debit = row.getCell(6);
    expect(typeof debit.value).toBe('number');
    expect(debit.value).toBe(200);
    expect(debit.numFmt).toBe('#,##0.00');
    const date = row.getCell(4);
    expect(date.value).toBe('2026-09-28');
    expect(date.numFmt).toBe('@');
  });

  it('uses only greyscale fills, so nothing depends on colour', async () => {
    const { workbook } = await build();
    for (const sheet of workbook.worksheets) {
      sheet.eachRow((row) => {
        row.eachCell({ includeEmpty: false }, (cell) => {
          const fill = cell.fill as { type?: string; fgColor?: { argb?: string } } | undefined;
          if (fill?.type === 'pattern' && fill.fgColor?.argb) {
            const argb = fill.fgColor.argb.toUpperCase();
            expect(argb.slice(2)).toMatch(/^[0-9A-F]{6}$/);
            // R === G === B for every fill in the workbook.
            const r = parseInt(argb.slice(2, 4), 16);
            const g = parseInt(argb.slice(4, 6), 16);
            const b = parseInt(argb.slice(6, 8), 16);
            expect(g, `fill ${argb} is not greyscale`).toBe(r);
            expect(b, `fill ${argb} is not greyscale`).toBe(r);
          }
        });
      });
    }
  });

  it('sanitises an illegal sheet name instead of throwing', async () => {
    const model = buildCanonicalDocument({ ...data(), title: 'تقرير/المبيعات: 2026 [نسخة]' });
    const identity = await buildFactoryDocumentIdentity(model);
    const workbook = buildXlsxWorkbook(ExcelJS, model, identity);
    const business = workbook.worksheets[0]!;
    expect(business.name).toBe('تقرير-المبيعات- 2026 -نسخة-');
    expect(business.name).not.toMatch(/[\\/*?:[\]]/);
  });

  it('writes totals as numbers from the COLUMN type, even with no data rows', async () => {
    // The first data row used to supply the totals cell's type; with zero rows
    // there is no first row, so a numeric total silently became text.
    const model = buildCanonicalDocument({
      ...data(),
      rows: [],
      totals: { label: 'الإجمالي', values: { debit: 200, credit: 0 } },
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const business = buildXlsxWorkbook(ExcelJS, model, identity).worksheets[0]!;
    const totalsRow = findRow(business, (v) => v[1] === 'الإجمالي')!;
    const debit = totalsRow.getCell(6);
    expect(debit.value).toBe(200);
    expect(debit.numFmt).toBe('#,##0.00');
  });

  it('keeps a percent total numeric instead of dropping it to text', async () => {
    const model = buildCanonicalDocument({
      ...data(),
      columns: [
        { key: 'item', label: 'البند' },
        { key: 'pct', label: 'النسبة', type: 'percent', aggregate: 'sum' },
      ],
      rows: [{ item: 'أ', pct: 10 }, { item: 'ب', pct: 20 }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const business = buildXlsxWorkbook(ExcelJS, model, identity).worksheets[0]!;
    const totalsRow = findRow(business, (v) => v[1] === 'الإجمالي')!;
    const percent = totalsRow.getCell(2);
    expect(percent.value).toBe(30);
    expect(percent.numFmt).toBe('0.00"%"');
  });

  it('shows an explicit empty state instead of a header with nothing under it', async () => {
    const model = buildCanonicalDocument({ ...data(), rows: [] });
    const identity = await buildFactoryDocumentIdentity(model);
    const business = buildXlsxWorkbook(ExcelJS, model, identity).worksheets[0]!;

    const empty = findRow(business, (v) => v[1] === 'لا توجد بيانات لعرضها');
    expect(empty).toBeDefined();
    // The message row is not a filterable business record.
    expect(business.autoFilter).toBeFalsy();
  });

  it('carries document properties, so the file is attributed outside the app', async () => {
    const { workbook, identity } = await build();
    expect(workbook.title).toBe('دفتر الأستاذ العام');
    expect(workbook.company).toBe('مصنع الهمد');
    expect(workbook.keywords).toBe(identity.exportId);
    expect(workbook.description).toContain(identity.sha256);
  });

  it('sizes a numeric column tightly and a prose column from its content', async () => {
    const { workbook } = await build();
    const business = workbook.worksheets[0]!;
    // debit/credit are numbers: a fixed, tight width instead of header-driven.
    expect(business.getColumn(6).width).toBe(16);
    expect(business.getColumn(7).width).toBe(16);
    // The description column is prose and gets more room than a number column.
    expect(business.getColumn(5).width).toBeGreaterThan(16);
  });

  it('records the issue details on the export-info sheet', async () => {
    const { workbook } = await build();
    const info = collectText(workbook.worksheets[1]!);
    expect(info).toContain('بيانات الإصدار');
    expect(info).toContain('أصدره');
    expect(info).toContain('محمد');
    expect(info).toContain('الاعتماد (ختم حي)');
  });

  it('round-trips through the real xlsx writer', async () => {
    const { model, identity, workbook } = await build();
    const buffer = await workbook.xlsx.writeBuffer();
    expect(buffer.byteLength).toBeGreaterThan(2000);

    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.load(buffer as ArrayBuffer);
    expect(reloaded.worksheets).toHaveLength(2);

    const business = reloaded.worksheets[0]!;
    const row = findRow(business, (v) => v[2] === 'المواد الخام')!;
    expect(row.getCell(6).value).toBe(200);
    expect(row.getCell(4).value).toBe('2026-09-28');
    expect(reloaded.worksheets[1]!.name).toBe('معلومات التصدير');
    expect(collectText(reloaded.worksheets[1]!)).toContain(identity.sha256);
    expect(model.rowCount).toBe(2);
  });
});

function collectText(sheet: ExcelJS.Worksheet): string {
  const parts: string[] = [];
  sheet.eachRow((row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      const v = cell.value as unknown;
      if (typeof v === 'string' || typeof v === 'number') parts.push(String(v));
      else if (v && typeof v === 'object' && 'text' in v) parts.push(String((v as { text: string }).text));
      else if (v && typeof v === 'object' && 'result' in v) parts.push(String((v as { result: unknown }).result));
    });
  });
  return parts.join(' | ');
}
