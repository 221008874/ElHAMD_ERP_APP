/**
 * Warm-styled export menu for the sales orders list.
 *
 * It is a visual re-implementation of the shared `DocumentExportMenu` (which
 * keeps the app's default theme) over the SAME public export API:
 * `exportBusinessDocument` for xlsx/pdf/csv and `prepareGovernedExport` +
 * `DocumentPrintDialog` for print. Behaviour (formats, fail-closed audit gate,
 * busy state, outside-click / Escape closing) is identical to the shared menu.
 */
import { useId } from 'react';
import { useGovernedExport } from '../../../lib/document/useGovernedExport';
import { DocumentPrintDialog } from '../../../lib/document/DocumentPrintDialog';
import type { ExportFormat } from '../../../lib/document/exportDocument';
import type { BusinessReportData } from '../../../lib/document/model';

interface Choice {
  format: ExportFormat;
  label: string;
  hint: string;
  icon: string;
}

const CHOICES: Choice[] = [
  { format: 'xlsx', label: 'Excel (.xlsx)', hint: 'جدول أعمال + ورقة معلومات التصدير', icon: '▦' },
  { format: 'pdf', label: 'PDF (.pdf)', hint: 'A4 بترويسة متكررة وأرقام صفحات', icon: '▤' },
  { format: 'csv', label: 'CSV (.csv)', hint: 'للاستيراد والتحليل البرمجي', icon: '≡' },
  { format: 'print', label: 'طباعة', hint: 'معاينة ثم طباعة أو حفظ PDF', icon: '⎙' },
];

export function SalesExportMenu({
  getData,
  canExport = true,
  disabledReason,
  onExported,
}: {
  getData: () => BusinessReportData | null | undefined | Promise<BusinessReportData | null | undefined>;
  canExport?: boolean;
  disabledReason?: string;
  onExported?: (format: ExportFormat, ok: boolean) => void;
}) {
  const menuId = useId();
  const { open, toggle, busy, choose, printDoc, closePrint, containerRef } = useGovernedExport({
    getData,
    canExport,
    onExported,
  });

  const label = busy ? CHOICES.find((c) => c.format === busy)?.label ?? 'جارٍ التصدير…' : 'تصدير';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        disabled={!canExport || busy !== null}
        title={canExport ? 'تصدير التقرير (Excel / PDF / CSV / طباعة)' : disabledReason}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span className="truncate">{label}</span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="صيغة التصدير"
          className="absolute end-0 z-50 mt-1 w-[min(18rem,calc(100vw-1.5rem))] overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest py-1 shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container"
        >
          {CHOICES.map((choice) => (
            <button
              key={choice.format}
              type="button"
              role="menuitem"
              onClick={() => void choose(choice.format)}
              className="flex min-h-[44px] w-full items-start gap-gutter-sm px-gutter-md py-2 text-start font-warm-body text-warm-body-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-primary dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
            >
              <span aria-hidden="true" className="mt-0.5 w-4 shrink-0 text-center">
                {choice.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-warm-label text-warm-label-md">{choice.label}</span>
                <span className="block truncate text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {choice.hint}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {printDoc && (
        <DocumentPrintDialog
          open
          model={printDoc.model}
          identity={printDoc.identity}
          onClose={closePrint}
        />
      )}
    </div>
  );
}
