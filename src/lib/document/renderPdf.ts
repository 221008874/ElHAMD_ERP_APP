/**
 * PDF renderer.
 *
 * pdfmake's pdfkit+fontkit pipeline embeds a TrueType face and runs real
 * Arabic shaping and bidi reordering, so mixed Arabic/English lines are laid
 * out by the same engine as the text is drawn -- there is no html-to-canvas
 * rasterisation, which is what makes the result selectable, printable and
 * correct in monochrome.
 *
 * Structural properties this renderer guarantees, each asserted in tests:
 *  - Arabic shaping and mixed-script bidi (one embedded family, no fallback).
 *  - `headerRows: 1`, so the column header repeats on EVERY page.
 *  - A footer with `pageCount`, so "صفحة 2 من 7" is correct on every page.
 *  - A4 with the orientation the model resolved.
 *  - Greyscale only; meaning never rests on hue.
 *  - The verification block, with the export id and full SHA-256.
 */

import { fontFamily, palette, rhythm, typeScale } from './theme';
import { buildFacts, buildFooter, buildLetterhead } from './chrome';
import { prepareContentText } from './rtlText';
import { buildVerificationQrValue, type FactoryDocumentIdentity } from './identity';
import { defaultAlign, type CanonicalDocumentModel } from './model';

/**
 * The shared palette is 8-digit ARGB (`FFE6E6E6`) because that is what Excel
 * takes. pdfmake/pdfkit do NOT understand it: `_normalizeColor` only parses a
 * string that starts with `#` (or a named colour), everything else normalises
 * to `null`, and the drawing then silently keeps the CURRENT fill -- black.
 * That is exactly how the table header band printed as a solid black bar with
 * invisible labels, while the same document looked correct in the browser.
 */
