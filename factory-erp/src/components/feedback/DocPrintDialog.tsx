import { QRCodeSVG } from 'qrcode.react';
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState } from 'react';
import { useAuthStore } from '../../stores/authStore';
import {
  buildDocumentVerification,
  getCompanyIdentity,
  recordExportAudit,
  type DocumentCompany,
  type DocumentUser,
  type DocumentVerification,
} from '../../lib/documentVerification';
import { surfaceError } from '../../lib/surfaceError';
import { toUserMessage } from '../../lib/errorMessages';

/**
 * Printable business document.
 *
 * Rendered into a portal on document.body. While mounted, `body.print-doc-open`
 * hides the app chrome (see index.css `@media print` block); the browser print
 * dialog then prints only this document. "Print" triggers window.print(),
 * "Close" unmounts the portal.
 *
 * Every printed document carries a governance footer: who generated it, when,
 * a unique export id and an integrity hash recorded in the audit trail, so
 * management can verify any circulated copy against the trail.
 */
export interface DocPrintProps {
  open: boolean;
  onClose: () => void;
  /** Arabic document title, e.g. فاتورة ضريبية */
  title: string;
  /** Seq number label + value, e.g. رقم الفاتورة / CIN-2026-0001 */
  docNumber: string;
  /** Any extra header fields (label/value). */
  fields?: Array<{ label: string; value: string }>;
  lines: DocLine[];
  totals?: Array<{ label: string; value: string; strong?: boolean }>;
  notes?: string;
  footerLabel?: string;
  /**
   * Stable MACHINE code for audit cross-reference, e.g. `sales-order-print`.
   *
   * Optional, and it is NOT defaulted to `title`. `title` is a human Arabic
   * document name, and `api/_lib/exportAudit.ts` validates `reportCode`
   * against `/^[A-Za-z0-9_.:-]{1,100}$/` -- so a fabricated Arabic title is
   * refused with HTTP 400 and the print loses its audit row, its export id and
   * its QR code. Omitting the code records `null` instead, which the endpoint
   * accepts; callers that want a cross-reference key pass a real one.
   */
  reportCode?: string;
  /** Report prints are gated server-side on `reports:export` before the footer appears. */
  requireReportExportPermission?: boolean;
}

export interface DocLine {
  code?: string;
  name: string;
  quantity: string;
  unit?: string;
  unitPrice?: string;
  total: string;
}

function buildPrintVerificationPayload(
  input: Omit<DocPrintProps, 'open' | 'onClose'> & {
    company?: DocumentCompany;
    user?: DocumentUser;
  },
): string {
  return JSON.stringify({
    version: 1,
    document: {
      title: input.title,
      docNumber: input.docNumber,
      // The hashed payload states the SAME machine code the audit row will
      // carry, so the hash and the trail can never disagree. `null` when the
      // caller supplied none -- never the title, which is not a machine code.
      reportCode: input.reportCode ?? null,
    },
    identity: {
      company: input.company ?? null,
      user: input.user ?? null,
    },
    fields: input.fields ?? [],
    lines: input.lines,
    totals: input.totals ?? [],
    notes: input.notes ?? null,
    footerLabel: input.footerLabel ?? 'التوقيع / الختم',
  });
}

function buildVerificationQrValue(
  verification: Pick<DocumentVerification, 'exportId' | 'sha256'>,
): string {
  return JSON.stringify({
    type: 'factory-erp-document-verification',
    version: 1,
    exportId: verification.exportId,
    sha256: verification.sha256,
  });
}

/*
  Table cell vocabulary for the monochrome paper sheet. Black rules around the
  table and the header band, lighter rules between data cells, so the grid reads
  at a glance but the header still leads.
*/
const thClass = 'border border-black px-2 py-1.5 text-start font-warm-label text-warm-label-sm';
const tdClass = 'border border-neutral-400 px-2 py-1.5 align-top';

/**
 * Loads verification on mount (mounted fresh per open — the parent portal
 * unmounts when closed) and renders the governance footer only once the audit
 * entry is on the server. The async build also writes the audit-trail entry —
 * one log per open. When the audit write fails the footer, the export id and
 * the QR code are suppressed and the operator is told, because a printed
 * document may only claim audit verifiability when the audit row exists.
 */
