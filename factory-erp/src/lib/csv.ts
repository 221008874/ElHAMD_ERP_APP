/**
 * Minimal, strict CSV reader for the data-import screen.
 *
 * The counterpart of the export pipeline: what the app writes out (UTF-8 with a
 * BOM, quoted cells) must come back in unchanged. Rules:
 *
 *   - a leading UTF-8 BOM is dropped (Excel adds one to every UTF-8 CSV it saves,
 *     and it would otherwise become part of the first header name);
 *   - RFC 4180 quoting: `"` starts a quoted cell, `""` is a literal quote inside
 *     it, and a quoted cell may contain commas, CR/LF and the delimiter;
 *   - CRLF, LF and lone CR all end a record;
 *   - a trailing newline does not produce an empty record.
 *
 * Deliberately NOT lenient: an unterminated quote is an error, not a guess. A
 * silently mis-parsed row becomes a wrong record in the database, which is
 * exactly what an import must never do.
 */

export class CsvParseError extends Error {
  constructor(message: string, readonly line: number) {
    super(`${message} (line ${line})`);
    this.name = 'CsvParseError';
  }
}

export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let i = 0;

  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    // Skip the blank line a trailing newline leaves behind.
    if (!(record.length === 1 && record[0] === '')) records.push(record);
    record = [];
  };

  while (i < source.length) {
    const ch = source[i]!;

    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      if (field.length > 0) {
        throw new CsvParseError('unexpected quote inside an unquoted field', line);
      }
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      endRecord();
      line += 1;
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }

  if (inQuotes) throw new CsvParseError('unterminated quoted field', line);
  if (field.length > 0 || record.length > 0) endRecord();

  return records;
}

export interface CsvTable {
  headers: string[];
  /** One entry per non-empty data row, keyed by header. */
  rows: Array<Record<string, string>>;
}

/**
 * Turn parsed records into a header-keyed table.
 *
 * A row with more cells than headers is refused rather than truncated: it
 * almost always means an unescaped comma, and dropping the surplus would
 * silently shift every later column.
 */
export function toTable(records: string[][]): CsvTable {
  const [headerRow, ...dataRows] = records;
  if (!headerRow || headerRow.length === 0) return { headers: [], rows: [] };

  const headers = headerRow.map((h) => h.trim());
  const seen = new Set<string>();
  for (const header of headers) {
    if (header === '') throw new CsvParseError('empty column header', 1);
    if (seen.has(header)) throw new CsvParseError(`duplicate column header "${header}"`, 1);
    seen.add(header);
  }

  const rows: Array<Record<string, string>> = [];
  dataRows.forEach((cells, index) => {
    const isEmpty = cells.every((c) => c.trim() === '');
    if (isEmpty) return;
    if (cells.length > headers.length) {
      throw new CsvParseError(`row has ${cells.length} cells but the header has ${headers.length}`, index + 2);
    }
    const row: Record<string, string> = {};
    headers.forEach((header, i) => {
      row[header] = (cells[i] ?? '').trim();
    });
    rows.push(row);
  });

  return { headers, rows };
}
