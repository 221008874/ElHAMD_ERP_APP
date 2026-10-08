/**
 * Print sheet: the canonical model as a formal corporate document.
 *
 * Layout, in order (see `chrome.ts` for why this order):
 *
 *   ┌ letterhead ────────────────────────────────────────────────┐
 *   │ مصنع الهمد              (right, largest)      contact (left) │
 *   │ السجل الضريبي: …                                         │
 *   ══════════════════════════ strong rule ══════════════════════│
 *   │              دفتر الأستاذ العام        (title, centred)    │
 *   │         من 2026-09-01 إلى 2026-09-30  (subtitle)          │
 *   │  الفترة        الحساب        نوع المستند        أصدره      │
 *   │  سبتمبر 2026    1141          إذن استلام        محمد عبد الله│
 *   ══════════════════════════ rule ═════════════════════════════│
 *   │  table                                                     │
 *   │  totals                                                    │
 *   ├ footer ────────────────────────────────────────────────────┤
 *   │ ✓ مُوثَّق في سجل التدقيق   EXP-2026…   SHA-256 9f2c…  [QR] │
 *   │ لا يُعتبر هذا المستند صحيحاً ما لم يطابق…                  │
 *   └────────────────────────────────────────────────────────────┘
 *
 * The first pass put the letterhead, title, subtitle, metadata and cells at
 * nearly the same size and ran an eight-line `snake_case` audit dump under the
 * table. The descent is now explicit, and the machine keys live on the
 * `معلومات التصدير` sheet instead of on the reader's page.
 */

import { QRCodeSVG } from 'qrcode.react';
import { footerCopy, rhythm, typeScale } from './theme';
import { buildVerificationQrValue, type FactoryDocumentIdentity } from './identity';
import { buildFacts, buildFooter, buildLetterhead } from './chrome';
import type { CanonicalCell, CanonicalDocumentModel } from './model';

