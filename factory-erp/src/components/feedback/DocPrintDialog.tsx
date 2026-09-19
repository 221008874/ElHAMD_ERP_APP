import { createPortal } from 'react-dom';
import { useEffect, useId } from 'react';

/**
 * Printable business document.
 *
 * Rendered into a portal on document.body. While mounted, `body.print-doc-open`
 * hides the app chrome (see index.css `@media print` block); the browser print
 * dialog then prints only this document. "Print" triggers window.print(),
 * "Close" unmounts the portal.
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
}

export interface DocLine {
  code?: string;
  name: string;
  quantity: string;
  unit?: string;
  unitPrice?: string;
  total: string;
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
}: DocPrintProps) {
  const uid = useId();
  const titleId = `doc-print-title-${uid}`;

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('print-doc-open');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('print-doc-open');
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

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
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3 print:hidden">
          <h2 id={titleId} className="text-sm font-semibold">{title} — معاينة الطباعة</h2>
          <div className="flex items-center gap-2">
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

          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-right">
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
                    {l.code ? <span className="text-muted-foreground"> ({l.code})</span> : null}
                  </td>
                  <td className="px-2 py-2">{l.quantity}</td>
                  <td className="px-2 py-2 text-muted-foreground">{l.unit ?? ''}</td>
                  <td className="px-2 py-2">{l.unitPrice ?? ''}</td>
                  <td className="px-2 py-2">{l.total}</td>
                </tr>
              ))}
            </tbody>
          </table>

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

          <footer className="mt-12 flex justify-between text-sm text-muted-foreground">
            <span>{footerLabel}: ....................</span>
            <span>التاريخ: ....................</span>
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}
