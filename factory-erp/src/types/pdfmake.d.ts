/**
 * Ambient declarations for pdfmake 0.3, which ships no types of its own.
 *
 * This file is intentionally a GLOBAL script (no top-level `import`/`export`).
 * A `.d.ts` with a top-level export is a module, and `declare module` inside a
 * module is a module *augmentation* rather than an ambient declaration, so it
 * would silently fail to declare a module that has no types of its own.
 *
 * The runtime surface of pdfmake is reached through ONE dynamic import, so the
 * library's ~2.4MB bundle never enters the main chunk. The instance is passed
 * into the renderers, which keeps them unit-testable without loading the
 * library at all.
 *
 * These interfaces are global rather than imported so that both the ambient
 * module declaration and the app can name them without a cast between the
 * declared runtime shape and the shape the renderers expect.
 */

interface PdfMakeFontFamily {
  normal?: string;
  bold?: string;
  italics?: string;
  bolditalics?: string;
}

interface PdfMakeStatic {
  addVirtualFileSystem(vfs: Record<string, string>): void;
  addFonts(fonts: Record<string, PdfMakeFontFamily>): void;
  createPdf(definition: PdfDocDefinition): PdfOutput;
  fonts: Record<string, PdfMakeFontFamily>;
  virtualfs: { storage: Record<string, string> };
}

interface PdfOutput {
  getBlob(): Promise<Blob>;
  download(filename?: string): void;
  print(): void;
  open(): void;
}

interface PdfContent {
  /**
   * A string, or an array of spans. The array form is how a single logical
   * line mixes scripts or weights (e.g. an Arabic label followed by an LTR
   * machine token), so it is part of the API rather than a convenience.
   */
  text?: string | PdfContent[];
  style?: string;
  table?: PdfTable;
  columns?: PdfContent[];
  stack?: PdfContent[];
  canvas?: PdfCanvasLine[];
  width?: string | number;
  columnGap?: number;
  alignment?: 'left' | 'right' | 'center' | 'justify';
  margin?: number | [number, number, number, number];
  pageBreak?: 'before' | 'after';
  /** Table-cell span; the covered cells must still be present (empty). */
  colSpan?: number;
  /** QR code node: the payload, rendered as a scannable code. */
  qr?: string;
  /** Side length of a QR node, in points. */
  fit?: number;
  /** QR error-correction level: L, M, Q or H. */
  eccLevel?: 'L' | 'M' | 'Q' | 'H';
  foreground?: string;
  background?: string;
}

interface PdfCanvasLine {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lineWidth?: number;
  lineColor?: string;
}

interface PdfTable {
  headerRows?: number;
  widths?: (string | number)[];
  body: PdfContent[][];
  layout?: string | PdfTableLayout;
  dontBreakRows?: boolean;
}

/**
 * Custom table layout. Every member is optional and pdfmake falls back to its
 * default for the ones that are omitted; `fillColor` receives the row index
 * (0 = header) and may return null for "no fill".
 */
interface PdfTableLayout {
  hLineWidth?: (rowIndex: number, node: { table: { body: unknown[] } }) => number;
  vLineWidth?: (columnIndex: number, node: { table: { widths: unknown[] } }) => number;
  hLineColor?: (rowIndex: number, node: { table: { body: unknown[] } }) => string;
  vLineColor?: (columnIndex: number, node: { table: { widths: unknown[] } }) => string;
  paddingLeft?: (columnIndex: number, node: { table: { widths: unknown[] } }) => number;
  paddingRight?: (columnIndex: number, node: { table: { widths: unknown[] } }) => number;
  paddingTop?: (rowIndex: number, node: { table: { body: unknown[] } }) => number;
  paddingBottom?: (rowIndex: number, node: { table: { body: unknown[] } }) => number;
  fillColor?: (rowIndex: number, node: { table: { body: unknown[] } }, columnIndex?: number) => string | null;
}

interface PdfDocDefinition {
  content: PdfContent[];
  styles?: Record<string, Record<string, unknown>>;
  defaultStyle?: Record<string, unknown>;
  pageSize?: string;
  pageOrientation?: 'portrait' | 'landscape';
  pageMargins?: [number, number, number, number];
  footer?: ((currentPage: number, pageCount: number) => PdfContent) | PdfContent;
  header?: ((currentPage: number, pageCount: number) => PdfContent) | PdfContent;
  info?: Record<string, string>;
}

declare module 'pdfmake/build/pdfmake' {
  const pdfMake: PdfMakeStatic;
  export default pdfMake;
}
