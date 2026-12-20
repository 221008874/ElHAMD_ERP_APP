/**
 * Print dialog for a governed (already audited) business document.
 *
 * The caller must obtain `{ model, identity }` from `prepareGovernedExport`,
 * so a document can never reach the printer without an audit row behind it.
 * The sheet itself is rendered by the shared `DocumentPrintSheet`, the same
 * component the print path shares with XLSX and PDF via the canonical model.
 */

import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DocumentPrintSheet } from './DocumentPrintSheet';
import type { FactoryDocumentIdentity } from './identity';
import type { CanonicalDocumentModel } from './model';

export function DocumentPrintDialog({
  open,
  onClose,
  model,
  identity,
}: {
  open: boolean;
  onClose: () => void;
  model: CanonicalDocumentModel;
  identity: FactoryDocumentIdentity;
}) {
  const uid = useId();
  const titleId = `doc-print-title-${uid}`;
  // Mirrored into a ref so the effect below depends on `open` alone; a new
  // arrow function from the parent on every render would otherwise re-run the
  // effect, and the body class would flap the app chrome.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('print-doc-open');
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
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
      <div className="mx-auto my-6 w-[210mm] max-w-[95vw] rounded-warm-lg bg-white shadow-xl print:m-0 print:w-auto print:max-w-none print:rounded-none print:shadow-none">
        {/* flex-wrap + min-w-0: at 320px a non-wrapping heading pushed the
            print/close pair clean off the sheet -- the only controls it had. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 print:hidden">
          <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold">
            {model.title} — معاينة الطباعة
          </h2>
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

        <div className="p-6 print:p-0">
          <DocumentPrintSheet model={model} identity={identity} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
