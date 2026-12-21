import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QRCodeSVG } from 'qrcode.react';
import { ArrowRight, Printer, X } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useCompanyIdentity } from '../../../hooks/useGeneralSettings';
import { useSupplier } from '../../../hooks/useSuppliers';
import { useWarehouse } from '../../../hooks/useWarehouses';
import { useUser } from '../../../hooks/useUsers';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { arDate, fmtCurrency, fmtNum } from '../../../lib/arLocale';
import {
  buildDocumentVerification,
  getCompanyIdentity,
  recordExportAudit,
  VERIFICATION_NOTE,
  type DocumentCompany,
  type DocumentUser,
  type DocumentVerification,
} from '../../../lib/documentVerification';
import { surfaceError } from '../../../lib/surfaceError';
import { toUserMessage } from '../../../lib/errorMessages';
import { supplierPaymentTermsLabel } from '../../../types/firebase/suppliers';
import type { PurchaseOrderStatus } from '../../../types/firebase/common';
import type { OperationDocInput } from '../../operations/components/OperationDocuments';

/**
 * Printable purchase order (A4).
 *
 * Same print mechanism as `DocPrintDialog`: the sheet is portalled onto
 * `document.body` and while it is open `body.print-doc-open` hides the app
 * chrome (see index.css `@media print`). The sheet also carries
 * `doc-print-sheet` + `data-orientation="portrait"`, which selects the existing
 * named `@page docPrintPortrait` rule (A4 portrait, 12/10/14/10 mm margins), so
 * page margins are owned by the shared print stylesheet rather than re-declared
 * here. The toolbar is `print:hidden`.
 *
 * Everything rendered is real record data: the PO and its line items, the
 * supplier and warehouse documents, the accountable users (prepared/approved)
 * and the company identity from General Settings. The verification footer is
 * written to the audit trail before it is shown (export id + SHA-256 + QR).
 *
 * Props mirror the operations print dialog so the coordinator can swap it in:
 *   <PurchaseOrderPrintDocument open={!!printDoc} onClose={...} doc={printDoc} />
 * It renders only `purchase-order` documents and returns null for other kinds.
 */

const DOC_TITLE = 'أمر شراء';
const REPORT_CODE = 'purchase-order';

const PO_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: 'مسودة',
  approved: 'معتمد',
  sent: 'مُرسل',
  partially_received: 'استلام جزئي',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

export interface PurchaseOrderPrintDocumentProps {
  open: boolean;
  onClose: () => void;
  /** The same document union the operations print dialog receives. */
  doc: OperationDocInput | null;
}

interface VerificationPayloadInput {
  title: string;
  docNumber: string;
  reportCode: string;
  fields: Array<{ label: string; value: string }>;
  lines: string[];
  totals: Array<{ label: string; value: string }>;
  notes?: string;
  company?: DocumentCompany;
  user?: DocumentUser;
}

