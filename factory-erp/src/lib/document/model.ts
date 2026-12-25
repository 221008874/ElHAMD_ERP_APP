/**
 * Canonical business-document model.
 *
 * This is the single horizontal spine of the export system:
 *
 *   BusinessReportData  ->  CanonicalDocumentModel  ->  XLSX / PDF / Print / CSV
 *
 * A call site describes WHAT the document contains (title, columns, rows,
 * totals, document metadata) and never how it is rendered. The renderers all
 * consume the model produced here, so a formatting or layout fix reaches every
 * format at once, and no format can drift from the others.
 *
 * ── Determinism contract ──────────────────────────────────────────────────────
 * `canonicalHashInput()` is the ONLY thing the integrity hash covers. It is a
 * pure function of the business data: the same dataset always yields the same
 * string, on any machine, in any locale. It deliberately excludes the export id,
 * the generated-at timestamp, the company block, the generator, page setup,
 * column widths, the XLSX XML and the PDF byte stream -- none of which are
 * deterministic, and all of which are generated *after* hashing.
 *
 * Consequently a formatted value must be produced by a locale-independent
 * formatter, and dates are rendered in UTC. That also keeps the numbers on the
 * page identical to the ones today's CSV emits (`toISOString().slice(0, 10)`),
 * so migrating a report to XLSX/PDF does not silently shift any date.
 */

export type DocumentValueType =
  | 'text'
  | 'integer'
  | 'number'
  | 'currency'
  | 'percent'
  | 'date'
  | 'datetime';

export type DocumentAlign = 'start' | 'center' | 'end';

export interface DocumentColumn {
  /** Property of the row object holding this value. */
  key: string;
  /** Arabic (or English) header text. */
  label: string;
  type?: DocumentValueType;
  /** Column alignment; defaults by type (numbers end, text start, dates center). */
  align?: DocumentAlign;
  /** Relative layout weight. Omit to auto-size from content. */
  width?: number;
  /**
   * Currency spoken by تفقيط when this column is the document's one monetary
   * total, e.g. "جنيه مصري". Only read when `type` is `'currency'` -- a numeric
   * quantity total must never be labelled with a currency.
   */
  currencyName?: string;
  /**
   * How the totals row aggregates this column. `sum` adds the numeric values;
   * `count` counts non-empty cells; `none` leaves the cell empty.
   * Defaults to `none` for text-like types and `sum` for numeric ones.
   */
  aggregate?: 'sum' | 'count' | 'none';
}

export type DocumentRow = Record<string, unknown>;

/** Explicit totals row, when a call site needs totals the columns cannot express. */
export interface DocumentTotals {
  label: string;
  /** Per-column displayed text, keyed by column key. Missing keys render empty. */
  values: Record<string, string | number | null>;
}

export type DocumentKind = 'report' | 'document';

export interface BusinessReportData {
  /** Document title, e.g. "تقرير مستويات المخزون". */
  title: string;
  /** Optional period / filter description under the title. */
  subtitle?: string;
  /** Stable machine code for audit cross-reference. */
  reportCode?: string;
  /** `report` exports go through the reports permission gate. */
  kind?: DocumentKind;
  columns: DocumentColumn[];
  rows: DocumentRow[];
  /** Explicit totals row; otherwise derived from each column's `aggregate`. */
  totals?: DocumentTotals;
  /** Document-level metadata (period, filters, document number). */
  meta?: Record<string, string | number | null | undefined>;
  orientation?: 'portrait' | 'landscape';
  /** Server-enforced `reports:read` + `reports:export` gate. */
  requireReportExportPermission?: boolean;
  /** Basename without extension. */
  filename: string;
}

// ── Resolved model ────────────────────────────────────────────────────────────

export interface CanonicalCell {
  /** Normalised source value: number, Date, or string. */
  raw: unknown;
  /** Deterministic display text. This is what every renderer shows. */
  text: string;
  /** Numeric value when aggregable, else null. */
  numeric: number | null;
  type: DocumentValueType;
  align: DocumentAlign;
}

export interface CanonicalRow {
  cells: CanonicalCell[];
  byKey: Record<string, CanonicalCell>;
}

