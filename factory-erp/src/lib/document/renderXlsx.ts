/**
 * XLSX renderer: one business sheet plus a dedicated `معلومات التصدير` sheet.
 *
 * The defect this replaces: CSV has a single flat column space, so export
 * metadata had to be appended underneath the business rows, where a spreadsheet
 * reads it as more data. Here the business sheet contains the title block, the
 * data table and the totals row, and NOTHING else. Every piece of export
 * metadata — factory identity, generator, generated-at, export id, row count,
 * integrity hash, verification statement, the document's own metadata, and a
 * data dictionary of the columns — lives on the second sheet.
 *
 * The only concession is a single verification strip at the very bottom of the
 * business sheet, two rows below the totals and OUTSIDE the table range, the
 * autofilter and the print area of the table proper. A printed worksheet still
 * carries its hash, but the strip can never be mistaken for or aggregated as a
 * business row, and the authoritative copy is on sheet two.
 *
 * Print setup is configured here, not left to the spreadsheet's defaults:
 * A4, orientation from the model, fit-to-width, repeating header row, margins,
 * and a footer with page numbers.
 */

import type { Alignment, Borders, PaperSize, Workbook, Worksheet } from 'exceljs';
import {
  A4,
  fontFamily,
  palette,
  pageGeometry,
  rtlAlign,
  titles,
  typeScale,
  xlsxNumberFormat,
} from './theme';
import { buildFacts, buildFooter, buildLetterhead } from './chrome';
import { verificationFields, type FactoryDocumentIdentity } from './identity';
import {
  defaultAlign,
  type CanonicalDocumentModel,
} from './model';

