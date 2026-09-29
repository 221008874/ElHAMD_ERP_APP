/**
 * Print renderer: the canonical model as a print-optimised sheet.
 *
 * This is the third consumer of the same model as XLSX and PDF, which is the
 * point of the architecture -- the printed page and the PDF cannot disagree
 * about values, totals or verification because neither assembles its own data.
 *
 * Print-specific behaviour:
 *  - `<thead>` is `table-header-group`, so the column header repeats on every
 *    page. This is the browser-native equivalent of the PDF's `headerRows`.
 *  - `@page` carries A4 with the model's orientation, so the sheet matches the
 *    PDF's paper.
 *  - `page-break-inside: avoid` on rows, so a row is never split across pages.
 *  - Everything is greyscale and hairline-ruled: legible on a mono printer,
 *    and after a second photocopy.
 *  - The verification footer carries the export id and hash. Page *numbers* in
 *    the print path come from the browser's own print dialog (headers and
 *    footers), which is where every printed document gets them; the PDF path
 *    embeds its own "صفحة N من M" because it owns its pagination.
 */

import { QRCodeSVG } from 'qrcode.react';
import { factoryHeaderFields, verificationFields, buildVerificationQrValue, type FactoryDocumentIdentity } from './identity';
import type { CanonicalCell, CanonicalDocumentModel } from './model';

const alignClass = (align: string): string =>
  align === 'center' ? 'text-center' : align === 'end' ? 'text-left' : 'text-right';

const NUMERIC_TYPES = new Set(['integer', 'number', 'currency', 'percent']);

/**
 * Render a cell's text, isolating numeric runs from the RTL paragraph.
 *
 * A minus sign is a NEUTRAL character, so in an Arabic (RTL) paragraph the bidi
 * algorithm treats `-12,500.00` as a number followed by a sign and renders it
 * as `12,500.00-` -- the minus visibly detached from the amount it belongs to.
 * On a financial document that is not cosmetic: a credit balance reads as a
 * debit at a glance. Wrapping the number in an LTR isolate pins the sign to
 * the digits in both directions.
 *
 * `text` is authoritative and is NEVER defaulted from the cell: the totals row
 * passes its own text for every column, and a column with no aggregate must
 * render empty rather than silently repeating the first data row's value.
 * `cell` only supplies the TYPE, which decides the isolation.
 */
function renderCellText(cell: CanonicalCell | undefined, text: string | undefined) {
  const value = text ?? '';
  if (value === '') return '';
  if (cell && NUMERIC_TYPES.has(cell.type)) {
    return <bdi dir="ltr">{value}</bdi>;
  }
  return value;
}

export function DocumentPrintSheet({
  model,
  identity,
}: {
  model: CanonicalDocumentModel;
  identity: FactoryDocumentIdentity;
}) {
  const factory = factoryHeaderFields(identity.company);

  return (
      <div
        className="doc-print-sheet bg-white text-black"
        dir="rtl"
        data-orientation={model.orientation}
        style={{ fontFamily: 'IBM Plex Sans Arabic, sans-serif' }}
      >

      {factory.length > 0 && (
        <header className="mb-3 border-b-2 border-black pb-2 text-center">
          <h1 className="m-0 text-lg font-bold leading-tight">{identity.company?.name}</h1>
          {factory.some((f) => f.label !== 'اسم المصنع') && (
            <p className="m-0 mt-0.5 text-[10px] leading-snug text-neutral-600">
              {factory
                .filter((f) => f.label !== 'اسم المصنع')
                .map((f) => `${f.label}: ${f.value}`)
                .join('   •   ')}
            </p>
          )}
        </header>
      )}

      <div className="mb-2 text-center">
        <h2 className="m-0 text-base font-bold leading-tight">{model.title}</h2>
        {model.subtitle && <p className="m-0 mt-0.5 text-[11px] text-neutral-700">{model.subtitle}</p>}
        {model.meta.length > 0 && (
          <p className="m-0 mt-0.5 text-[10px] text-neutral-600">
            {model.meta.map((m) => `${m.label}: ${m.value}`).join('   •   ')}
          </p>
        )}
      </div>

      <table className="doc-print-table w-full border-collapse text-[10px]">
        <thead>
          <tr>
            {model.columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className="border border-neutral-400 bg-neutral-200 px-1.5 py-1.5 text-center font-bold"
                style={column.width ? { width: `${column.width}%` } : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row, i) => (
            <tr key={i} className={i % 2 === 1 ? 'bg-neutral-50' : undefined}>
              {model.columns.map((column) => {
                const cell = row.byKey[column.key];
                return (
                  <td
                    key={column.key}
                    className={`border border-neutral-300 px-1.5 py-1 align-top ${alignClass(cell?.align ?? 'start')}`}
                  >
                    {renderCellText(cell, cell?.text)}
                  </td>
                );
              })}
            </tr>
          ))}
          {model.totals && (
            <tr className="bg-neutral-100 font-bold">
              {model.columns.map((column, i) => (
                <td
                  key={column.key}
                  className={`border-2 border-t-black border-neutral-400 px-1.5 py-1.5 ${
                    i === 0 ? 'text-right' : 'text-left'
                  }`}
                >
                  {i === 0
                    ? model.totals?.label
                    : renderCellText(model.rows[0]?.byKey[column.key], model.totals?.byKey[column.key])}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>

      {model.rows.length === 0 && (
        <p className="py-6 text-center text-[11px] text-neutral-600">لا توجد بيانات لعرضها</p>
      )}

      <footer className="mt-4 flex items-start justify-between gap-3 border-t border-black pt-2">
        <div className="flex-1 text-[9px] leading-relaxed">
          {verificationFields(identity)
            .filter((f) => f.label !== 'verify')
            .map((f) => (
              <div key={f.label}>
                {f.label}: <bdi dir="ltr" className={f.machine ? 'font-mono' : undefined}>{f.value}</bdi>
              </div>
            ))}
          <div className="mt-1 max-w-[38ch] font-semibold">
            {verificationFields(identity).find((f) => f.label === 'verify')?.value}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-1 border border-black bg-white p-1.5">
          <QRCodeSVG
            value={buildVerificationQrValue(identity)}
            size={84}
            level="Q"
            marginSize={3}
            boostLevel={false}
            bgColor="#ffffff"
            fgColor="#000000"
            title="رمز التحقق من المستند"
          />
          <span className="text-center text-[8px] font-medium">امسح الرمز للتحقق</span>
        </div>
      </footer>
    </div>
  );
}
