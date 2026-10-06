import { QRCodeSVG } from 'qrcode.react';
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState } from 'react';
import { CompanyIdentityHeader } from '../layout/CompanyIdentityHeader';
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
        className="mt-4 border-t border-destructive/60 pt-3 text-[11px] leading-5 text-destructive print:break-inside-avoid"
        dir="rtl"
      >
        <p className="font-medium">لم يتم توثيق هذه الطباعة في سجل التدقيق — رمز التحقق معطّل.</p>
        <p>{auditFailure}</p>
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
      className="mt-4 flex flex-wrap items-start justify-between gap-4 border-t pt-3 text-[11px] leading-5 text-muted-foreground print:break-inside-avoid"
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
      <div className="flex shrink-0 flex-col items-center gap-1 rounded border border-black/30 bg-white p-2 text-black">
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

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] overflow-y-auto bg-black/60 print:static print:overflow-visible print:bg-transparent"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      dir="rtl"
    >
      <div className="mx-auto my-6 w-[210mm] max-w-[95vw] rounded-lg bg-background shadow-xl print:m-0 print:w-auto print:max-w-none print:rounded-none print:shadow-none">
        {/* `flex-wrap` + `min-w-0` on the title: the toolbar was a
            non-wrapping `justify-between` row, so at 320px the heading pushed
            the "طباعة" / "إغلاق" pair clean off the 304px sheet — the print
            sheet's only controls, gone. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 print:hidden">
          <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold">{title} — معاينة الطباعة</h2>
          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => window.print()}
              className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              طباعة
            </button>
            <button
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-muted"
            >
              إغلاق
            </button>
          </div>
        </div>

        <div id="print-root" className="p-6 print:p-0" dir="rtl">
          {/* Company letterhead from General Settings; mounted only while open. */}
          <CompanyIdentityHeader className="mb-5" />
          <header className="mb-6 text-center">
            <h1 className="text-lg font-bold">{title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{docNumber}</p>
          </header>

          {fields.length > 0 && (
            <dl className="mb-6 grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm">
              {fields.map((f) => (
                <div key={f.label} className="flex justify-between gap-2 border-b border-dotted py-1">
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className="font-medium">{f.value}</dd>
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
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse text-sm">
            <thead>
              {/* `text-start`, not `text-right`: this block is inside an
                  explicit `dir="rtl"` container while the rest of the file uses
                  logical `justify-start`/`text-end`. `text-right` is a
                  PHYSICAL alignment, so it only happened to be correct while
                  the sheet stays RTL — it breaks the moment the document is
                  rendered in a left-to-right context. */}
              <tr className="border-b text-start">
                <th className="px-2 py-2 font-semibold">م</th>
                <th className="px-2 py-2 font-semibold">الصنف</th>
                <th className="px-2 py-2 font-semibold">الكمية</th>
                <th className="px-2 py-2 font-semibold">الوحدة</th>
                <th className="px-2 py-2 font-semibold">سعر الوحدة</th>
                <th className="px-2 py-2 font-semibold">الإجمالي</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-b">
                  <td className="px-2 py-2 text-muted-foreground">{i + 1}</td>
                  <td className="px-2 py-2">
                    {l.name}
                    {l.code ? <bdi dir="ltr" className="text-muted-foreground"> ({l.code})</bdi> : null}
                  </td>
                  <td className="px-2 py-2">{l.quantity}</td>
                  <td className="px-2 py-2 text-muted-foreground">{l.unit ?? ''}</td>
                  <td className="px-2 py-2">{l.unitPrice ?? ''}</td>
                  <td className="px-2 py-2">{l.total}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>

          {totals.length > 0 && (
            <div className="mt-4 flex justify-start">
              <dl className="w-64 text-sm">
                {totals.map((t) => (
                  <div
                    key={t.label}
                    className={
                      t.strong
                        ? 'flex justify-between border-t-2 border-foreground/70 py-1.5 font-bold'
                        : 'flex justify-between py-1 text-muted-foreground'
                    }
                  >
                    <dt>{t.label}</dt>
                    <dd className={t.strong ? '' : 'text-foreground'}>{t.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {notes ? <p className="mt-6 whitespace-pre-wrap text-sm text-muted-foreground">ملاحظات: {notes}</p> : null}

          <footer className="mt-12 flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
            <span>{footerLabel}: ....................</span>
            <span>التاريخ: ....................</span>
          </footer>

          <VerificationFooter
            v={verification}
            documentData={documentData}
            user={user}
            requireReportExportPermission={requireReportExportPermission}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
