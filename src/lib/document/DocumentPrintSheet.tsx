/**
 * Print sheet: the canonical model as a formal corporate document.
 *
 * Layout, in order (see `chrome.ts` for why this order):
 *
 *   ┌ letterhead ────────────────────────────────────────────────┐
 *   │ [م] مصنع الهمد        دفتر الأستاذ العام    (right)        │
 *   │     السجل الضريبي: …  GL-…  [تقرير • 2 صف]                 │
 *   ══════════════════════════ strong rule ══════════════════════│
 *   │  الفترة   │  الحساب   │  أصدره  │  تاريخ الإصدار  (grid)   │
 *   ├────────────────────────────────────────────────────────────┤
 *   │  table (header band, ruled cells) + totals row             │
 *   ├────────────────────────────────────────────────────────────┤
 *   │                    ┌ الإجمالي (totals box) ┐               │
 *   ├ signatures ────────────────────────────────────────────────┤
 *   │  أصدره  │  تاريخ الإصدار  │  رقم التصدير                   │
 *   ├ footer ────────────────────────────────────────────────────┤
 *   │ ✓ مُوثَّق في سجل التدقيق   EXP-2026…   SHA-256 9f2c…  [QR] │
 *   │ لا يُعتبر هذا المستند صحيحاً ما لم يطابق…                  │
 *   └────────────────────────────────────────────────────────────┘
 *
 * The sheet is monochrome paper: white background, black ink, no `dark:`
 * variants. It is printed, photocopied and faxed, so nothing may depend on the
 * app theme or on hue. The totals row stays inside the table (that is the
 * canonical model's contract), and the summary box restates it in the
 * document's own summary area.
 */

import { QRCodeSVG } from 'qrcode.react';
import { footerCopy, rhythm, typeScale } from './theme';
import { buildVerificationQrValue, type FactoryDocumentIdentity } from './identity';
import { buildFacts, buildFooter, buildLetterhead } from './chrome';
import { tafqeet } from './tafqeet';
import { defaultAlign, parseFormattedNumber } from './model';
import type { CanonicalDocumentModel, DocumentValueType } from './model';

// The sheet root is `dir="rtl"`, so these are written as LOGICAL utilities
// (`text-start`/`text-end`), matching the convention documented in
// DocPrintDialog/ProcurementSummaryCards: identical rendering today, and the
// layout cannot silently mirror if the sheet's direction ever changes.
const alignClass = (align: string): string =>
  align === 'center' ? 'text-center' : align === 'end' ? 'text-end' : 'text-start';

const NUMERIC_TYPES = new Set(['integer', 'number', 'currency', 'percent']);

/**
 * The one amount a document's total can be spoken as, or null.
 *
 * تفقيط states a single figure in words, so it is only printed when the
 * document has exactly ONE monetary column -- a currency column if it has any,
 * otherwise the single numeric one. With several monetary columns there is no
 * way to know which total is "the" total, and confident words about the wrong
 * number are worse than no words at all.
 */
function grandTotalAmount(model: CanonicalDocumentModel): { amount: number; currencyName?: string } | null {
  if (!model.totals) return null;
  const currencyColumns = model.columns.filter((c) => c.type === 'currency');
  const candidates = currencyColumns.length > 0
    ? currencyColumns
    : model.columns.filter((c) => c.type === 'number' || c.type === 'integer');
  if (candidates.length !== 1) return null;
  const column = candidates[0]!;
  const text = model.totals.byKey[column.key];
  if (!text) return null;
  const amount = parseFormattedNumber(text);
  if (amount === null) return null;
  // The currency is only named for an explicitly MONETARY column. The numeric
  // fallback may be a quantity, and "خمسة جنيه" for five pieces would be worse
  // than the neutral words.
  return {
    amount,
    ...(column.type === 'currency' && column.currencyName ? { currencyName: column.currencyName } : {}),
  };
}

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
 * `type` only decides the isolation.
 */
function renderCellText(type: DocumentValueType | undefined, text: string | undefined) {
  const value = text ?? '';
  if (value === '') return '';
  if (type && NUMERIC_TYPES.has(type)) {
    return <bdi dir="ltr">{value}</bdi>;
  }
  return value;
}