function VerificationFooter({
  v,
  documentData,
  user,
  requireReportExportPermission,
}: {
  v: { current: DocumentVerification | null };
  documentData: Omit<DocPrintProps, 'open' | 'onClose'>;
  user: ReturnType<typeof useAuthStore.getState>['user'];
  requireReportExportPermission: boolean;
}) {
  const [loaded, setLoaded] = useState<DocumentVerification | null>(null);
  const [auditFailure, setAuditFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const generator = user
      ? { id: user.id, displayName: user.displayName, email: user.email, role: user.roleId }
      : undefined;
    getCompanyIdentity()
      .then((company) =>
        buildDocumentVerification({
          reportName: documentData.title,
          reportCode: documentData.reportCode,
          company,
          user: generator,
          payloadLines: [buildPrintVerificationPayload({ ...documentData, company, user: generator })],
        }),
      )
      .then(async (ver) => {
        /*
          `reportCode: documentData.reportCode` and NOT
          `documentData.reportCode ?? documentData.title`.
          The endpoint validates the code as a machine identifier
          (`/^[A-Za-z0-9_.:-]{1,100}$/`), so the Arabic title used as a
          fallback was refused with 400 -- which suppressed the export id, the
          SHA-256 and the QR code on EVERY print whose caller passed no code
          (sales orders, deliveries, tax invoices) and left the operator with
          the red "print not audited" banner instead. A document with no
          machine code is a legitimate state: the audit row records `null` and
          `resourceId` falls back to the report name server-side.
        */
        await recordExportAudit(ver, {
          reportName: documentData.title,
          reportCode: documentData.reportCode,
          exportFormat: 'print',
          rowCount: documentData.lines.length,
          requireReportExportPermission,
        });
        if (cancelled) return;
        v.current = ver;
        setLoaded(ver);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const reason = toUserMessage(err);
        console.error('[DocPrintDialog] the print audit could not be recorded', err);
        surfaceError({
          title: 'تعذّر توثيق الطباعة',
          description: `${reason} — تمت الطباعة بدون رمز تحقق.`,
        });
        setAuditFailure(reason);
      });
    return () => {
      cancelled = true;
    };
    // Runs once per open (parent re-keys this component each time).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (auditFailure) {
    return (
      // `text-[11px] leading-5`, not `text-[10px] leading-4`: 10px Arabic is
      // below any legible minimum, and `leading-4` (16px on 10px type) is too
      // tight for a script with stacked diacritics — the marks collide with the
      // line above. This is the message that tells the operator the document
      // they are holding is NOT auditable, so it must be readable.
      <div
        role="alert"
        className="mt-4 border-t-2 border-black pt-3 text-[11px] leading-5 text-black print:break-inside-avoid"
        dir="rtl"
      >
        <p className="font-bold">لم يتم توثيق هذه الطباعة في سجل التدقيق — رمز التحقق معطّل.</p>
        <p className="text-neutral-700">{auditFailure}</p>
      </div>
    );
  }

  if (!loaded) return null;
  return (
    /*
      `flex-wrap` + `min-w-[180px]` on the text column. The column was
      `min-w-0 flex-1` next to a `shrink-0` 128px QR card, with no wrap: on a
      narrow preview the flexible column collapsed to near-zero and the
      export id / SHA-256 / the "not verified" sentence became an unreadable
      sliver. `min-w-[180px]` sets the floor at which the row wraps the QR
      underneath instead of crushing the text.
    */
    <div
      className="mt-4 flex flex-wrap items-start justify-between gap-4 border-t border-neutral-400 pt-3 text-[11px] leading-5 text-neutral-600 print:break-inside-avoid"
      dir="rtl"
    >
      <div className="min-w-[180px] flex-1">
        <div className="flex flex-wrap justify-between gap-x-4">
          <span>
            أُنشئ بواسطة:{' '}
            <span className="font-medium">
              {loaded.user ? `${loaded.user.displayName} (${loaded.user.email})` : 'النظام'}
            </span>
          </span>
          <span>
            {/* `<bdi dir="ltr">`: the export id is Latin+digits inside an RTL
                paragraph, and the neutral colon/space around it let the UBA
                reorder the run — so the id could render detached from its
                "رقم التصدير" label, and no longer visibly matched the audit
                row it is meant to be compared against. The `<bdi>` is an
                Unicode isolate, which fixes the ordering without changing any
                copy. Same treatment for the SHA-256 below. */}
            رقم التصدير: <bdi dir="ltr" className="font-mono">{loaded.exportId}</bdi>
          </span>
        </div>
        <div className="mt-1 flex flex-wrap justify-between gap-x-4">
          <span>تاريخ الإنشاء: <bdi dir="ltr">{loaded.generatedAt}</bdi> (UTC)</span>
          <span className="font-mono break-all"><bdi dir="ltr">SHA-256: {loaded.sha256}</bdi></span>
        </div>
        <p className="mt-1">
          هذا المستند مُدقَّق في سجل التدقيق — لا يُعتبر صحيحاً ما لم يطابق رقم التصدير و hash سجل التدقيق.
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1 rounded border border-black bg-white p-2 text-black">
        <QRCodeSVG
          value={buildVerificationQrValue(loaded)}
          size={112}
          level="Q"
          marginSize={4}
          boostLevel={false}
          bgColor="#ffffff"
          fgColor="#000000"
          title="رمز التحقق من المستند"
        />
        <span className="text-center text-[9px] font-medium">امسح الرمز للتحقق</span>
      </div>
    </div>
  );
}

