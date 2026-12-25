/**
 * Excel round-trip for the data-import screen.
 *
 * The import pipeline (`ImportService`) is table/CSV based: it validates each
 * row with the same zod schema the form uses and writes it through the owning
 * service. This module is only the spreadsheet skin around it:
 *
 *  - `buildImportWorkbook` produces a ready-to-fill `.xlsx` containing ONLY the
 *    columns an operator may type. System-owned columns (the record code,
 *    timestamps…) are left out of the data sheet and explained on the guide
 *    sheet instead, so a bulk file cannot invent them.
 *  - `readImportWorkbook` turns an uploaded workbook back into the CSV text the
 *    existing preview/import pipeline already understands. One path, not two:
 *    an Excel import is validated and written exactly like a CSV one.
 */

import type { Workbook as ExcelWorkbook } from 'exceljs';

type ExcelJSModule = typeof import('exceljs');
type XlsxLoadInput = Parameters<ExcelWorkbook['xlsx']['load']>[0];

/** The column description the import registry already exposes. */
export interface ImportWorkbookColumn {
  header: string;
  label: string;
  required?: boolean;
  example: string;
  /** System-owned: not the operator's to invent, so absent from the data sheet. */
  omitFromTemplate?: boolean;
  note?: string;
}

export interface ImportWorkbookTarget {
  id: string;
  label: string;
  columns: ImportWorkbookColumn[];
}

const DATA_SHEET = 'البيانات';
const GUIDE_SHEET = 'دليل الأعمدة';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EDF5' } } as const;

/** Excel column letters: 0 -> A, 25 -> Z, 26 -> AA. */
function columnLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function styleHeaderRow(row: { font: unknown; fill: unknown; alignment: unknown; height: number }): void {
  row.font = { bold: true };
  row.fill = HEADER_FILL;
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  row.height = 24;
}

/**
 * A fill-in Excel template for one import target.
 *
 * Two sheets: the data sheet (headers only, with a comment per header) and a
 * guide explaining every column, including the system-owned ones that are NOT
 * in the file. Deliberately no example DATA row: an operator who forgets to
 * delete it would import a fake record, so examples live on the guide sheet.
 */
export async function buildImportWorkbook(
  target: ImportWorkbookTarget,
  ExcelJSLib?: ExcelJSModule,
): Promise<{ filename: string; blob: Blob }> {
  const ExcelJS = ExcelJSLib ?? (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Factory ERP';
  workbook.created = new Date();

  const columns = target.columns.filter((column) => !column.omitFromTemplate);

  const dataSheet = workbook.addWorksheet(DATA_SHEET, {
    views: [{ state: 'frozen', ySplit: 1, rightToLeft: true }],
  });
  dataSheet.columns = columns.map((column) => ({
    header: column.header,
    key: column.header,
    width: Math.min(40, Math.max(16, column.label.length + 8)),
  }));
  styleHeaderRow(dataSheet.getRow(1));
  columns.forEach((column, index) => {
    dataSheet.getCell(1, index + 1).note = [
      column.label,
      column.required ? 'مطلوب' : 'اختياري',
      column.note ? column.note : '',
      `مثال: ${column.example}`,
    ]
      .filter(Boolean)
      .join('\n');
  });
  if (columns.length > 0) {
    dataSheet.autoFilter = `A1:${columnLetter(columns.length - 1)}1`;
  }

  const guideSheet = workbook.addWorksheet(GUIDE_SHEET, {
    views: [{ rightToLeft: true }],
  });
  guideSheet.columns = [
    { header: 'العمود في الملف', key: 'header', width: 22 },
    { header: 'البيان', key: 'label', width: 30 },
    { header: 'الإلزام', key: 'required', width: 12 },
    { header: 'مثال', key: 'example', width: 26 },
    { header: 'ملاحظة', key: 'note', width: 46 },
  ];
  styleHeaderRow(guideSheet.getRow(1));
  for (const column of target.columns) {
    guideSheet.addRow({
      header: column.header,
      label: column.label,
      required: column.required ? 'مطلوب' : 'اختياري',
      example: column.omitFromTemplate ? 'يُنشأ تلقائيًا' : column.example,
      note: column.omitFromTemplate
        ? 'يُملأ تلقائيًا من النظام — لا حاجة لإدخاله في الملف، ولا يُقبل عمودًا في القالب.'
        : (column.note ?? ''),
    });
  }
  guideSheet.getColumn('header').font = { name: 'Consolas' };

  guideSheet.addRow([]);
  const instructions = guideSheet.addRow({
    header: 'طريقة الاستخدام',
    label: 'املأ صفوف ورقة «البيانات» فقط ثم ارفع الملف من شاشة استيراد البيانات.',
  });
  instructions.font = { bold: true };
  guideSheet.addRow({
    header: 'ملاحظة',
    label: 'لا تحذف صف العناوين ولا تغيّر أسماء الأعمدة. الصفوف الفارغة تُتجاهل.',
  });
  guideSheet.addRow({
    header: 'ملاحظة',
    label: 'الأكواد والمعرّفات وأي عمود غير مدرج هنا تُولَّد تلقائيًا عند الحفظ.',
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: `import-${target.id}-template.xlsx`,
    blob: new Blob([buffer], { type: XLSX_MIME }),
  };
}

function quoteCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Rows -> RFC 4180 CSV text (the shape `parseCsv` already reads). */
export function tableToCsv(records: ReadonlyArray<ReadonlyArray<string>>): string {
  return records.map((row) => row.map(quoteCell).join(',')).join('\n');
}

/** ExcelJS cell value -> the text an operator sees in the cell. */
function cellToText(cell: { text?: string; value?: unknown }): string {
  const value = cell.value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  // `cell.text` already handles rich text, hyperlinks, formula results and
  // dates; only the primitive cases above are worth reading from the value.
  return (cell.text ?? '').trim();
}

/**
 * Read the FIRST sheet of an uploaded workbook as CSV text.
 *
 * Trailing empty cells are trimmed per row (Excel reports a cell count that
 * includes formatted-but-empty columns, which `toTable` would refuse as "more
 * cells than headers"), and fully empty rows are dropped.
 */
export async function readImportWorkbook(
  data: ArrayBuffer | Uint8Array,
  ExcelJSLib?: ExcelJSModule,
): Promise<string> {
  const ExcelJS = ExcelJSLib ?? (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(data as XlsxLoadInput);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('الملف لا يحتوي على أي ورقة عمل.');

  const records: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      cells[columnNumber - 1] = cellToText(cell);
    });
    while (cells.length > 0 && (cells[cells.length - 1] ?? '') === '') cells.pop();
    if (cells.some((cell) => (cell ?? '') !== '')) records.push(cells.map((cell) => cell ?? ''));
  });

  if (records.length === 0) throw new Error('ورقة البيانات فارغة.');
  return tableToCsv(records);
}