// The sheet root is `dir="rtl"`, so these are written as LOGICAL utilities
// (`text-start`/`text-end`), matching the convention documented in
// DocPrintDialog/ProcurementSummaryCards: identical rendering today, and the
// layout cannot silently mirror if the sheet's direction ever changes.
const alignClass = (align: string): string =>
  align === 'center' ? 'text-center' : align === 'end' ? 'text-end' : 'text-start';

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
  const letterhead = buildLetterhead(identity);
  const facts = buildFacts(model, identity);
  const footer = buildFooter(identity);

  return (
    <div
      className="doc-print-sheet bg-white text-black"
      dir="rtl"
      data-orientation={model.orientation}
      style={{ fontFamily: 'IBM Plex Sans Arabic, sans-serif' }}
    >
      {/* ── 1. Letterhead ───────────────────────────────────────────── */}
      {/* Stacks below `sm`: side by side, a long Arabic company name is
          squeezed into a narrow column and breaks across four lines. */}
      <header
        className="flex flex-col gap-2 border-b-2 border-black pb-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
        style={{ marginBottom: rhythm.afterLetterhead }}
      >
        <div className="min-w-0 text-start">
          <h1
            className="m-0 font-bold leading-tight"
            style={{ fontSize: typeScale.letterheadName }}
          >
            {letterhead.name}
          </h1>
          {letterhead.details.map((line) => (
            <p
              key={line}
              className="m-0 mt-0.5 text-neutral-700"
              style={{ fontSize: typeScale.letterheadDetail }}
            >
              {line}
            </p>
          ))}
        </div>
        {/* Contact sits in the opposite corner, one item per line, so it is
            scannable instead of a run-on bullet-separated string. The comment
            must sit OUTSIDE the `&& (...)` below, or it becomes a second
            expression and the JSX fails to parse. */}
        {letterhead.contact.length > 0 && (
          <address className="shrink-0 not-italic text-neutral-600 sm:text-end">
            {letterhead.contact.map((line) => (
              <p
                key={line}
                className="m-0 leading-snug"
                style={{ fontSize: typeScale.letterheadDetail }}
              >
                <bdi dir="ltr">{line}</bdi>
              </p>
            ))}
          </address>
        )}
      </header>

      {/* ── 2. What this document is ─────────────────────────────────── */}
      <div className="text-center">
        <h2
          className="m-0 font-bold leading-tight"
          style={{ fontSize: typeScale.docTitle, marginBottom: rhythm.afterTitle }}
        >
          {model.title}
        </h2>
        {model.subtitle && (
          <p
            className="m-0 text-neutral-700"
            style={{ fontSize: typeScale.docSubtitle, marginBottom: rhythm.afterSubtitle }}
          >
            {model.subtitle}
          </p>
        )}
      </div>

      {/* ── 3. Facts that scope it ───────────────────────────────────── */}
      {facts.length > 0 && (
        <dl
          className="flex flex-wrap justify-center gap-x-8 gap-y-1 border-y border-neutral-300 py-2"
          style={{ marginBottom: rhythm.afterFacts }}
        >
          {facts.map((fact) => (
            <div key={fact.label} className="text-center">
              <dt
                className="m-0 text-neutral-500"
                style={{ fontSize: typeScale.factLabel }}
              >
                {fact.label}
              </dt>
              <dd
                className="m-0 font-semibold text-neutral-900"
                style={{ fontSize: typeScale.factValue }}
              >
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {/* ── 4. Data ──────────────────────────────────────────────────── */}
      {/* A wide report cannot fit a 320px screen. It scrolls in the on-screen
          preview and prints at its true width: `print:overflow-visible` stops
          the scroll container from clipping the page. */}
      <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
        <table className="doc-print-table w-full border-collapse">
        <thead>
          <tr>
            {model.columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className="border border-neutral-500 bg-neutral-200 px-1.5 py-2 text-center font-bold"
                style={{ fontSize: typeScale.tableHeader }}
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
                    style={{ fontSize: typeScale.tableCell }}
                  >
                    {renderCellText(cell, cell?.text)}
                  </td>
                );
              })}
            </tr>
          ))}
          {model.totals && (
            <tr>
              {model.columns.map((column, i) => (
                <td
                  key={column.key}
                  className={`border border-neutral-400 border-t-2 border-t-black bg-neutral-100 px-1.5 py-1.5 font-bold ${
                    i === 0 ? 'text-start' : 'text-end'
                  }`}
                  style={{ fontSize: typeScale.totalsCell }}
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
      </div>

      {model.rows.length === 0 && (
        <p className="py-6 text-center text-neutral-500" style={{ fontSize: typeScale.docSubtitle }}>
          لا توجد بيانات لعرضها
        </p>
      )}

      {/* ── 5. Proof: one discreet reference, not a debug dump ───────── */}
      <footer
        className="mt-3 flex items-center justify-between gap-4 border-t border-neutral-400 pt-2"
        style={{ marginTop: rhythm.beforeFooter }}
      >
        <div className="min-w-0 flex-1">
          <p
            className="m-0 font-semibold text-neutral-800"
            style={{ fontSize: typeScale.footerRef }}
          >
            <span aria-hidden="true">✓</span> {footer.status}
          </p>
          <p
            className="m-0 mt-0.5 text-neutral-600"
            style={{ fontSize: typeScale.footerRef }}
          >
            {footer.exportIdLabel}: <bdi dir="ltr" className="font-mono">{footer.exportId}</bdi>
            {'   •   '}
            {footer.hashLabel}:{' '}
            {/* The FULL digest: truncating it would make the audit claim
                impossible to check by hand. It is set small and quiet rather
                than given its own block. */}
            <bdi dir="ltr" className="font-mono break-all">{footer.hash}</bdi>
          </p>
          <p
            className="m-0 mt-1 max-w-[52ch] font-semibold text-neutral-800"
            style={{ fontSize: typeScale.footerNote }}
          >
            {footer.note}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-1">
          <QRCodeSVG
            value={buildVerificationQrValue(identity)}
            size={64}
            level="Q"
            marginSize={2}
            boostLevel={false}
            bgColor="#ffffff"
            fgColor="#000000"
            title="رمز التحقق من المستند"
          />
          <span className="text-center text-neutral-500" style={{ fontSize: typeScale.factLabel }}>
            {footerCopy.scanToVerify}
          </span>
        </div>
      </footer>
    </div>
  );
}