export function DocPrintDialog({
  open,
  onClose,
  title,
  docNumber,
  fields = [],
  lines,
  totals = [],
  notes,
  footerLabel = 'التوقيع / الختم',
  reportCode,
  requireReportExportPermission = false,
}: DocPrintProps) {
  const uid = useId();
  const titleId = `doc-print-title-${uid}`;
  const user = useAuthStore((s) => s.user);
  const documentData: Omit<DocPrintProps, 'open' | 'onClose'> = {
    title,
    docNumber,
    fields,
    lines,
    totals,
    notes,
    footerLabel,
    reportCode,
  };
  const [verification] = useState({ current: null as DocumentVerification | null });
  // `onClose` is a new arrow function on nearly every parent render, so it is
  // mirrored into a ref and the effect below depends on `[open]` only — the
  // same pattern FormDialog.tsx uses. With `onClose` in the dependency list
  // this effect tore down and re-ran on EVERY render: it removed and re-added
  // the `print-doc-open` body class (a flash of un-hidden app chrome between
  // the two class operations) and re-bound the keydown listener, so a keydown
  // landing in that window was dropped entirely.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('print-doc-open');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('print-doc-open');
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /*
    Letterhead identity. The governance footer resolves the company for its
    own block; the letterhead needs it at the TOP of the page, so it is read
    here as well -- same source (`settings/general`), same shape, and it stays
    `undefined` when the install never configured a company (the letterhead
    then prints nothing rather than inventing one).
  */
  const [company, setCompany] = useState<DocumentCompany | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getCompanyIdentity()
      .then((identity) => {
        if (!cancelled) setCompany(identity);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const companyName = company?.name?.trim() ?? '';
  const companyContact = [company?.phone?.trim(), company?.email?.trim()]
    .filter((value): value is string => !!value)
    .join(' · ');
  const grandTotal = totals.find((t) => t.strong) ?? totals[totals.length - 1];

  return createPortal(
    <div
      className="fixed inset-0 z-[100] overflow-y-auto bg-black/60 print:static print:overflow-visible print:bg-transparent"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      dir="rtl"
    >
      <div className="mx-auto my-6 w-[210mm] max-w-[95vw] rounded-warm-lg bg-light-surface-container-lowest dark:bg-dark-surface-container shadow-xl print:m-0 print:w-auto print:max-w-none print:rounded-none print:shadow-none">
        {/* `flex-wrap` + `min-w-0` on the title: the toolbar was a
            non-wrapping `justify-between` row, so at 320px the heading pushed
            the "طباعة" / "إغلاق" pair clean off the 304px sheet — the print
            sheet's only controls, gone. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 print:hidden">
          <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold">{title} — معاينة الطباعة</h2>
          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => window.print()}
              className="inline-flex h-8 items-center rounded-warm bg-light-primary dark:bg-dark-primary px-3 text-sm font-medium text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-container dark:hover:bg-dark-primary-container"
            >
              طباعة
            </button>
            <button
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-warm border px-3 text-sm hover:bg-muted"
            >
              إغلاق
            </button>
          </div>
        </div>

        <div id="print-root" className="bg-white p-6 text-black print:p-0" dir="rtl">
          {/*
            The printable surface: a monochrome paper sheet. Everything inside
            is fixed white paper / black ink (no `dark:` variants) so the
            document prints identically in either theme; only the overlay and
            the toolbar above follow the app theme.
          */}
          <article className="doc-print-sheet flex flex-col gap-5" data-orientation="portrait">
            {/* ── 1. Letterhead ─────────────────────────────────────── */}
            <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-black pb-4">
              <div className="flex min-w-0 items-center gap-3">
                {companyName ? (
                  <>
                    <div
                      aria-hidden="true"
                      className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-warm border-2 border-black bg-white font-warm-headline text-warm-headline-md"
                    >
                      {companyName.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <h1 className="font-warm-headline text-warm-title-lg leading-snug">{companyName}</h1>
                      {company?.address?.trim() ? (
                        <p className="font-warm-body text-warm-body-sm text-neutral-700">
                          {company.address.trim()}
                        </p>
                      ) : null}
                      {company?.taxId?.trim() ? (
                        <p className="font-warm-body text-warm-body-sm text-neutral-700">
                          الرقم الضريبي / السجل التجاري:{' '}
                          <bdi dir="ltr" className="font-warm-mono">
                            {company.taxId.trim()}
                          </bdi>
                        </p>
                      ) : null}
                      {companyContact ? (
                        <p className="font-warm-mono text-warm-mono-sm text-neutral-700">
                          <bdi dir="ltr">{companyContact}</bdi>
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </div>
              <div className="ms-auto min-w-0 text-start">
                <div className="font-warm-headline text-warm-headline-sm">{title}</div>
                <div className="mt-1 font-warm-mono text-warm-mono-md">
                  <bdi>{docNumber}</bdi>
                </div>
                {reportCode ? (
                  <div
                    className="mt-1 font-warm-mono text-[10px] tracking-wide text-neutral-500"
                    dir="ltr"
                  >
                    {reportCode}
                  </div>
                ) : null}
              </div>
            </header>

            {/* ── 2. Metadata grid ─────────────────────────────────── */}
            {fields.length > 0 && (
              <dl className="grid grid-cols-1 gap-2 rounded-warm border border-neutral-400 bg-neutral-50 p-3 sm:grid-cols-2">
                {fields.map((f) => (
                  <div
                    key={f.label}
                    className="flex min-w-0 flex-col gap-0.5 rounded-warm-sm border border-neutral-300 bg-white px-2.5 py-1.5"
                  >
                    <dt className="font-warm-label text-warm-label-sm text-neutral-600">{f.label}</dt>
                    <dd className="m-0 break-words font-warm-body text-warm-body-sm font-semibold">
                      <bdi>{f.value}</bdi>
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {/*
              `overflow-x-auto` + `min-w-[420px]`: a bare `w-full` six-column
              table inside a 304px sheet at 320px did not scroll — with no
              minimum the browser COMPRESSED the columns instead, so every cell
              was a few characters wide and the line items became unreadable
              (and a long product name set the width of the whole sheet). The
              scroller makes the table own its horizontal overflow while the
              printed output is unaffected (`print:` variants are untouched and
              the wrapper is transparent in print).
            */}
            {/* ── 3. Line items ────────────────────────────────────── */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] border-collapse border border-black font-warm-body text-warm-body-sm">
                <thead className="bg-neutral-100">
                  {/* `text-start`, not `text-right`: this block is inside an
                      explicit `dir="rtl"` container while the rest of the file
                      uses logical `justify-start`/`text-end`. `text-right` is a
                      PHYSICAL alignment, so it only happened to be correct
                      while the sheet stays RTL — it breaks the moment the
                      document is rendered in a left-to-right context. */}
                  <tr>
                    <th scope="col" className={thClass}>م</th>
                    <th scope="col" className={thClass}>الصنف</th>
                    <th scope="col" className={thClass}>الكمية</th>
                    <th scope="col" className={thClass}>الوحدة</th>
                    <th scope="col" className={thClass}>سعر الوحدة</th>
                    <th scope="col" className={thClass}>الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}>
                      <td className={`${tdClass} font-warm-mono text-warm-mono-sm text-neutral-600`}>
                        <bdi dir="ltr">{i + 1}</bdi>
                      </td>
                      <td className={tdClass}>
                        {l.name}
                        {l.code ? (
                          <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm text-neutral-600">
                            {' '}({l.code})
                          </bdi>
                        ) : null}
                      </td>
                      <td className={`${tdClass} font-warm-mono tabular-nums`}>
                        <bdi dir="ltr">{l.quantity}</bdi>
                      </td>
                      <td className={`${tdClass} text-neutral-600`}>{l.unit ?? ''}</td>
                      <td className={`${tdClass} font-warm-mono tabular-nums`}>
                        <bdi dir="ltr">{l.unitPrice ?? ''}</bdi>
                      </td>
                      <td className={`${tdClass} font-warm-mono tabular-nums`}>
                        <bdi dir="ltr">{l.total}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
                {grandTotal ? (
                  <tfoot>
                    <tr className="bg-neutral-50">
                      <td
                        colSpan={5}
                        className="border border-black px-2 py-1.5 text-end font-warm-label text-warm-label-sm"
                      >
                        {grandTotal.label}
                      </td>
                      <td className="border border-black px-2 py-1.5 font-warm-mono text-warm-mono-sm font-bold tabular-nums">
                        <bdi dir="ltr">{grandTotal.value}</bdi>
                      </td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
            {lines.length === 0 ? (
              <p className="text-center font-warm-body text-warm-body-sm text-neutral-600">
                لا توجد بنود لعرضها.
              </p>
            ) : null}

            {/* ── 4. Summary: notes + totals ───────────────────────── */}
            {(notes || totals.length > 0) && (
              <section
                className={`flex flex-wrap items-start gap-4 ${notes ? 'justify-between' : 'justify-end'}`}
              >
                {notes ? (
                  <div className="min-w-[240px] flex-1 rounded-warm border border-dashed border-neutral-400 p-3 font-warm-body text-warm-body-sm text-neutral-700">
                    <strong className="text-black">ملاحظات وشروط:</strong>
                    <p className="mt-0.5 whitespace-pre-wrap">{notes}</p>
                  </div>
                ) : null}
                {totals.length > 0 ? (
                  <div className="flex w-full flex-col gap-1.5 rounded-warm border border-black p-3 sm:w-[280px]">
                    {totals.map((t) => (
                      <div
                        key={t.label}
                        className={
                          t.strong
                            ? 'flex justify-between gap-2 border-t-2 border-black pt-1.5 font-warm-headline text-warm-title-sm'
                            : 'flex justify-between gap-2 font-warm-body text-warm-body-sm text-neutral-600'
                        }
                      >
                        <span>{t.label}</span>
                        <bdi dir="ltr" className="font-warm-mono tabular-nums">
                          {t.value}
                        </bdi>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            )}

            {/* ── 5. Signatures ───────────────────────────────────── */}
            <div className="grid grid-cols-1 gap-6 border-t border-black pt-4 text-center sm:grid-cols-3">
              {[footerLabel, 'التاريخ', 'الاعتماد'].map((role, index) => (
                <div key={`${role}-${index}`} className="print:break-inside-avoid">
                  <div className="font-warm-label text-warm-label-sm text-neutral-600">{role}</div>
                  <div className="mx-auto mt-10 max-w-[220px] border-t border-black pt-1.5 font-warm-body text-warm-body-sm text-neutral-500">
                    ....................
                  </div>
                </div>
              ))}
            </div>

            {/* ── 6. Governance + page footer ─────────────────────── */}
            <VerificationFooter
              v={verification}
              documentData={documentData}
              user={user}
              requireReportExportPermission={requireReportExportPermission}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-300 pt-2 text-[10px] text-neutral-500">
              <span className="font-warm-mono" dir="ltr">A4 • 210 × 297 mm</span>
              <span className="font-warm-mono">
                <bdi>{docNumber}</bdi>
              </span>
            </div>
          </article>
        </div>
      </div>
    </div>,
    document.body,
  );
}