export interface CanonicalTotals {
  label: string;
  byKey: Record<string, string>;
}

export interface CanonicalDocumentModel {
  kind: DocumentKind;
  title: string;
  subtitle?: string;
  reportCode?: string;
  orientation: 'portrait' | 'landscape';
  columns: DocumentColumn[];
  rows: CanonicalRow[];
  totals?: CanonicalTotals;
  meta: Array<{ label: string; value: string }>;
  /** Business rows only. Metadata and totals are never counted as data rows. */
  rowCount: number;
  requireReportExportPermission: boolean;
  /** Basename without extension. */
  filename: string;
}

// ── Locale-independent formatting ────────────────────────────────────────────

const NUMERIC_TYPES: ReadonlySet<DocumentValueType> = new Set<DocumentValueType>([
  'integer',
  'number',
  'currency',
  'percent',
]);

/** Logical alignment for a column type when the column does not declare one. */
export function defaultAlign(type: DocumentValueType): DocumentAlign {
  switch (type) {
    case 'integer':
    case 'number':
    case 'currency':
    case 'percent':
      return 'end';
    case 'date':
    case 'datetime':
      return 'center';
    default:
      return 'start';
  }
}

/**
 * Fixed thousands grouping with no locale involvement. `toLocaleString` would
 * render differently under `ar-EG` vs `en-US`, which would make the hash
 * machine-dependent; this cannot.
 */
function groupThousands(fixed: string): string {
  const negative = fixed.startsWith('-');
  const unsigned = negative ? fixed.slice(1) : fixed;
  const [whole = '', fraction] = unsigned.split('.');
  let out = '';
  for (let i = 0; i < whole.length; i += 1) {
    if (i > 0 && (whole.length - i) % 3 === 0) out += ',';
    out += whole[i];
  }
  return (negative ? '-' : '') + out + (fraction ? '.' + fraction : '');
}

function toNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string') {
    // Tolerate a thousands separator or an Arabic decimal separator in
    // pre-formatted strings so a text cell does not silently become 0.
    const cleaned = raw.replace(/[,\u066B\s]/g, '').replace(/\u066C/g, '.');
    if (cleaned === '' || !/^[-+]?[\d.eE]+$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Parse a formatted cell or total back to a number.
 *
 * The canonical model stores display TEXT (grouped, with the project's decimal
 * separators), so anything that needs the numeric value again -- the tafqeet
 * line on the print sheet, for one -- must read it through the same tolerant
 * parser the model itself used, never a second ad-hoc regex.
 */
export function parseFormattedNumber(text: string): number | null {
  return toNumber(text);
}

/** Extract a Date from a Date, a Firestore Timestamp, an epoch, or a string. */
function toDate(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (raw && typeof raw === 'object') {
    const candidate = raw as { toDate?: () => Date };
    if (typeof candidate.toDate === 'function') {
      const d = candidate.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** UTC ISO date, e.g. `2026-09-28`. Matches what today's CSV already emits. */
function formatDateUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function formatDateTimeUtc(d: Date): string {
  return `${formatDateUtc(d)} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}

function formatNumeric(value: number, type: DocumentValueType): string {
  switch (type) {
    case 'integer':
      return groupThousands(String(Math.round(value)));
    case 'percent':
      return `${groupThousands(value.toFixed(2))}%`;
    case 'currency':
    case 'number':
    default:
      return groupThousands(value.toFixed(2));
  }
}

/** Deterministic display text for one cell. */
export function formatCellValue(raw: unknown, type: DocumentValueType): string {
  if (raw === null || raw === undefined) return '';
  if (type === 'date' || type === 'datetime') {
    const d = toDate(raw);
    return d ? (type === 'date' ? formatDateUtc(d) : formatDateTimeUtc(d)) : '';
  }
  if (NUMERIC_TYPES.has(type)) {
    const n = toNumber(raw);
    if (n === null) return raw === '' ? '' : String(raw);
    return formatNumeric(n, type);
  }
  if (typeof raw === 'boolean') return raw ? 'نعم' : 'لا';
  if (typeof raw === 'object') {
    const d = toDate(raw);
    if (d) return formatDateUtc(d);
    // A nested map/array has no scalar rendering. Returning '' made it vanish
    // from every export format with no signal; JSON keeps it visible.
    try {
      return JSON.stringify(raw);
    } catch {
      return '';
    }
  }
  return String(raw);
}

// ── Model construction ───────────────────────────────────────────────────────

function effectiveAggregate(column: DocumentColumn): 'sum' | 'count' | 'none' {
  if (column.aggregate) return column.aggregate;
  return NUMERIC_TYPES.has(column.type ?? 'text') ? 'sum' : 'none';
}

function buildCell(raw: unknown, column: DocumentColumn): CanonicalCell {
  const type = column.type ?? 'text';
  return {
    raw,
    text: formatCellValue(raw, type),
    numeric: NUMERIC_TYPES.has(type) ? toNumber(raw) : null,
    type,
    align: column.align ?? defaultAlign(type),
  };
}

function deriveTotals(columns: DocumentColumn[], rows: CanonicalRow[]): CanonicalTotals | undefined {
  const wanted = columns.filter((c) => effectiveAggregate(c) !== 'none');
  if (wanted.length === 0) return undefined;

  const byKey: Record<string, string> = {};
  for (const column of wanted) {
    const mode = effectiveAggregate(column);
    if (mode === 'sum') {
      let sum = 0;
      let seen = false;
      for (const row of rows) {
        const n = row.byKey[column.key]?.numeric;
        if (n !== null && n !== undefined) {
          sum += n;
          seen = true;
        }
      }
      byKey[column.key] = seen ? formatNumeric(sum, column.type ?? 'number') : '';
    } else {
      let count = 0;
      for (const row of rows) {
        if (row.byKey[column.key]?.text !== '') count += 1;
      }
      byKey[column.key] = String(count);
    }
  }
  return { label: 'الإجمالي', byKey };
}

function normaliseMeta(
  meta: BusinessReportData['meta'],
): Array<{ label: string; value: string }> {
  if (!meta) return [];
  const out: Array<{ label: string; value: string }> = [];
  for (const [label, value] of Object.entries(meta)) {
    if (value === null || value === undefined || value === '') continue;
    out.push({ label, value: String(value) });
  }
  return out;
}

/**
 * Build the format-agnostic model. Pure: no I/O, no clock, no randomness, so
 * the same `BusinessReportData` always yields the same model and the same hash.
 */
export function buildCanonicalDocument(data: BusinessReportData): CanonicalDocumentModel {
  const columns = data.columns;
  const rows: CanonicalRow[] = data.rows.map((row) => {
    const cells = columns.map((column) => buildCell(row[column.key], column));
    const byKey: Record<string, CanonicalCell> = {};
    columns.forEach((column, i) => {
      byKey[column.key] = cells[i] as CanonicalCell;
    });
    return { cells, byKey };
  });

  const totals = data.totals
    ? { label: data.totals.label, byKey: normaliseTotalsValues(data.totals, columns) }
    : deriveTotals(columns, rows);

  const model: CanonicalDocumentModel = {
    kind: data.kind ?? 'report',
    title: data.title,
    orientation: data.orientation ?? resolveOrientation(columns),
    columns,
    rows,
    meta: normaliseMeta(data.meta),
    rowCount: rows.length,
    requireReportExportPermission: data.requireReportExportPermission ?? false,
    // Sanitised ONCE here: the filename is used as-is by the PDF renderer and
    // the browser download, while XLSX used to sanitise it again for its own
    // path. A title-derived name may contain `/`, `:` or `?`, which is illegal
    // on Windows and in a download attribute.
    filename: safeFilename(data.filename),
  };
  if (data.subtitle) model.subtitle = data.subtitle;
  if (data.reportCode) model.reportCode = data.reportCode;
  if (totals) model.totals = totals;
  return model;
}

function normaliseTotalsValues(
  totals: DocumentTotals,
  columns: DocumentColumn[],
): Record<string, string> {
  const byKey: Record<string, string> = {};
  for (const column of columns) {
    const raw = totals.values[column.key];
    if (raw === null || raw === undefined || raw === '') {
      byKey[column.key] = '';
      continue;
    }
    const type = column.type ?? 'text';
    byKey[column.key] = NUMERIC_TYPES.has(type)
      ? formatCellValue(raw, type)
      : String(raw);
  }
  return byKey;
}

/** Landscape past this many columns; A4 portrait gets cramped. */
export const LANDSCAPE_COLUMN_THRESHOLD = 7;

/** Explicit orientation wins; otherwise landscape once the table is wide. */
export function resolveOrientation(columns: DocumentColumn[]): 'portrait' | 'landscape' {
  return columns.length > LANDSCAPE_COLUMN_THRESHOLD ? 'landscape' : 'portrait';
}

// ── Canonical hash input ─────────────────────────────────────────────────────

/**
 * Escape one cell so the line-based canonical encoding is INJECTIVE.
 *
 * Without this, a value containing a newline would inject a line break and two
 * different datasets could serialise to the same canonical string — a single
 * value `"a\nb"` in one row is indistinguishable from two values `"a"` and
 * `"b"` in two rows, so two different documents would share one hash. Column
 * separation alone does not prevent that, because the attacker controls the
 * row separator too. Escaping the backslash first makes the transform
 * reversible, so distinct data always yields distinct bytes.
 */
function encodeCell(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    // U+001F UNIT SEPARATOR is the column delimiter of the canonical encoding.
    // A control character in a regex is intentional here, not an accident: the
    // alternative (a printable delimiter) would let a cell value forge one.
    // eslint-disable-next-line no-control-regex
    .replace(//g, '\\u');
}

/**
 * The exact string the SHA-256 is computed over: the column header line
 * followed by one line per business row, columns separated by U+001F (unit
 * separator) and each cell backslash-escaped.
 *
 * Totals, document metadata, the export id and the generated-at stamp are
 * deliberately absent: they are presentation, or they are minted after hashing.
 */
export function canonicalHashInput(model: CanonicalDocumentModel): string {
  const sep = '\u001f';
  const lines: string[] = [model.columns.map((c) => encodeCell(c.label)).join(sep)];
  for (const row of model.rows) {
    lines.push(model.columns.map((c) => encodeCell(row.byKey[c.key]?.text ?? '')).join(sep));
  }
  return lines.join('\n');
}

/** Default filename stem -> safe, non-empty, extension-free. */
export function safeFilename(name: string): string {
  const cleaned = name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-');
  return cleaned === '' ? 'export' : cleaned;
}

// ── Column type inference ────────────────────────────────────────────────────

/**
 * Infer a column's type from the values actually present.
 *
 * This is what lets an existing `{ key, label }[]` column list produce a
 * properly formatted document without editing the report: numeric columns
 * arrive as real numbers with thousands separators, ISO dates arrive as dates,
 * and totals are derived for the numeric ones. Without it, every legacy report
 * would have exported money and quantities as unformatted text and omitted the
 * totals row entirely.
 *
 * Only assigns a type when EVERY non-empty value agrees, so a column that
 * mixes text and numbers stays text rather than silently zeroing.
 */
export function withInferredTypes(
  columns: DocumentColumn[],
  rows: DocumentRow[],
): DocumentColumn[] {
  return columns.map((column) => {
    if (column.type) return column;
    const values = rows.map((r) => r[column.key]).filter((v) => v !== null && v !== undefined && v !== '');
    if (values.length === 0) return column;
    // REAL numbers only. Numeric-looking STRINGS are identifiers far more often
    // than amounts (phone numbers, tax ids, barcodes, zero-padded codes): typing
    // them as numbers applied thousands grouping and dropped leading zeros
    // ("01001234567" -> "10,001,234,567"). Booleans are excluded for the same
    // reason -- formatCellValue renders them as نعم/لا, but toNumber would turn
    // them into 1/0 first.
    if (values.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      return { ...column, type: 'number' };
    }
    if (values.every((v) => toDate(v) !== null && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v))) {
      return { ...column, type: 'date' };
    }
    return column;
  });
}