export function DocumentPrintSheet({
  model,
  identity,
  currencyName,
}: {
  model: CanonicalDocumentModel;
  identity: FactoryDocumentIdentity;
  /** Currency as it should read in the tafqeet line, e.g. "جنيه مصري". */
  currencyName?: string;
}) {
  const letterhead = buildLetterhead(identity);
  const facts = buildFacts(model, identity);
  const footer = buildFooter(identity);
  const totals = model.totals;
  const totalAmount = grandTotalAmount(model);
  // The spoken currency: an explicit prop wins, otherwise the column's own
  // declared currency (only ever set on a monetary column).
  const spokenCurrency = currencyName ?? totalAmount?.currencyName;
  // Same relative-width contract as the PDF renderer: a declared column width
  // used to be honoured by XLSX alone.
  const columnWidthPct = (() => {
    if (!model.columns.some((c) => typeof c.width === 'number' && c.width > 0)) return null;
    const weights = model.columns.map((c) => (typeof c.width === 'number' && c.width > 0 ? c.width : 1));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return weights.map((weight) => (weight / total) * 100);
  })();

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
        <div className="flex min-w-0 items-start gap-3">
          {/* No logo field exists in General Settings, so the mark is the
              company's own initial -- a text tile, never an invented image. */}
          {letterhead.name ? (
            <div
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded border-2 border-black bg-white font-bold"
              style={{ fontSize: typeScale.docTitle }}
            >
              {letterhead.name.charAt(0)}
            </div>
          ) : null}
          <div className="min-w-0 text-start">
            {letterhead.name ? (
              <h1
                className="m-0 font-bold leading-tight"
                style={{ fontSize: typeScale.letterheadName }}
              >
                {letterhead.name}
              </h1>
            ) : null}
            {letterhead.details.map((line) => (
              <p
                key={line}
                className="m-0 mt-0.5 text-neutral-700"
                style={{ fontSize: typeScale.letterheadDetail }}
              >
                {line}
              </p>
            ))}
            {/* Contact sits under the identity, one item per line, so it is
                scannable instead of a run-on bullet-separated string. */}
            {letterhead.contact.length > 0 && (
              <address className="mt-0.5 not-italic text-neutral-600">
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
          </div>
        </div>

        {/* What this document is, opposite the identity (as on a formal
            letterhead): title, scope, machine code and a status stamp. */}
        <div className="shrink-0 text-start sm:text-end">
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
          {model.reportCode ? (
            <p
              className="m-0 font-mono text-neutral-600"
              dir="ltr"
              style={{ fontSize: typeScale.footerRef }}
            >
              {model.reportCode}
            </p>
          ) : null}
          <span
            className="mt-1 inline-block rounded border border-black px-2 py-0.5 font-semibold"
            style={{ fontSize: typeScale.factLabel }}
          >
            {model.kind === 'report' ? 'تقرير' : 'مستند'} • {model.rowCount} صف
          </span>
        </div>
      </header>

      {/* ── 2. Facts that scope it (two-column metadata grid) ───────── */}
      {facts.length > 0 && (
        <dl
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          style={{ marginBottom: rhythm.afterFacts }}
        >
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex min-w-0 items-center justify-between gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-3 py-2"
            >
              <dt className="m-0 shrink-0 font-medium text-light-on-surface-variant" style={{ fontSize: typeScale.factLabel }}>
                {fact.label}
              </dt>
              <dd
                // NOT `truncate`: a metadata value (a period, a filter, an
                // account name) is content of the document, and clipping it
                // with an ellipsis silently dropped what it said on the printed
                // page. `break-words` keeps a long token inside the cell.
                className="m-0 min-w-0 break-words text-end font-bold text-light-on-surface"
                style={{ fontSize: typeScale.factValue }}
              >
                <bdi>{fact.value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {/* ── 3. Data ──────────────────────────────────────────────────── */}
      {/* A wide report cannot fit a 320px screen. It scrolls in the on-screen
          preview and prints at its true width: `print:overflow-visible` stops
          the scroll container from clipping the page. */}
      <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
        <table className="doc-print-table w-full border-collapse border border-black">
          <caption className="sr-only">{model.title}</caption>
          {columnWidthPct && (
            <colgroup>
              {model.columns.map((column, index) => (
                <col key={column.key} style={{ width: `${columnWidthPct[index]}%` }} />
              ))}
            </colgroup>
          )}
          <thead>
            <tr className="border-b-2 border-light-on-surface">
              {model.columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  // Same rule as the PDF: a header sits over its own data.
                  className={`border border-light-outline-variant bg-light-surface-container-high px-2.5 py-2 font-bold ${alignClass(column.align ?? defaultAlign(column.type ?? 'text'))}`}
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
                      className={`border border-neutral-400 px-1.5 py-1 align-middle ${alignClass(cell?.align ?? 'start')}`}
                      style={{ fontSize: typeScale.tableCell }}
                    >
                      {renderCellText(cell?.type, cell?.text)}
                    </td>
                  );
                })}
              </tr>
            ))}
            {totals && (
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
                      ? totals.label
                      : renderCellText(column.type, totals.byKey[column.key])}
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

      {/* ── 4. Summary: the totals box opposite an (absent) notes box ── */}
      {/* The canonical model has no notes field, so the dashed notes box is
          omitted rather than filled with invented copy; the totals box
          restates the table's totals row in the document's summary area. */}
      {totals && (
        <section className="mt-3 flex flex-wrap items-start justify-between gap-4">
          {/* تفقيط: the total stated in words, which is what survives a bad
              photocopy. Rendered only when the document has one unambiguous
              monetary total (see grandTotalAmount). */}
          <div className="min-w-[240px] flex-1">
            {totalAmount !== null && (
              <div className="leading-relaxed" style={{ fontSize: typeScale.totalsCell }}>
                <span className="font-bold">تفقيط الإجمالي: </span>
                <span>{tafqeet(totalAmount.amount, spokenCurrency ? { currencyName: spokenCurrency } : {})}</span>
              </div>
            )}
          </div>
          <div className="w-full max-w-[280px] rounded border border-black p-3">
            <div
              className="flex justify-between gap-2 border-b-2 border-black pb-1 font-bold"
              style={{ fontSize: typeScale.tableHeader }}
            >
              <span>{totals.label}</span>
            </div>
            {model.columns.map((column) => {
              const value = totals.byKey[column.key] ?? '';
              if (!value) return null;
              return (
                <div
                  key={column.key}
                  className="flex justify-between gap-2 py-0.5"
                  style={{ fontSize: typeScale.totalsCell }}
                >
                  <span className="text-neutral-600">{column.label}</span>
                  <bdi dir="ltr" className="font-mono tabular-nums">
                    {value}
                  </bdi>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── 5. Issue record (signature block) ────────────────────────── */}
      {/* Three columns of REAL information only: who issued the document, when,
          and a blank approval line for a wet stamp or signature. No approval
          names are invented -- there is no reviewer/approver in the model. */}
      <section
        aria-label="بيانات الإصدار"
        className="mt-4 grid grid-cols-1 gap-6 border-t-2 border-light-on-surface pt-4 text-center sm:grid-cols-3"
      >
        <div className="flex flex-col gap-8">
          <div className="border-t border-light-outline-variant pt-1 font-semibold text-light-on-surface-variant" style={{ fontSize: typeScale.factLabel }}>
            أصدره
          </div>
          <div
            className="border-b border-dotted border-light-outline pb-1 font-semibold"
            style={{ fontSize: typeScale.factValue }}
          >
            {identity.user?.displayName ?? 'النظام'}
          </div>
        </div>
        <div className="flex flex-col gap-8">
          <div className="border-t border-light-outline-variant pt-1 font-semibold text-light-on-surface-variant" style={{ fontSize: typeScale.factLabel }}>
            تاريخ الإصدار
          </div>
          <div
            className="border-b border-dotted border-light-outline pb-1 font-mono"
            style={{ fontSize: typeScale.factValue }}
          >
            <bdi dir="ltr">{identity.generatedAtLabel}</bdi>
          </div>
        </div>
        <div className="flex flex-col gap-8">
          <div className="border-t border-light-outline-variant pt-1 font-semibold text-light-on-surface-variant" style={{ fontSize: typeScale.factLabel }}>
            الاعتماد (ختم حي)
          </div>
          <div
            className="border-b border-dotted border-light-outline pb-1 text-light-on-surface-variant"
            style={{ fontSize: typeScale.factValue }}
          >
            .................................
          </div>
        </div>
      </section>

      {/* ── 6. Proof: one discreet reference, not a debug dump ───────── */}
      <footer
        className="mt-3 flex flex-wrap items-center justify-between gap-4 border-t border-neutral-400 pt-2"
        style={{ marginTop: rhythm.beforeFooter }}
      >
        <div className="min-w-0 flex-1">
          <p
            className="m-0 font-semibold text-neutral-800"
            style={{ fontSize: typeScale.footerRef }}
          >
            <span aria-hidden="true">✓</span> {footer.status}
          </p>
          <p className="m-0 mt-0.5 text-neutral-600" style={{ fontSize: typeScale.footerRef }}>
            {footer.exportIdLabel}:{' '}
            <bdi dir="ltr" className="font-mono">
              {footer.exportId}
            </bdi>
            {'   •   '}
            {footer.hashLabel}:{' '}
            {/* The FULL digest: truncating it would make the audit claim
                impossible to check by hand. It is set small and quiet rather
                than given its own block. */}
            <bdi dir="ltr" className="font-mono break-all">
              {footer.hash}
            </bdi>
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
          <span
            className="text-center text-neutral-500"
            style={{ fontSize: typeScale.factLabel }}
          >
            {footerCopy.scanToVerify}
          </span>
        </div>
      </footer>
    </div>
  );
}