const ARABIC_SHEET_SAFE = /[\\/*?:[\]]/g;

/**
 * Excel refuses a sheet name containing `\ / ? * [ ] :` (or longer than 31
 * chars), and the document title is user/business data: "تقرير المبيعات/المشتريات"
 * would throw at workbook-build time. The filename was already sanitised; the
 * sheet name was not.
 */
function safeSheetName(name: string): string {
  const cleaned = name.replace(ARABIC_SHEET_SAFE, '-').trim().slice(0, 31);
  return cleaned || 'تقرير';
}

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

function thinBorder(color = palette.rule): Partial<Borders> {
  return {
    top: { style: 'thin', color: { argb: color } },
    left: { style: 'thin', color: { argb: color } },
    bottom: { style: 'thin', color: { argb: color } },
    right: { style: 'thin', color: { argb: color } },
  };
}

/** Header band: grey fill + bold + a solid dark bottom edge. */
function headerBorder(): Partial<Borders> {
  return {
    ...thinBorder(),
    bottom: { style: 'medium', color: { argb: palette.ink } },
  };
}

function align(horizontal: 'left' | 'right' | 'center', wrap = false): Partial<Alignment> {
  return { horizontal, vertical: 'middle', wrapText: wrap };
}

export interface XlsxResult {
  blob: Blob;
  filename: string;
}

/**
 * Build the workbook. Split from the file write so the structure can be
 * asserted in tests without going through a zip round trip.
 *
 * The `exceljs` module is injected rather than imported statically: it is a
 * heavy dependency that must not enter the main bundle (the app already warns
 * on chunk size), and injecting makes the builder trivially testable.
 */
export function buildXlsxWorkbook(
  ExcelJSLib: typeof import('exceljs'),
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
): Workbook {
  const workbook = new ExcelJSLib.Workbook();
  workbook.creator = identity.user?.displayName ?? 'ELHAMD';
  workbook.lastModifiedBy = identity.user?.displayName ?? 'ELHAMD';
  workbook.created = new Date(identity.generatedAt);

  const geometry = pageGeometry(model.orientation);
  const colCount = model.columns.length;
  const lastCol = columnLetter(Math.max(colCount - 1, 0));

  // ── Sheet 1: the business data ────────────────────────────────────────────
  const business = workbook.addWorksheet(safeSheetName(model.title), {
    views: [{ rightToLeft: true, showGridLines: false }],
    pageSetup: {
      paperSize: geometry.paperSize as PaperSize,
      orientation: geometry.orientation,
      fitToPage: true,
      fitToWidth: geometry.fitToWidth,
      fitToHeight: geometry.fitToHeight,
      horizontalCentered: true,
      margins: {
        left: geometry.margins.left,
        right: geometry.margins.right,
        top: geometry.margins.top,
        bottom: geometry.margins.bottom,
        header: geometry.margins.header,
        footer: geometry.margins.footer,
      },
    },
  });

  model.columns.forEach((column, i) => {
    const width = column.width ?? estimateWidth(column.label, model, i);
    business.getColumn(i + 1).width = width;
  });

  let row = 1;

  // ── 1. Letterhead: name + registration, then a strong rule ───────────────
  const letterhead = buildLetterhead(identity);
  if (letterhead.name) {
    const start = business.getCell(row, 1);
    business.mergeCells(row, 1, row, colCount);
    start.value = letterhead.name;
    start.font = { name: fontFamily, size: typeScale.letterheadName, bold: true, color: { argb: palette.ink } };
    start.alignment = align('right');
    business.getRow(row).height = 26;
    row += 1;

    for (const line of letterhead.details) {
      const detailCell = business.getCell(row, 1);
      business.mergeCells(row, 1, row, colCount);
      detailCell.value = line;
      detailCell.font = { name: fontFamily, size: typeScale.letterheadDetail, color: { argb: palette.muted } };
      detailCell.alignment = align('right');
      row += 1;
    }
    row += 1;
  }

  // ── 2. What this document is ─────────────────────────────────────────────
  const titleCell = business.getCell(row, 1);
  business.mergeCells(row, 1, row, colCount);
  titleCell.value = model.title;
  titleCell.font = { name: fontFamily, size: typeScale.docTitle, bold: true, color: { argb: palette.ink } };
  titleCell.alignment = align('center');
  business.getRow(row).height = 22;
  row += 1;

  if (model.subtitle) {
    const sub = business.getCell(row, 1);
    business.mergeCells(row, 1, row, colCount);
    sub.value = model.subtitle;
    sub.font = { name: fontFamily, size: typeScale.docSubtitle, color: { argb: palette.body } };
    sub.alignment = align('center');
    row += 1;
  }

  // ── 3. Facts that scope it, as one band: "label: value" ─────────────────
  const facts = buildFacts(model, identity);
  if (facts.length > 0) {
    const bandCell = business.getCell(row, 1);
    business.mergeCells(row, 1, row, colCount);
    bandCell.value = facts.map((f) => `${f.label}: ${f.value}`).join('     •     ');
    bandCell.font = { name: fontFamily, size: typeScale.factValue, color: { argb: palette.body } };
    bandCell.alignment = align('center');
    bandCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.totalFill } };
    row += 1;
  }

  row += 1; // breathing room between the title block and the table

  // ── The table ─────────────────────────────────────────────────────────────
  const headerRowIndex = row;
  const headerRow = business.getRow(row);
  headerRow.height = 26;
  model.columns.forEach((column, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = column.label;
    cell.font = { name: fontFamily, size: 10, bold: true, color: { argb: palette.ink } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.headerFill } };
    cell.border = headerBorder();
    cell.alignment = align('center', true);
  });
  row += 1;

  const firstDataRow = row;
  model.rows.forEach((modelRow, r) => {
    const sheetRow = business.getRow(row);
    sheetRow.height = 18;
    const zebra = r % 2 === 1;
    model.columns.forEach((column, i) => {
      const cell = sheetRow.getCell(i + 1);
      const canonical = modelRow.byKey[column.key];
      if (!canonical) return;
      // Numeric columns are written as real numbers so Excel can sum, sort and
      // chart them; the display format reproduces the hashed text exactly.
      const numFmt = xlsxNumberFormat(canonical.type);
      if (numFmt && canonical.numeric !== null && canonical.numeric !== undefined) {
        cell.value = canonical.numeric;
        if (numFmt !== '@') cell.numFmt = numFmt;
      } else {
        cell.value = canonical.text;
        if (numFmt === '@') cell.numFmt = '@';
      }
      cell.font = { name: fontFamily, size: 10, color: { argb: palette.body } };
      cell.border = thinBorder();
      cell.alignment = align(rtlAlign(canonical.align));
      if (zebra) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.zebraFill } };
    });
    row += 1;
  });
  const lastDataRow = row - 1;

  // ── Totals ────────────────────────────────────────────────────────────────
  if (model.totals) {
    const totalsRow = business.getRow(row);
    totalsRow.height = 20;
    model.columns.forEach((column, i) => {
      const cell = totalsRow.getCell(i + 1);
      const text = column.key === model.columns[0]?.key ? model.totals?.label ?? '' : model.totals?.byKey[column.key] ?? '';
      // The COLUMN's own type, not the first data row's: with zero rows there
      // is no first row, and a totals row would silently lose its number format.
      const columnType = model.columns.find((c) => c.key === column.key)?.type;
      const numFmt = xlsxNumberFormat(columnType ?? 'text');
      // Percent totals carry a trailing `%` ("30.00%") and thousands-grouped
      // figures carry commas; strip both before the numeric test, or every
      // percent total is written back as text.
      const numericText = text.replace(/%$/, '').replace(/,/g, '').trim();
      if (numFmt && numFmt !== '@' && numericText !== '' && /^-?\d+(\.\d+)?$/.test(numericText)) {
        cell.value = Number(numericText);
        cell.numFmt = numFmt;
      } else {
        cell.value = text;
      }
      cell.font = { name: fontFamily, size: 10, bold: true, color: { argb: palette.ink } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.totalFill } };
      cell.border = {
        ...thinBorder(),
        top: { style: 'double', color: { argb: palette.ink } },
      };
      cell.alignment = align(rtlAlign(column.align ?? defaultAlign(column.type ?? 'text')));
    });
    row += 1;
  }

  // Freeze the header so a long table stays readable while scrolling.
  business.views = [
    {
      rightToLeft: true,
      showGridLines: false,
      state: 'frozen',
      ySplit: headerRowIndex,
      topLeftCell: `A${firstDataRow}`,
    },
  ];

  // Filter strictly over the table: header row through the last data row, so
  // the totals row can never be captured as a filterable record.
  if (lastDataRow >= firstDataRow) {
    business.autoFilter = {
      from: { row: headerRowIndex, column: 1 },
      to: { row: lastDataRow, column: colCount },
    };
  }

  // Repeat the header on every printed page.
  business.pageSetup.printTitlesRow = `${headerRowIndex}:${headerRowIndex}`;

  // ── Proof: one discreet reference line, mirroring the printed sheet ──────
  row += 2;
  const stripStart = row;
  const footer = buildFooter(identity);
  const strip = business.getCell(row, 1);
  business.mergeCells(row, 1, row, colCount);
  strip.value = `✓ ${footer.status}   •   ${footer.exportIdLabel}: ${footer.exportId}   •   ${footer.hashLabel}: ${footer.hash}`;
  strip.font = { name: fontFamily, size: typeScale.footerRef, color: { argb: palette.muted } };
  strip.alignment = align('right');
  row += 1;
  const stripNote = business.getCell(row, 1);
  business.mergeCells(row, 1, row, colCount);
  stripNote.value = footer.note;
  stripNote.font = { name: fontFamily, size: typeScale.footerNote, bold: true, color: { argb: palette.ink } };
  stripNote.alignment = align('right');

  // Print area covers the title block, the table and the strip; the dedicated
  // metadata sheet is never part of the business printout.
  business.pageSetup.printArea = `A1:${lastCol}${stripStart + 1}`;
  business.headerFooter = {
    oddHeader: `&L&"${fontFamily}"&9${model.title}&R&"${fontFamily}"&9${letterhead.name}`,
    oddFooter:
      `&L&"${fontFamily}"&8${identity.exportId}&C&"${fontFamily}"&8صفحة &P من &N&R&"${fontFamily}"&8${footer.hashPreview}`,
  };

  // ── Sheet 2: export metadata ─────────────────────────────────────────────
  addMetadataSheet(workbook, model, identity);

  return workbook;
}

