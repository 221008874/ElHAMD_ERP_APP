/**
 * Presentation contract shared by the XLSX, PDF and print renderers.
 *
 * ## Monochrome printability
 *
 * Every colour here is a pure grey. That is deliberate, not a limitation: these
 * documents are printed on mono office printers, photocopied, and faxed, so any
 * meaning carried by hue is lost the moment the page leaves the screen. A
 * report that distinguishes a rejected invoice from a paid one only by red vs
 * green is unreadable in mono, and the information is simply gone.
 *
 * Status is therefore expressed structurally:
 *  - `fill`   — a light/dark grey band, which survives mono.
 *  - `weight` — bold for emphasis, regular otherwise.
 *  - `mark`   — a text token (see `statusMark`) that names the status in
 *               words, so the meaning is never inferred from shading.
 *
 * Rules and borders are drawn in `ink`/`rule` rather than relying on a tinted
 * fill, because a 10% grey disappears entirely on a worn toner cartridge.
 *
 * ## One typeface
 *
 * `fontFamily` is IBM Plex Sans Arabic, the same family the web UI self-hosts
 * and the family embedded in the PDF. It covers Arabic, Latin, digits and
 * currency symbols in one face, so a mixed line needs no font switching.
 */

export const fontFamily = 'IBM Plex Sans Arabic';

/** Greyscale-only palette. No hue anywhere in this file, by design. */
export const palette = {
  /** Primary text and the strongest rules. */
  ink: 'FF111111',
  /** Body text; slightly lighter so dense tables stay legible. */
  body: 'FF333333',
  /** Column rules and cell borders. */
  rule: 'FFBFBFBF',
  /** Table header band. */
  headerFill: 'FFE6E6E6',
  /** Totals / emphasis band. */
  totalFill: 'FFF2F2F2',
  /** Alternating data row band, kept very light so mono copy still reads. */
  zebraFill: 'FFFAFAFA',
  /** Sheet background. */
  paper: 'FFFFFFFF',
  /** Muted caption text. */
  muted: 'FF666666',
} as const;

/** Textual status token, so meaning never depends on shading. */
export function statusMark(status: string): string {
  switch (status) {
    case 'paid':
    case 'posted':
    case 'completed':
    case 'active':
    case 'approved':
      return '✓';
    case 'draft':
    case 'pending':
    case 'partially_paid':
    case 'planned':
    case 'scheduled':
      return '•';
    case 'rejected':
    case 'cancelled':
    case 'failed':
    case 'expired':
    case 'overdue':
      return '✗';
    case 'on_hold':
    case 'partially_received':
    case 'in_progress':
      return '◐';
    default:
      return '–';
  }
}

/** Arabic sheet/document titles. */
export const titles = {
  exportInfoSheet: 'معلومات التصدير',
  metadataSheetTitle: 'معلومات التصدير',
  totals: 'الإجمالي',
  verificationTitle: 'التحقق والتوثيق',
  factoryTitle: 'معلومات المصنع',
  documentTitle: 'بيانات المستند',
} as const;

/**
 * Map a logical alignment onto a physical one for a right-to-left document.
 * In an RTL sheet `start` is the RIGHT edge, so a naive 'left' would push
 * Arabic text against the wrong margin.
 */
export function rtlAlign(align: 'start' | 'center' | 'end'): 'left' | 'right' | 'center' {
  if (align === 'center') return 'center';
  return align === 'start' ? 'right' : 'left';
}

/** Excel number format for a column type. Text for dates: see note below. */
export function xlsxNumberFormat(type: string): string | undefined {
  switch (type) {
    case 'integer':
      return '#,##0';
    case 'number':
    case 'currency':
      return '#,##0.00';
    case 'percent':
      return '0.00"%"';
    case 'date':
    case 'datetime':
      // Written as TEXT, not as an Excel serial date. A serial date is
      // reconstructed from a timezone and can display a day earlier than the
      // value that was hashed; an ISO string always displays exactly the value
      // the integrity hash covers, and still sorts chronologically.
      return '@';
    default:
      return undefined;
  }
}

/** Page setup shared by the XLSX print area and the PDF page. */
export interface PageGeometry {
  /** A4. */
  paperSize: number;
  orientation: 'portrait' | 'landscape';
  fitToWidth: number;
  fitToHeight: number;
  margins: { left: number; right: number; top: number; bottom: number; header: number; footer: number };
}

export const A4 = 9;

export function pageGeometry(orientation: 'portrait' | 'landscape'): PageGeometry {
  return {
    paperSize: A4,
    orientation,
    fitToWidth: 1,
    // 0 = as many pages tall as the data needs. A report must never be
    // squeezed onto one page: that shrinks the type until it is unreadable.
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
  };
}
