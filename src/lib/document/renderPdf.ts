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
import type { FactoryDocumentIdentity } from './identity';
import type { CanonicalDocumentModel } from './model';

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

  // A4 is 595pt wide / 842pt landscape; the margins below are the ones this
  // renderer sets (pageMargins: [28, 30, 34, 28]).
  const usable = (model.orientation === 'landscape' ? 842 : 595) - 28 - 34;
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
          stack: letterhead.contact.map((c) => ({ text: c, style: 'letterheadContact' })),
        },
        {
          stack: [
            { text: letterhead.name, style: 'letterheadName' },
            ...letterhead.details.map((d) => ({ text: d, style: 'letterheadDetail' })),
          ],
        },
      ],
      margin: [0, 0, 0, rhythm.afterLetterhead],
    });
    content.push({
      canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 2, lineColor: pdfPalette.ink }],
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

  // ── 3. Facts that scope it, one band, label above value ──────────────────
  if (facts.length > 0) {
    content.push({
      columns: facts.map((fact) => ({
        stack: [
          { text: fact.label, style: 'factLabel', alignment: 'center' as const },
          { text: fact.value, style: 'factValue', alignment: 'center' as const },
        ],
      })),
      columnGap: 18,
      margin: [0, 0, 0, rhythm.afterFacts],
    });
    content.push({
      canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: pdfPalette.rule }],
    });
  }

  // ── 4. Data ───────────────────────────────────────────────────────────────
  const headerCells = reverseRow(
    model.columns.map((column) => ({ text: column.label, style: 'th' })),
  );
  const dataCells = model.rows.map((row) =>
    reverseRow(
      model.columns.map((column) => {
        const cell = row.byKey[column.key];
        const text = cell?.text ?? '';
        const isNumeric =
          cell?.type === 'integer' ||
          cell?.type === 'number' ||
          cell?.type === 'currency' ||
          cell?.type === 'percent';
        return { text, ...(isNumeric ? { alignment: 'left' as const } : {}) };
      }),
    ),
  );

  let body: PdfContent[][] = [headerCells, ...dataCells];

  if (model.totals) {
    const totalsCells = reverseRow(
      model.columns.map((column, i) => ({
        text: i === 0 ? model.totals?.label ?? '' : model.totals?.byKey[column.key] ?? '',
        style: 'totalCell',
        ...(column.type && column.type !== 'text' ? { alignment: 'left' as const } : {}),
      })),
    );
    body = [...body, totalsCells];
  }

  content.push({
    table: {
      headerRows: 1,
      widths: reverseRow(resolvePdfColumnWidths(model)),
      body,
      layout: 'lightHorizontalLines',
      dontBreakRows: true,
    },
  });

  // ── 5. Proof: one discreet reference line, mirroring the printed sheet ────
  content.push({
    text: `${footer.status}`,
    style: 'footerStatus',
    margin: [0, rhythm.beforeFooter, 0, 1],
  });
  content.push({
    text: [
      { text: `${footer.exportIdLabel}: ` },
      { text: footer.exportId },
      { text: '   •   ' },
      { text: `${footer.hashLabel}: ` },
      { text: footer.hash },
    ],
    style: 'footerRef',
  });
  if (footer.note) {
    content.push({ text: footer.note, style: 'footerNote', margin: [0, 2, 0, 0] });
  }

  return {
    content,
    styles: {
      letterheadName: { fontSize: typeScale.letterheadName, bold: true, alignment: 'right', color: pdfPalette.ink },
      letterheadDetail: { fontSize: typeScale.letterheadDetail, alignment: 'right', color: pdfPalette.muted },
      letterheadContact: { fontSize: typeScale.letterheadDetail, alignment: 'left', color: pdfPalette.muted },
      docTitle: { fontSize: typeScale.docTitle, bold: true, alignment: 'right', color: pdfPalette.ink },
      docSubtitle: { fontSize: typeScale.docSubtitle, alignment: 'right', color: pdfPalette.body },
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
    },
    defaultStyle: {
      font: PDF_FONT_FAMILY,
      fontSize: typeScale.tableCell,
      // Right alignment throughout: the document is Arabic, and numeric cells
      // are individually flipped to the left edge where they line up in a column.
      alignment: 'right',
      color: pdfPalette.body,
      lineHeight: 1.15,
    },
    pageSize: 'A4',
    pageOrientation: model.orientation,
    pageMargins: [28, 30, 34, 28],
    footer: (currentPage: number, pageCount: number) => ({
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
    info: {
      title: model.title,
      subject: model.subtitle ?? model.title,
      creator: identity.user?.displayName ?? fontFamily,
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
