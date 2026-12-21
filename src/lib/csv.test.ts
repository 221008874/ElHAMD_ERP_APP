/**
 * CSV reader -- the import counterpart of the export pipeline.
 *
 * The cases that matter are the ones an Excel round trip actually produces:
 * a UTF-8 BOM, CRLF line endings, quoted Arabic cells containing commas, and
 * doubled quotes. The refusal cases matter more: an unterminated quote or a row
 * with more cells than headers must fail loudly, because a silently shifted
 * column becomes a wrong record in the database.
 */
import { describe, it, expect } from 'vitest';
import { parseCsv, toTable, CsvParseError } from './csv';

describe('parseCsv', () => {
  it('parses a simple table', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('strips the BOM Excel writes', () => {
    expect(parseCsv('\uFEFFcode,name\nP-1,صامولة')).toEqual([['code', 'name'], ['P-1', 'صامولة']]);
  });

  it('accepts CRLF, LF and a lone CR', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,b\n1,2\n')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,b\r1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('keeps commas and newlines inside quoted cells', () => {
    expect(parseCsv('a,b\n"x, y","line1\nline2"')).toEqual([['a', 'b'], ['x, y', 'line1\nline2']]);
  });

  it('unescapes doubled quotes', () => {
    expect(parseCsv('a\n"say ""hi"""')).toEqual([['a'], ['say "hi"']]);
  });

  it('does not emit a trailing empty record', () => {
    expect(parseCsv('a,b\n1,2\n')).toHaveLength(2);
    expect(parseCsv('a,b\n1,2')).toHaveLength(2);
  });

  it('keeps empty cells', () => {
    expect(parseCsv('a,b,c\n1,,3')).toEqual([['a', 'b', 'c'], ['1', '', '3']]);
  });

  it('refuses an unterminated quote instead of guessing', () => {
    expect(() => parseCsv('a\n"unterminated')).toThrow(CsvParseError);
  });

  it('refuses a quote in the middle of an unquoted field', () => {
    expect(() => parseCsv('a\nab"cd"')).toThrow(/unexpected quote/);
  });
});

describe('toTable', () => {
  it('keys rows by the trimmed header', () => {
    expect(toTable(parseCsv(' code , name \nP-1,Bolt'))).toEqual({
      headers: ['code', 'name'],
      rows: [{ code: 'P-1', name: 'Bolt' }],
    });
  });

  it('pads a short row with empty strings', () => {
    expect(toTable(parseCsv('a,b\n1')).rows).toEqual([{ a: '1', b: '' }]);
  });

  it('drops fully empty rows', () => {
    expect(toTable(parseCsv('a,b\n1,2\n,\n')).rows).toHaveLength(1);
  });

  it('refuses a row with more cells than headers (a shifted column)', () => {
    expect(() => toTable(parseCsv('a,b\n1,2,3'))).toThrow(/3 cells but the header has 2/);
  });

  it('refuses an empty or duplicate header', () => {
    expect(() => toTable(parseCsv('a,,c\n1,2,3'))).toThrow(/empty column header/);
    expect(() => toTable(parseCsv('a,a\n1,2'))).toThrow(/duplicate column header/);
  });

  it('returns an empty table for empty input', () => {
    expect(toTable([])).toEqual({ headers: [], rows: [] });
  });
});