/** Approximate width so long Arabic headers are not clipped. */
function estimateWidth(label: string, model: CanonicalDocumentModel, index: number): number {
  const declared = model.columns[index]?.width;
  if (declared) return declared;
  const longestCell = model.rows.reduce((max, row) => {
    const text = row.byKey[model.columns[index]?.key ?? '']?.text ?? '';
    return Math.max(max, text.length);
  }, 0);
  return Math.min(Math.max(label.length + 4, longestCell + 2, 10), 42);
}

function addMetadataSheet(
  workbook: Workbook,
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
): Worksheet {
  const sheet = workbook.addWorksheet(titles.exportInfoSheet, {
    views: [{ rightToLeft: true, showGridLines: false }],
  });
  sheet.getColumn(1).width = 24;
  sheet.getColumn(2).width = 64;
  sheet.getColumn(3).width = 18;

  let row = 1;
  const section = (text: string) => {
    const cell = sheet.getCell(row, 1);
    sheet.mergeCells(row, 1, row, 3);
    cell.value = text;
    cell.font = { name: fontFamily, size: 12, bold: true, color: { argb: palette.ink } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.headerFill } };
    cell.alignment = align('right');
    row += 1;
  };

  const pair = (label: string, value: string, mono = false) => {
    const labelCell = sheet.getCell(row, 1);
    labelCell.value = label;
    labelCell.font = { name: fontFamily, size: 10, bold: true, color: { argb: palette.body } };
    labelCell.border = thinBorder();
    labelCell.alignment = align('right');

    const valueCell = sheet.getCell(row, 2);
    valueCell.value = value;
    valueCell.font = {
      name: fontFamily,
      size: 10,
      color: { argb: palette.ink },
      ...(mono ? { name: 'Consolas' } : {}),
    };
    valueCell.border = thinBorder();
    valueCell.alignment = align('left', true);
    row += 1;
  };

  const blank = () => {
    row += 1;
  };

  section(titles.factoryTitle);
  const letterhead = buildLetterhead(identity);
  if (!letterhead.name) {
    pair('حالة الإعداد', 'لم يتم إعداد بيانات المصنع في الإعدادات العامة');
  } else {
    pair('اسم المصنع', letterhead.name);
    for (const line of letterhead.details) pair('السجل الضريبي', line);
    for (const line of letterhead.contact) pair('بيانات التواصل', line);
  }

  blank();
  section(titles.documentTitle);
  pair('اسم المستند', model.title);
  if (model.subtitle) pair('الوصف', model.subtitle);
  if (model.reportCode) pair('رمز التقرير', model.reportCode, true);
  pair('عدد الأعمدة', String(model.columns.length));
  pair('عدد صفوف البيانات', String(model.rowCount));
  if (model.orientation) pair('اتجاه الصفحة', model.orientation === 'landscape' ? 'أفقي' : 'طولي');
  for (const entry of model.meta) pair(entry.label, entry.value);

  blank();
  section('مصدر البيانات');
  for (const field of verificationFields(identity).filter((f) => f.label !== 'verify')) {
    pair(field.label, field.value, true);
  }

  blank();
  section('التحقق والتوثيق');
  const noteCell = sheet.getCell(row, 1);
  sheet.mergeCells(row, 1, row, 3);
  noteCell.value =
    verificationFields(identity).find((f) => f.label === 'verify')?.value ??
    'لا يُعتبر هذا المستند صحيحاً ما لم يطابق hash SHA-256 المدوّن في سجل التدقيق';
  noteCell.font = { name: fontFamily, size: 10, bold: true, color: { argb: palette.ink } };
  noteCell.alignment = align('right', true);
  noteCell.border = thinBorder();
  row += 2;

  section('قاموس الأعمدة');
  sheet.getRow(row).values = ['العمود', 'المفتاح', 'النوع'];
  const dictHeader = sheet.getRow(row);
  dictHeader.height = 20;
  [1, 2, 3].forEach((c) => {
    const cell = dictHeader.getCell(c);
    cell.font = { name: fontFamily, size: 10, bold: true, color: { argb: palette.ink } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.headerFill } };
    cell.border = headerBorder();
    cell.alignment = align('center');
  });
  row += 1;
  model.columns.forEach((column, i) => {
    const r = sheet.getRow(row);
    r.getCell(1).value = `${i + 1}. ${column.label}`;
    r.getCell(2).value = column.key;
    r.getCell(3).value = column.type ?? 'text';
    [1, 2, 3].forEach((c) => {
      const cell = r.getCell(c);
      cell.font = { name: fontFamily, size: 10, color: { argb: palette.body } };
      cell.border = thinBorder();
      cell.alignment = align(c === 1 ? 'right' : 'left', true);
    });
    row += 1;
  });

  return sheet;
}

/** Render to a downloadable .xlsx file. */
export async function renderXlsx(
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
  ExcelJSModule?: typeof import('exceljs'),
): Promise<XlsxResult> {
  const ExcelJSLib = ExcelJSModule ?? (await import('exceljs')).default;
  const workbook = buildXlsxWorkbook(ExcelJSLib, model, identity);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  return { blob, filename: `${model.filename.replace(ARABIC_SHEET_SAFE, '-')}.xlsx` };
}

export { A4, pageGeometry };
