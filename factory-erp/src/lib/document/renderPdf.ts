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

import { fontFamily, palette, titles } from './theme';
import {
  factoryHeaderFields,
  verificationFields,
  type FactoryDocumentIdentity,
} from './identity';
import type { CanonicalDocumentModel } from './model';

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
 * Build the pdfmake document definition. Pure and synchronous, so the whole
 * layout can be asserted without generating a PDF.
 */
export function buildPdfDocDefinition(
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
): PdfDocDefinition {
  const content: PdfContent[] = [];

  // ── Factory letterhead (only when configured) ─────────────────────────────
  const factory = factoryHeaderFields(identity.company);
  if (factory.length > 0) {
    content.push({ text: identity.company?.name ?? '', style: 'factoryName' });
    const secondary = factory
      .filter((f) => f.label !== 'اسم المصنع')
      .map((f) => `${f.label}: ${f.value}`);
    if (secondary.length > 0) {
      content.push({ text: secondary.join('   •   '), style: 'factoryMeta' });
    }
    content.push({
      canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1, lineColor: palette.ink }],
      margin: [0, 4, 0, 10],
    });
  }

  // ── Document title block ──────────────────────────────────────────────────
  content.push({ text: model.title, style: 'docTitle' });
  if (model.subtitle) content.push({ text: model.subtitle, style: 'docSubtitle' });

  if (model.meta.length > 0) {
    content.push({
      text: model.meta.map((m) => `${m.label}: ${m.value}`).join('   •   '),
      style: 'docMeta',
    });
  }

  content.push({
    text: `رقم التصدير: ${identity.exportId}   •   التاريخ: ${identity.generatedAtLabel}   •   عدد الصفوف: ${identity.rowCount}`,
    style: 'docMeta',
    margin: [0, 0, 0, 8],
  });

  // ── The table ─────────────────────────────────────────────────────────────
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
      widths: reverseRow(model.columns.map((c) => columnWidth(c.type))),
      body,
      layout: 'lightHorizontalLines',
      dontBreakRows: true,
    },
  });

  // ── Verification block ────────────────────────────────────────────────────
  const verify = verificationFields(identity);
  const note = verify.find((f) => f.label === 'verify')?.value;
  content.push({
    text: titles.verificationTitle,
    style: 'verifyHeading',
    margin: [0, 14, 0, 2],
  });
  for (const field of verify) {
    if (field.label === 'verify') continue;
    content.push({ text: `${field.label}: ${field.value}`, style: 'verifyLine' });
  }
  if (note) content.push({ text: note, style: 'verifyNote', margin: [0, 4, 0, 0] });

  return {
    content,
    styles: {
      factoryName: { fontSize: 14, bold: true, alignment: 'right', color: palette.ink },
      factoryMeta: { fontSize: 8, alignment: 'right', color: palette.muted },
      docTitle: { fontSize: 15, bold: true, alignment: 'right', color: palette.ink, margin: [0, 0, 0, 2] },
      docSubtitle: { fontSize: 10, alignment: 'right', color: palette.body, margin: [0, 0, 0, 2] },
      docMeta: { fontSize: 8, alignment: 'right', color: palette.muted },
      th: { fontSize: 9, bold: true, alignment: 'center', fillColor: palette.headerFill, color: palette.ink },
      totalCell: { fontSize: 9, bold: true, alignment: 'right', fillColor: palette.totalFill, color: palette.ink },
      verifyHeading: { fontSize: 10, bold: true, alignment: 'right', color: palette.ink },
      verifyLine: { fontSize: 7, alignment: 'right', color: palette.muted },
      verifyNote: { fontSize: 8, bold: true, alignment: 'right', color: palette.ink },
    },
    defaultStyle: {
      font: PDF_FONT_FAMILY,
      fontSize: 9,
      // Right alignment throughout: the document is Arabic, and numeric cells
      // are individually flipped to the left edge where they line up in a column.
      alignment: 'right',
      color: palette.body,
      lineHeight: 1.15,
    },
    pageSize: 'A4',
    pageOrientation: model.orientation,
    pageMargins: [28, 30, 34, 28],
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        { text: identity.exportId, style: 'footCell', alignment: 'right' },
        { text: `${model.title} — ${identity.company?.name ?? ''}`.trim(), style: 'footCell', alignment: 'center' },
        { text: `صفحة ${currentPage} من ${pageCount}`, style: 'footCell', alignment: 'left' },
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