function pdfColor(argb: string): string {
  const hex = argb.replace(/^#/, '');
  const rgb = hex.length === 8 ? hex.slice(2) : hex;
  return `#${rgb}`;
}

/** The same palette, in the only colour format pdfmake accepts. */
const pdfPalette = Object.fromEntries(
  Object.entries(palette).map(([key, value]) => [key, pdfColor(value)]),
) as Record<keyof typeof palette, string>;

/** Registered pdfmake family name. */
export const PDF_FONT_FAMILY = 'IBMPlex';

/**
 * A4 in points and this renderer's margins, named once.
 *
 * The margins used to be a literal array at the bottom of the definition while
 * the letterhead rules were drawn with a hard-coded `x2: 515` - a number that
 * matches neither the portrait content width (533pt) nor the landscape one
 * (780pt). In landscape the rule stopped a third of the way across the page.
 */
const PAGE = { portrait: { width: 595.28, height: 841.89 }, landscape: { width: 841.89, height: 595.28 } } as const;
const MARGINS = { left: 28, top: 30, right: 34, bottom: 28 } as const;

/** Usable width between the left and right margins for an orientation. */
export function contentWidthFor(orientation: 'portrait' | 'landscape'): number {
  return PAGE[orientation].width - MARGINS.left - MARGINS.right;
}

const FONT_FILES = {
  normal: 'IBMPlexSansArabic-Regular.ttf',
  bold: 'IBMPlexSansArabic-Bold.ttf',
} as const;

/**
 * The document is right-to-left, so the table's first LOGICAL column must
 * appear on the RIGHT. pdfmake lays tables out left-to-right, so the column
 * order is reversed for display. Every row is reversed in lockstep, which is
 * what keeps each value under its own header.
 */
function reverseRow<T>(items: T[]): T[] {
  return [...items].reverse();
}

/**
 * Facts per row in the scoping band. Five keeps two-word Arabic labels apart at
 * the portrait content width (533pt) and still fills a landscape page.
 */
const FACTS_PER_ROW = 5;

/** Split `items` into consecutive chunks of at most `size`. */
function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function columnWidth(type: string | undefined): string {
  switch (type) {
    case 'integer':
    case 'number':
    case 'currency':
    case 'percent':
    case 'date':
    case 'datetime':
      return 'auto';
    default:
      return '*';
  }
}

/**
 * Logical alignment -> physical alignment for a right-to-left page.
 *
 * pdfmake aligns text with `left`/`right`/`center` on a left-to-right canvas,
 * so the logical START of an Arabic line is the right edge and the logical END
 * is the left one.
 */
function pdfAlign(align: 'start' | 'center' | 'end'): 'left' | 'center' | 'right' {
  if (align === 'center') return 'center';
  return align === 'end' ? 'left' : 'right';
}

/**
 * Table chrome: horizontal rules only (a grid is noise at this density), roomy
 * cell padding, a filled header band, zebra data rows and a summary band.
 *
 * `summaryRowIndex` is the totals (or empty-state) row, or -1 when the table
 * has neither - a data row must never be shaded like a total.
 *
 * The header row gets its own, larger padding: at 3.5pt top/bottom with
 * two-word Arabic labels the header band read as one continuous line of text
 * glued to the table's top rule. Data rows keep the airy horizontal-only look.
 *
 * (No vertical rules: pdfmake's `vLineWidth` only receives the COLUMN index, so
 * a line could not be limited to the header band - it would grid every row.)
 */
function tableLayout(summaryRowIndex: number): PdfTableLayout {
  return {
    hLineWidth: (rowIndex, node) => {
      if (rowIndex === 0 || rowIndex === node.table.body.length) return 1;
      return rowIndex === 1 ? 0.8 : 0.35;
    },
    vLineWidth: () => 0,
    hLineColor: () => pdfPalette.rule,
    paddingLeft: () => 7,
    paddingRight: () => 7,
    paddingTop: (rowIndex) => (rowIndex === 0 ? 6 : 4),
    paddingBottom: (rowIndex) => (rowIndex === 0 ? 6 : 4),
    fillColor: (rowIndex) => {
      if (rowIndex === 0) return pdfPalette.headerFill;
      if (rowIndex === summaryRowIndex) return pdfPalette.totalFill;
      return rowIndex % 2 === 0 ? pdfPalette.zebraFill : null;
    },
  };
}

/**
 * One column of the issue record: caption, signing line, value.
 *
 * `lineWidth` is the column's own usable width (computed by the caller from the
 * page geometry): a canvas line has an absolute length, so a fixed one lined up
 * with nothing once the columns were sized differently - the caption was
 * centred over the whole column while the rule covered only its left part.
 */
function signatureBlock(label: string, value: string, lineWidth: number): PdfContent {
  return {
    width: '*',
    stack: [
      { text: label, style: 'signatureLabel' },
      {
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: Math.max(lineWidth, 60), y2: 0, lineWidth: 0.4, lineColor: pdfPalette.rule }],
        margin: [0, 16, 0, 3],
      },
      { text: value, style: 'signatureValue' },
    ],
  };
}

/**
 * Table widths for the current model.
 *
 * `DocumentColumn.width` is a relative layout weight (the XLSX renderer reads
 * the same number as a character width). When any column declares one, the
 * widths are distributed proportionally over the usable page width; otherwise
 * the column type decides (fixed for numbers and dates, star for text).
 * Ignoring the declaration made the same report lay out differently in PDF
 * than in Excel for no stated reason.
 */