function buildVerificationPayload(input: VerificationPayloadInput): string {
  return JSON.stringify({
    version: 1,
    document: {
      title: input.title,
      docNumber: input.docNumber,
      reportCode: input.reportCode,
    },
    identity: {
      company: input.company ?? null,
      user: input.user ?? null,
    },
    fields: input.fields,
    lines: input.lines,
    totals: input.totals,
    notes: input.notes ?? null,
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
 * Governance footer. Records the print in the audit trail first and only then
 * renders the export id / hash / QR, so a printed copy never claims audit
 * verifiability it does not have.
 */
function VerificationFooter({ documentData }: { documentData: VerificationPayloadInput }) {
  const user = useAuthStore((s) => s.user);
  const [loaded, setLoaded] = useState<DocumentVerification | null>(null);
  const [auditFailure, setAuditFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const generator: DocumentUser | undefined = user
      ? { id: user.id, displayName: user.displayName, email: user.email, role: user.roleId }
      : undefined;

    getCompanyIdentity()
      .then((company) =>
        buildDocumentVerification({
          reportName: documentData.title,
          reportCode: documentData.reportCode,
          company,
          user: generator,
          payloadLines: [buildVerificationPayload({ ...documentData, company, user: generator })],
        }),
      )
      .then(async (verification) => {
        await recordExportAudit(verification, {
          reportName: documentData.title,
          reportCode: documentData.reportCode,
          exportFormat: 'print',
          rowCount: documentData.lines.length,
        });
        if (cancelled) return;
        setLoaded(verification);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const reason = toUserMessage(err);
        console.error('[PurchaseOrderPrintDocument] the print audit could not be recorded', err);
        surfaceError({
          title: 'تعذّر توثيق الطباعة',
          description: `${reason} — تمت الطباعة بدون رمز تحقق.`,
        });
        setAuditFailure(reason);
      });

    return () => {
      cancelled = true;
    };
    // Runs once per open: the dialog unmounts when closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (auditFailure) {
    return (
      <div
        role="alert"
        dir="rtl"
        className="mt-gutter-lg border-t-2 border-black pt-gutter-md text-[11px] leading-5 text-black print:break-inside-avoid"
      >
        <p className="font-bold">لم يتم توثيق هذه الطباعة في سجل التدقيق — رمز التحقق معطّل.</p>
        <p className="text-neutral-700">{auditFailure}</p>
      </div>
    );
  }

  if (!loaded) return null;

  return (
    <div
      dir="rtl"
      className="mt-gutter-lg flex flex-wrap items-start justify-between gap-gutter-lg border-t border-neutral-400 pt-gutter-md text-[11px] leading-5 text-neutral-600 print:break-inside-avoid"
    >
      <div className="min-w-[180px] flex-1">
        <div className="flex flex-wrap justify-between gap-x-gutter-lg">
          <span>
            أُنشئ بواسطة:{' '}
            <span className="font-medium">
              {loaded.user ? `${loaded.user.displayName} (${loaded.user.email})` : 'النظام'}
            </span>
          </span>
          <span>
            رقم التصدير: <bdi dir="ltr" className="font-warm-mono">{loaded.exportId}</bdi>
          </span>
        </div>
        <div className="mt-gutter-xs flex flex-wrap justify-between gap-x-gutter-lg">
          <span>
            تاريخ الإنشاء: <bdi dir="ltr">{loaded.generatedAt}</bdi> (UTC)
          </span>
          <span className="font-warm-mono break-all">
            <bdi dir="ltr">SHA-256: {loaded.sha256}</bdi>
          </span>
        </div>
        <p className="mt-gutter-xs">{VERIFICATION_NOTE}</p>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-gutter-xs rounded-warm border border-black bg-white p-gutter-sm text-black">
        <QRCodeSVG
          value={buildVerificationQrValue(loaded)}
          size={96}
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

const thClass = 'border border-black px-gutter-sm py-gutter-sm text-start font-warm-label text-warm-label-sm';
const tdClass = 'border border-neutral-400 px-gutter-sm py-gutter-sm align-top';

export function PurchaseOrderPrintDocument({ open, onClose, doc }: PurchaseOrderPrintDocumentProps) {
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

  // Mount the content only while the dialog is open: the reference lookups
  // below are React hooks and would run on every PO-list render otherwise.
  if (!open || doc?.kind !== 'purchase-order') return null;
  return <PurchaseOrderPrintContent doc={doc} onClose={onClose} />;
}

function PurchaseOrderPrintContent({
  doc,
  onClose,
}: {
  doc: Extract<OperationDocInput, { kind: 'purchase-order' }>;
  onClose: () => void;
}) {
  const uid = useId();
  const titleId = `po-print-title-${uid}`;
  const po = doc.po;

  // Real references for the document header/blocks. This component only mounts
  // while the dialog is open, so nothing is fetched when it is closed.
  const { data: supplier } = useSupplier(po.supplierId ?? null);
  const { data: warehouse } = useWarehouse(po.warehouseId ?? null);
  const { data: preparedByUser } = useUser(po.orderedBy ?? null);
  const { data: approvedByUser } = useUser(po.approvedBy ?? null);
  const company = useCompanyIdentity();
  const fmt = useFormatCurrency();

  const items = po.items ?? [];
  const paymentTerms = supplierPaymentTermsLabel(
    supplier?.paymentTerms ?? supplier?.paymentTermsText,
  );
  const supplierTaxId = supplier?.taxId ?? supplier?.taxInfo?.taxRegistrationNumber;
  const companyName = company?.companyName?.trim() ?? '';
  const contactLine = [company?.contactPhone?.trim(), company?.contactEmail?.trim()]
    .filter((value): value is string => !!value)
    .join(' · ');
  const taxRatePct = po.subtotal > 0 ? (po.tax / po.subtotal) * 100 : 0;

  const headerFields: Array<{ label: string; value: string }> = [
    { label: 'المورد', value: supplier?.name ?? po.supplierId },
    ...(supplier?.code ? [{ label: 'كود المورد', value: supplier.code }] : []),
    ...(warehouse ? [{ label: 'مستودع الاستلام', value: `${warehouse.name} (${warehouse.code})` }] : []),
    ...(po.expectedDelivery ? [{ label: 'التسليم المتوقع', value: arDate(po.expectedDelivery) }] : []),
    { label: 'الحالة', value: PO_STATUS_LABELS[po.status] ?? po.status },
  ];

  const lineTexts = items.map((it, index) =>
    [
      `${index + 1}`,
      it.productCode,
      it.productName,
      `${it.quantity} ${it.unit}`,
      it.unitPrice,
      it.totalPrice,
    ].join(' | '),
  );

  const totals: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: 'المجموع الفرعي', value: fmt(po.subtotal) },
    { label: 'الضريبة', value: fmt(po.tax) },
    { label: 'الإجمالي', value: fmt(po.total), strong: true },
  ];

  const documentData: VerificationPayloadInput = {
    title: DOC_TITLE,
    docNumber: `رقم أمر الشراء: ${po.poNumber}`,
    reportCode: REPORT_CODE,
    fields: headerFields,
    lines: lineTexts,
    totals: totals.map(({ label, value }) => ({ label, value })),
    notes: po.notes,
  };

  return createPortal(
    <div
      className="stitch-warm fixed inset-0 z-[100] overflow-y-auto bg-black/60 print:static print:overflow-visible print:bg-transparent"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      dir="rtl"
    >
      <div className="flex min-h-full flex-col items-center pb-section print:block print:min-h-0 print:p-0">
        {/* Print preview toolbar (hidden when printing) */}
        <header className="sticky top-0 z-20 flex w-full flex-wrap items-center justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-lowest px-gutter-xl py-gutter-md print:hidden dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest">
          <div className="flex min-w-0 items-center gap-gutter-md">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[40px] items-center gap-gutter-xs rounded-warm font-warm-label text-warm-label-md text-light-on-surface-variant hover:text-light-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-primary"
            >
              <ArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>العودة للمستند</span>
            </button>
            <span className="text-light-outline-variant dark:text-dark-outline-variant" aria-hidden="true">
              |
            </span>
            <span
              className="truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              dir="ltr"
            >
              A4 (210 × 297 mm) • {po.poNumber}
            </span>
          </div>
          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[40px] items-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:focus-visible:outline-dark-primary"
            >
              <Printer className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>طباعة المستند</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[40px] items-center gap-gutter-xs rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface hover:bg-light-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              <X className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>إغلاق</span>
            </button>
          </div>
        </header>

        <div id="print-root" className="w-full print:static print:w-auto">
          {/* Printable A4 sheet */}
          <main
            id={titleId}
            className="doc-print-sheet mx-auto mt-gutter-xl w-[210mm] max-w-[95vw] bg-white p-section text-black shadow-xl print:mt-0 print:w-auto print:max-w-none print:shadow-none"
            data-orientation="portrait"
          >
            {/* Company letterhead */}
            <header className="flex flex-col gap-gutter-lg border-b-2 border-black pb-gutter-lg sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-center gap-gutter-md">
                {companyName ? (
                  <>
                    <div
                      className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-warm border-2 border-black bg-white font-warm-headline text-warm-headline-md"
                      aria-hidden="true"
                    >
                      {companyName.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <h1 className="font-warm-headline text-warm-title-lg">{companyName}</h1>
                      {company?.companyNameEn?.trim() ? (
                        <p className="font-warm-body text-warm-body-sm text-neutral-700">
                          {company.companyNameEn.trim()}
                        </p>
                      ) : null}
                      {company?.address?.trim() ? (
                        <p className="font-warm-body text-warm-body-sm text-neutral-700">
                          {company.address.trim()}
                        </p>
                      ) : null}
                      {company?.taxId?.trim() ? (
                        <p className="font-warm-body text-warm-body-sm text-neutral-700">
                          الرقم الضريبي / السجل التجاري:{' '}
                          <bdi dir="ltr" className="font-warm-mono">{company.taxId.trim()}</bdi>
                        </p>
                      ) : null}
                      {contactLine ? (
                        <p className="font-warm-mono text-warm-mono-sm text-neutral-700">
                          <bdi dir="ltr">{contactLine}</bdi>
                        </p>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <p className="font-warm-body text-warm-body-sm text-neutral-600">
                    لم تُضبط بيانات الشركة في الإعدادات.
                  </p>
                )}
              </div>
              <div className="shrink-0 text-start sm:text-end">
                <div className="font-warm-headline text-warm-headline-sm">أمر شراء رسمي</div>
                <div className="font-warm-mono text-warm-mono-sm uppercase tracking-wide text-neutral-600" dir="ltr">
                  PURCHASE ORDER
                </div>
                <div className="mt-gutter-xs font-warm-mono text-warm-mono-lg" dir="ltr">
                  <bdi>{po.poNumber}</bdi>
                </div>
                <span className="mt-gutter-xs inline-block rounded border border-black px-2.5 py-0.5 font-warm-label text-warm-label-sm">
                  {PO_STATUS_LABELS[po.status] ?? po.status}
                </span>
              </div>
            </header>

            {/* Supplier & delivery metadata */}
            <section className="mt-gutter-xl grid grid-cols-1 gap-gutter-lg rounded-warm border border-neutral-400 bg-neutral-50 p-gutter-lg sm:grid-cols-2">
              <div className="flex flex-col gap-gutter-xs">
                <div className="font-warm-label text-warm-label-sm text-neutral-600">
                  بيانات المورد
                </div>
                <div className="font-warm-title text-warm-title-md">{supplier?.name ?? po.supplierId}</div>
                {supplier?.code ? (
                  <div className="font-warm-body text-warm-body-sm">
                    كود المورد: <bdi dir="ltr" className="font-warm-mono">{supplier.code}</bdi>
                  </div>
                ) : null}
                {paymentTerms ? (
                  <div className="font-warm-body text-warm-body-sm">شروط الدفع: {paymentTerms}</div>
                ) : null}
                {supplierTaxId ? (
                  <div className="font-warm-body text-warm-body-sm">
                    الرقم الضريبي: <bdi dir="ltr" className="font-warm-mono">{supplierTaxId}</bdi>
                  </div>
                ) : null}
                {supplier?.contactPerson ? (
                  <div className="font-warm-body text-warm-body-sm">مسؤول التواصل: {supplier.contactPerson}</div>
                ) : null}
              </div>
              <div className="flex flex-col gap-gutter-xs border-neutral-300 pt-gutter-md sm:border-s sm:ps-gutter-lg sm:pt-0">
                <div className="font-warm-label text-warm-label-sm text-neutral-600">
                  بيانات التوريد
                </div>
                <div className="font-warm-body text-warm-body-sm">
                  تاريخ الإصدار: <bdi dir="ltr" className="tabular-nums">{arDate(po.createdAt)}</bdi>
                </div>
                {po.expectedDelivery ? (
                  <div className="font-warm-body text-warm-body-sm">
                    تاريخ التوريد المطلوب:{' '}
                    <bdi dir="ltr" className="tabular-nums">{arDate(po.expectedDelivery)}</bdi>
                  </div>
                ) : null}
                {warehouse ? (
                  <div className="font-warm-body text-warm-body-sm">
                    جهة التسليم: {warehouse.name}{' '}
                    <bdi dir="ltr" className="font-warm-mono">({warehouse.code})</bdi>
                  </div>
                ) : null}
                <div className="font-warm-body text-warm-body-sm">
                  الحالة:{' '}
                  <span className="inline-flex items-center rounded-full border border-black px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm">
                    {PO_STATUS_LABELS[po.status] ?? po.status}
                  </span>
                </div>
              </div>
            </section>

            {/* Line items */}
            <div className="mt-gutter-xl w-full overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse border border-black font-warm-body text-warm-body-sm">
                <thead className="bg-neutral-100">
                  <tr>
                    <th scope="col" className={thClass}>#</th>
                    <th scope="col" className={thClass}>كود الصنف</th>
                    <th scope="col" className={thClass}>الوصف والمواصفات</th>
                    <th scope="col" className={thClass}>الكمية</th>
                    <th scope="col" className={thClass}>سعر الوحدة</th>
                    <th scope="col" className={thClass}>الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, index) => (
                    <tr key={`${it.productId}-${index}`}>
                      <td className={`${tdClass} font-warm-mono text-warm-mono-sm text-neutral-600`}>
                        <bdi dir="ltr">{index + 1}</bdi>
                      </td>
                      <td className={`${tdClass} font-warm-mono text-warm-mono-sm`}>
                        <bdi dir="ltr">{it.productCode}</bdi>
                      </td>
                      <td className={`${tdClass} font-warm-body text-warm-body-sm`}>
                        {it.productName}
                        {it.notes ? (
                          <div className="mt-gutter-xs text-neutral-600">
                            {it.notes}
                          </div>
                        ) : null}
                      </td>
                      <td className={`${tdClass} font-warm-mono text-warm-mono-sm tabular-nums`}>
                        <bdi dir="ltr">
                          {fmtNum(it.quantity, { maximumFractionDigits: 3 })} {it.unit}
                        </bdi>
                      </td>
                      <td className={`${tdClass} font-warm-mono text-warm-mono-sm tabular-nums`}>
                        <bdi dir="ltr">{fmtCurrency(it.unitPrice)}</bdi>
                      </td>
                      <td className={`${tdClass} font-warm-mono text-warm-mono-sm tabular-nums`}>
                        <bdi dir="ltr">{fmtCurrency(it.totalPrice)}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
                {items.length > 0 ? (
                  <tfoot>
                    <tr className="bg-neutral-50">
                      <td
                        colSpan={5}
                        className="border border-black px-gutter-sm py-gutter-sm text-end font-warm-label text-warm-label-sm"
                      >
                        المجموع الفرعي
                      </td>
                      <td className="border border-black px-gutter-sm py-gutter-sm font-warm-mono text-warm-mono-sm font-bold tabular-nums">
                        <bdi dir="ltr">{fmtCurrency(po.subtotal)}</bdi>
                      </td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
            {items.length === 0 ? (
              <p className="mt-gutter-md text-center font-warm-body text-warm-body-sm text-neutral-600">
                لا توجد بنود في أمر الشراء.
              </p>
            ) : null}

            {/* Summary: notes + totals */}
            <section
              className={`mt-gutter-xl flex flex-wrap items-start gap-gutter-lg ${
                po.notes ? 'justify-between' : 'justify-end'
              }`}
            >
              {po.notes ? (
                <div className="min-w-[240px] max-w-[380px] flex-1 rounded-warm border border-dashed border-neutral-400 p-gutter-md font-warm-body text-warm-body-sm text-neutral-700">
                  <strong className="text-black">ملاحظات وشروط:</strong>{' '}
                  <span className="whitespace-pre-wrap">{po.notes}</span>
                </div>
              ) : null}
              <div className="flex w-full max-w-[280px] flex-col gap-gutter-xs rounded-warm border border-black p-gutter-md">
                {totals.map((row) => (
                  <div
                    key={row.label}
                    className={
                      row.strong
                        ? 'flex justify-between gap-2 border-t-2 border-black pt-gutter-xs font-warm-headline text-warm-title-sm'
                        : 'flex justify-between gap-2 font-warm-body text-warm-body-sm text-neutral-600'
                    }
                  >
                    <span>{row.label}</span>
                    <bdi dir="ltr" className="font-warm-mono tabular-nums">{row.value}</bdi>
                  </div>
                ))}
                {taxRatePct > 0 ? (
                  <div className="flex justify-between font-warm-body text-warm-body-sm text-neutral-600">
                    <span>نسبة الضريبة</span>
                    <bdi dir="ltr" className="font-warm-mono tabular-nums">
                      {fmtNum(taxRatePct, { maximumFractionDigits: 2 })}%
                    </bdi>
                  </div>
                ) : null}
              </div>
            </section>

            {/* Approval / signatures */}
            <footer className="mt-gutter-xl grid grid-cols-1 gap-gutter-lg border-t border-black pt-section text-center sm:grid-cols-3">
              <div className="print:break-inside-avoid">
                <div className="mb-section font-warm-label text-warm-label-sm text-neutral-600">إعداد المشتريات</div>
                <div className="border-t border-black pt-gutter-xs font-warm-body text-warm-body-sm">
                  {preparedByUser?.displayName ?? '....................'}
                </div>
              </div>
              <div className="print:break-inside-avoid">
                <div className="mb-section font-warm-label text-warm-label-sm text-neutral-600">الاعتماد النهائي</div>
                <div className="border-t border-black pt-gutter-xs font-warm-body text-warm-body-sm">
                  {approvedByUser?.displayName ?? '....................'}
                </div>
                {po.approvedAt ? (
                  <div className="mt-gutter-xs font-warm-mono text-warm-mono-sm text-neutral-600">
                    <bdi dir="ltr">{arDate(po.approvedAt)}</bdi>
                  </div>
                ) : null}
              </div>
              <div className="print:break-inside-avoid">
                <div className="mb-section font-warm-label text-warm-label-sm text-neutral-600">التوقيع / الختم</div>
                <div className="border-t border-black pt-gutter-xs font-warm-body text-warm-body-sm text-neutral-500">
                  ....................
                </div>
              </div>
            </footer>

            <VerificationFooter documentData={documentData} />

            {/* Page / system line */}
            <div className="mt-gutter-md flex flex-wrap items-center justify-between gap-2 border-t border-neutral-300 pt-gutter-sm text-[10px] text-neutral-500">
              <span className="font-warm-mono" dir="ltr">A4 • 210 × 297 mm</span>
              <span className="font-warm-mono" dir="ltr">
                <bdi>{po.poNumber}</bdi>
              </span>
            </div>
          </main>
        </div>
      </div>
    </div>,
    document.body,
  );
}
