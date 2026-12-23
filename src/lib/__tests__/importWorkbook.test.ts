import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildImportWorkbook, readImportWorkbook, tableToCsv } from '../importWorkbook';
import { parseCsv, toTable } from '../csv';

const target = {
  id: 'products',
  label: 'المنتجات',
  columns: [
    { header: 'code', label: 'الكود', example: 'PRD-100', omitFromTemplate: true, note: 'يُنشأ تلقائيًا' },
    { header: 'name', label: 'الاسم', required: true, example: 'صامولة ستانلس' },
    { header: 'unitPrice', label: 'سعر البيع', required: true, example: '12.50' },
    { header: 'description', label: 'الوصف', example: 'اختياري' },
  ],
};

/** jsdom Blob -> ArrayBuffer (jsdom implements FileReader, not Blob.arrayBuffer). */
function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function loadWorkbook(buffer: ArrayBuffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as never);
  return workbook;
}

describe('buildImportWorkbook', () => {
  it('writes only the operator-enterable columns to the data sheet', async () => {
    const { filename, blob } = await buildImportWorkbook(target);
    expect(filename).toBe('import-products-template.xlsx');
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

    const workbook = await loadWorkbook(await blobToArrayBuffer(blob));
    const data = workbook.getWorksheet('البيانات')!;
    expect(data.getRow(1).values).toEqual([undefined, 'name', 'unitPrice', 'description']);
    // Header-only: an example data row would be imported verbatim if forgotten.
    expect(data.rowCount).toBe(1);
  });

  it('explains every column on the guide sheet, including the excluded ones', async () => {
    const { blob } = await buildImportWorkbook(target);
    const workbook = await loadWorkbook(await blobToArrayBuffer(blob));
    const guide = workbook.getWorksheet('دليل الأعمدة')!;

    const rows = guide.getSheetValues().slice(1) as unknown[][];
    const header = rows.find((row) => Array.isArray(row) && row[1] === 'code');
    expect(header).toBeTruthy();
    expect(header).toContain('يُنشأ تلقائيًا');
    expect(rows.find((row) => Array.isArray(row) && row[1] === 'name')).toContain('مطلوب');
  });
});

describe('readImportWorkbook', () => {
  it('turns the first sheet into the CSV the import pipeline already reads', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('البيانات');
    sheet.addRow(['name', 'unitPrice', 'notes']);
    sheet.addRow(['صامولة, ستانلس', 12.5, 'سطر "أول"']);
    sheet.addRow([]);
    sheet.addRow(['برغي']);
    const csv = await readImportWorkbook(await workbook.xlsx.writeBuffer() as never);

    const table = toTable(parseCsv(csv));
    expect(table.headers).toEqual(['name', 'unitPrice', 'notes']);
    expect(table.rows).toEqual([
      { name: 'صامولة, ستانلس', unitPrice: '12.5', notes: 'سطر "أول"' },
      { name: 'برغي', unitPrice: '', notes: '' },
    ]);
  });

  it('round-trips the generated template headers', async () => {
    const { blob } = await buildImportWorkbook(target);
    const csv = await readImportWorkbook(await blobToArrayBuffer(blob));
    expect(toTable(parseCsv(csv)).headers).toEqual(['name', 'unitPrice', 'description']);
  });

  it('refuses an empty sheet instead of importing nothing silently', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('فارغة');
    await expect(readImportWorkbook(await workbook.xlsx.writeBuffer() as never))
      .rejects.toThrow('ورقة البيانات فارغة');
  });
});

describe('tableToCsv', () => {
  it('quotes only the cells RFC 4180 requires', () => {
    expect(tableToCsv([
      ['plain', 'with, comma', 'with "quote"', 'with\nbreak'],
    ])).toBe('plain,"with, comma","with ""quote""","with\nbreak"');
  });
});