export function resolvePdfColumnWidths(model: CanonicalDocumentModel): Array<string | number> {
  const declared = model.columns.some((c) => typeof c.width === 'number' && c.width > 0);
  if (!declared) return model.columns.map((c) => columnWidth(c.type));

  const usable = contentWidthFor(model.orientation);
  const weights = model.columns.map((c) => (typeof c.width === 'number' && c.width > 0 ? c.width : 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => Math.max(36, Math.round((weight / total) * usable)));
}

/**
 * Build the pdfmake document definition. Pure and synchronous, so the whole
 * layout can be asserted without generating a PDF.
 */
export function buildPdfDocDefinition(
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
): PdfDocDefinition {
  const content: PdfContent[] = [];
  const letterhead = buildLetterhead(identity);
  const facts = buildFacts(model, identity);
  const footer = buildFooter(identity);
  // Every rule is drawn against the real text column, in both orientations.
  const usableWidth = contentWidthFor(model.orientation);

  // ── 1. Letterhead: contact left, name + registration right, strong rule ──
  //
  // pdfmake lays `columns` out LEFT TO RIGHT (it does no RTL reordering), so
  // the identity block must be the LAST column to sit on the right edge of an
  // Arabic page. The previous order put the name first (left) while every
  // alignment inside it was `right`, i.e. the intent and the output disagreed.
  if (letterhead.name) {
    content.push({
      columns: [
        {
          // An explicit width: pdfmake's auto-width measurement of an RTL
          // stack came out narrower than the address, which wrapped
          // "المنصورة - الجمهورية" onto two lines.
          width: 180,
          stack: letterhead.contact.map((c) => ({ text: c, style: 'letterheadContact' })),
        },
        {
          width: '*',
          stack: [
            { text: letterhead.name, style: 'letterheadName' },
            ...letterhead.details.map((d) => ({ text: d, style: 'letterheadDetail' })),
          ],
        },
      ],
      margin: [0, 0, 0, rhythm.afterLetterhead],
    });
    content.push({
      canvas: [{ type: 'line', x1: 0, y1: 0, x2: usableWidth, y2: 0, lineWidth: 2, lineColor: pdfPalette.ink }],
      margin: [0, 0, 0, 4],
    });
  }

  // ── 2. What this document is ──────────────────────────────────────────────
  content.push({
    text: model.title,
    style: 'docTitle',
    margin: [0, 6, 0, rhythm.afterTitle],
  });
  if (model.subtitle) {
    content.push({ text: model.subtitle, style: 'docSubtitle', margin: [0, 0, 0, rhythm.afterSubtitle] });
  }
  // The machine code that cross-references this document in the audit trail.
  // The print sheet already carries it; the PDF dropped it entirely.
  if (model.reportCode) {
    content.push({ text: model.reportCode, style: 'reportCode', margin: [0, 0, 0, 4] });
  }

  // ── 3. Facts that scope it, wrapped rows of label above value ──────────────
  if (facts.length > 0) {
    // One `columns` row per chunk. All facts in a single row gave each one an
    // equal share of the page width; a payroll document brings eight of them,
    // so two-word Arabic labels ("إجمالي المستحق") collided with their
    // neighbours in portrait and looked glued in landscape.
    content.push({
      stack: chunk(facts, FACTS_PER_ROW).map((factRow, rowIndex) => ({
        columns: [
          ...factRow.map((fact) => ({
            stack: [
              { text: fact.label, style: 'factLabel', alignment: 'center' as const },
              { text: fact.value, style: 'factValue', alignment: 'center' as const },
            ],
          })),
          // Filler columns keep the grid: a short last row would otherwise
          // stretch its remaining facts across the whole page, so they no
          // longer sit under the columns of the row above.
          ...Array.from({ length: FACTS_PER_ROW - factRow.length }, () => ({ text: '' })),
        ],
        columnGap: 14,
        ...(rowIndex > 0 ? { margin: [0, 6, 0, 0] } : {}),
      })),
      margin: [0, 0, 0, rhythm.afterFacts],
    });
    content.push({
      canvas: [{ type: 'line', x1: 0, y1: 0, x2: usableWidth, y2: 0, lineWidth: 0.5, lineColor: pdfPalette.rule }],
    });
  }

  // ── 4. Data ───────────────────────────────────────────────────────────────
  //
  // Alignment follows the CANONICAL cell rather than a numeric/other split: a
  // date is centred, a number sits at the logical end (left in RTL) and text at
  // the logical start (right). The previous version hard-coded `left` for
  // numbers and left everything else on the default `right`, so date columns -
  // which the model explicitly centres - printed right-aligned.
  const headerCells = reverseRow(
    model.columns.map((column) => ({
      text: column.label,
      style: 'th',
      // Header alignment follows its column's data alignment (the standard
      // table rule): text start, money end, dates centre. Every header used to
      // be centred, so a money header sat over the middle of figures it did not
      // align with - and adjacent two-word headers ran together.
      alignment: pdfAlign(column.align ?? defaultAlign(column.type ?? 'text')),
    })),
  );
  const dataCells = model.rows.map((row) =>
    reverseRow(
      model.columns.map((column) => {
        const cell = row.byKey[column.key];
        return { text: cell?.text ?? '', alignment: pdfAlign(cell?.align ?? 'start') };
      }),
    ),
  );

  let body: PdfContent[][] = [headerCells, ...dataCells];
  /** The totals / empty-state row, so the layout can shade it as a summary. */
  let summaryRowIndex = -1;

  // An empty report used to render its header and then nothing at all, which
  // reads as a broken document rather than as "no matching data".
  if (model.rows.length === 0) {
    const columnCount = Math.max(model.columns.length, 1);
    body.push([
      // colSpan at the FIRST (leftmost) cell: the table is laid out LTR, so the
      // span has to start at the left edge to cover the whole width.
      { text: 'لا توجد بيانات لعرضها', colSpan: columnCount, style: 'emptyState' },
      ...Array.from({ length: columnCount - 1 }, () => ({ text: '' })),
    ]);
    summaryRowIndex = body.length - 1;
  }

  if (model.totals && model.rows.length > 0) {
    const totalsCells = reverseRow(
      model.columns.map((column, i) => ({
        text: i === 0 ? model.totals?.label ?? '' : model.totals?.byKey[column.key] ?? '',
        style: 'totalCell',
        // The label is text: it stays at the logical start even when the first
        // column is numeric. Only the aggregate values follow their column.
        alignment: i === 0 ? ('right' as const) : pdfAlign(column.align ?? defaultAlign(column.type ?? 'text')),
      })),
    );
    body = [...body, totalsCells];
    summaryRowIndex = body.length - 1;
  }

  content.push({
    table: {
      headerRows: 1,
      widths: reverseRow(resolvePdfColumnWidths(model)),
      body,
      // Thin rules, real padding, a filled header band, zebra data rows and a
      // distinct summary band. `lightHorizontalLines` drew hairline rules with
      // 4pt padding and no fill, so a 20-row page read as a wall of text.
      layout: tableLayout(summaryRowIndex),
      dontBreakRows: true,
    },
  });

  // ── 5. Issue record (signature block) ─────────────────────────────────────
  // The same three fields the printed sheet carries, in the same RTL order:
  // "issued by" sits right-most, so it is the LAST entry of the LTR columns
  // array. No approval names are invented - there is no approver in the model.
  const signatureWidth = Math.floor((usableWidth - 2 * 24) / 3) - 12;
  content.push({
    columns: [
      signatureBlock('الاعتماد', '', signatureWidth),
      signatureBlock('تاريخ الإصدار', identity.generatedAtLabel, signatureWidth),
      signatureBlock('أصدره', identity.user?.displayName ?? 'النظام', signatureWidth),
    ],
    columnGap: 24,
    margin: [0, 18, 0, 0],
  });

  // ── 6. Proof: one discreet reference line + the verification QR ──────────
  // Mirrors the printed sheet: the text block reads from the right, the QR
  // sits at the left edge. The QR payload is the export id + hash, so a scan
  // can be cross-checked against the audit trail without typing a digest.
  //
  content.push({
    stack: [
      { text: footer.status, style: 'footerStatus' },
      {
        text: [
          { text: `${footer.exportIdLabel}: ` },
          { text: footer.exportId },
          { text: '   •   ' },
          { text: `${footer.hashLabel}: ` },
          { text: footer.hash },
        ],
        style: 'footerRef',
      },
      ...(footer.note ? [{ text: footer.note, style: 'footerNote' }] : []),
    ],
    margin: [0, rhythm.beforeFooter, 0, 0],
  });
  // A QR node only renders as its own content node: inside `columns` or a table
  // cell pdfmake cannot measure it and draws a single module. It therefore sits
  // under the reference line, at the RTL end (left), rather than beside it.
  //
  // `fit` is a CAP, not a size: pdfmake computes `floor(fit / moduleCount)` per
  // module, so a payload with more modules than `fit` collapses to a one-dot
  // code (the verification payload is ~140 characters, i.e. ~60 modules). 120pt
  // at ECC L leaves room for two points per module across that range, which is
  // what keeps it scannable on paper; ECC Q would need a larger version for the
  // same payload and shrink the modules back to one point.
  content.push({
    qr: buildVerificationQrValue(identity),
    fit: 120,
    eccLevel: 'L',
    alignment: 'left',
    margin: [0, 3, 0, 0],
  });

  return {
    // UAX #9 L2 run reordering over every text node. pdfmake/pdfkit shapes
    // Arabic but never reorders runs, so mixed Arabic/number/Latin lines would
    // otherwise read in the wrong sequence. See `rtlText.ts`.
    content: prepareContentText(content),
    styles: {
      letterheadName: { fontSize: typeScale.letterheadName, bold: true, alignment: 'right', color: pdfPalette.ink },
      letterheadDetail: { fontSize: typeScale.letterheadDetail, alignment: 'right', color: pdfPalette.muted },
      letterheadContact: { fontSize: typeScale.letterheadDetail, alignment: 'left', color: pdfPalette.muted },
      docTitle: { fontSize: typeScale.docTitle, bold: true, alignment: 'right', color: pdfPalette.ink },
      docSubtitle: { fontSize: typeScale.docSubtitle, alignment: 'right', color: pdfPalette.body },
      reportCode: { fontSize: typeScale.footerRef, alignment: 'right', color: pdfPalette.muted },
      factLabel: { fontSize: typeScale.factLabel, alignment: 'center', color: pdfPalette.muted },
      factValue: { fontSize: typeScale.factValue, bold: true, alignment: 'center', color: pdfPalette.ink },
      th: {
        fontSize: typeScale.tableHeader,
        bold: true,
        alignment: 'center',
        fillColor: pdfPalette.headerFill,
        color: pdfPalette.ink,
      },
      totalCell: {
        fontSize: typeScale.totalsCell,
        bold: true,
        alignment: 'right',
        fillColor: pdfPalette.totalFill,
        color: pdfPalette.ink,
      },
      footerStatus: { fontSize: typeScale.footerRef, bold: true, alignment: 'right', color: pdfPalette.ink },
      footerRef: { fontSize: typeScale.footerRef, alignment: 'right', color: pdfPalette.muted },
      footerNote: { fontSize: typeScale.footerNote, bold: true, alignment: 'right', color: pdfPalette.ink },
      // Referenced by the page footer; it was never defined, so the footer fell
      // back to the 9pt body style instead of a small muted caption.
      pageFoot: { fontSize: typeScale.footerRef, color: pdfPalette.muted },
      emptyState: {
        fontSize: typeScale.tableCell,
        alignment: 'center',
        color: pdfPalette.muted,
        margin: [0, 6, 0, 6],
      },
      signatureLabel: { fontSize: typeScale.factLabel, alignment: 'center', color: pdfPalette.muted },
      signatureValue: { fontSize: typeScale.factValue, alignment: 'center', color: pdfPalette.ink },
    },
    defaultStyle: {
      font: PDF_FONT_FAMILY,
      fontSize: typeScale.tableCell,
      // Right alignment throughout: the document is Arabic, and cells override
      // this individually with their canonical alignment.
      alignment: 'right',
      color: pdfPalette.body,
      // 1.15 clipped Arabic descenders and stacked diacritics at 9pt.
      lineHeight: 1.25,
      // pdfmake trims edge spaces from MEASUREMENT but still draws them. For an
      // RTL run the visual edges are swapped relative to the logical string it
      // trims, so measured and drawn widths disagree by a space and
      // right-aligned lines drift. Keeping the spaces makes the two agree.
      preserveLeadingSpaces: true,
      preserveTrailingSpaces: true,
    },
    pageSize: 'A4',
    pageOrientation: model.orientation,
    pageMargins: [MARGINS.left, MARGINS.top, MARGINS.right, MARGINS.bottom],
    footer: (currentPage: number, pageCount: number) => prepareContentText({
      // Same RTL ordering rule as the letterhead: the page number is the
      // left-most item, the export id the right-most. Each column's own
      // alignment only makes sense in this order.
      columns: [
        { text: `صفحة ${currentPage} من ${pageCount}`, style: 'pageFoot', alignment: 'left' },
        { text: `${model.title} — ${identity.company?.name ?? ''}`.trim(), style: 'pageFoot', alignment: 'center' },
        { text: identity.exportId, style: 'pageFoot', alignment: 'right' },
      ],
      margin: [28, 6, 28, 0],
    }),
    /*
      Continuation pages have no letterhead, so a printed page 2+ would be
      unattributable once separated from page 1. Pages after the first carry a
      small running header with the document's identity; page 1 stays clean
      because its own title block already says all of it.
    */
    header: (currentPage: number) => prepareContentText(
      currentPage === 1
        ? { text: '' }
        : {
            columns: [
              { text: identity.exportId, style: 'pageFoot', alignment: 'left' },
              {
                text: `${model.title}${identity.company?.name ? ` · ${identity.company.name}` : ''}`,
                style: 'pageFoot',
                alignment: 'right',
              },
            ],
            margin: [28, 8, 28, 0],
          },
    ),
    info: {
      title: model.title,
      subject: model.subtitle ?? model.title,
      // Author is the factory, the way a corporate document is attributed;
      // who generated this particular file stays in the facts band.
      author: identity.company?.name ?? identity.user?.displayName ?? fontFamily,
      creator: `${fontFamily} · ELHAMD ERP`,
      producer: 'ELHAMD ERP',
      keywords: identity.exportId,
    },
  };
}

export interface PdfResult {
  blob: Blob;
  filename: string;
}

let fontRegistration: Promise<void> | null = null;

/**
 * Fetch the vendored TrueType faces and register them with pdfmake, once per
 * session. The fonts are self-hosted (no third-party font CDN, and the CSP has
 * no font-src exception to add), and the fetch is cached because a 470KB
 * download on every export would be unacceptable.
 */
export function ensurePdfFonts(pdfMake: PdfMakeStatic): Promise<void> {
  if (!fontRegistration) {
    fontRegistration = (async () => {
      const load = async (file: string): Promise<string> => {
        const response = await fetch(`/${file}`);
        if (!response.ok) {
          throw new Error(`تعذّر تحميل الخط المطلوب للطباعة (${file})`);
        }
        const buffer = await response.arrayBuffer();
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const CHUNK = 0x8000;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
        }
        return btoa(binary);
      };

      const [normal, bold] = await Promise.all([
        load(`fonts/${FONT_FILES.normal}`),
        load(`fonts/${FONT_FILES.bold}`),
      ]);

      pdfMake.addVirtualFileSystem({
        [FONT_FILES.normal]: normal,
        [FONT_FILES.bold]: bold,
      });
      pdfMake.addFonts({
        [PDF_FONT_FAMILY]: {
          normal: FONT_FILES.normal,
          bold: FONT_FILES.bold,
          italics: FONT_FILES.normal,
          bolditalics: FONT_FILES.bold,
        },
      });
    })().catch((error: unknown) => {
      // Allow a later attempt to retry rather than caching the failure forever.
      fontRegistration = null;
      throw error;
    });
  }
  return fontRegistration;
}

/** Test seam: forget the cached font registration. */
export function resetPdfFontCache(): void {
  fontRegistration = null;
}

export async function renderPdf(
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
  pdfMake?: PdfMakeStatic,
): Promise<PdfResult> {
  const lib = pdfMake ?? (await import('pdfmake/build/pdfmake')).default;
  await ensurePdfFonts(lib);
  const blob = await lib.createPdf(buildPdfDocDefinition(model, identity)).getBlob();
  return { blob, filename: `${model.filename}.pdf` };
}
