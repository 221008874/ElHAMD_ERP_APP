import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Download, FileDown, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import {
  exportBusinessDocument,
  prepareGovernedExport,
  type ExportFormat,
} from '../../../lib/document/exportDocument';
import { DocumentPrintDialog } from '../../../lib/document/DocumentPrintDialog';
import type { GovernedExport } from '../../../lib/document/exportDocument';
import type { BusinessReportData } from '../../../lib/document/model';

interface Choice {
  format: ExportFormat;
  label: string;
  hint: string;
  Icon: typeof FileText;
}

const CHOICES: Choice[] = [
  { format: 'xlsx', label: 'إكسل (xlsx)', hint: 'جدول أعمال + ورقة معلومات التصدير', Icon: FileSpreadsheet },
  { format: 'pdf', label: 'ملف PDF', hint: 'A4 بترويسة متكررة وأرقام صفحات', Icon: FileText },
  { format: 'csv', label: 'ملف CSV', hint: 'للاستيراد والتحليل البرمجي', Icon: FileDown },
  { format: 'print', label: 'طباعة', hint: 'معاينة ثم طباعة أو حفظ PDF', Icon: Printer },
];

/**
 * Warm export picker for the deliveries list.
 *
 * Same four renditions of the same governed document as the shared
 * `DocumentExportMenu` (Excel / PDF / CSV / print over one canonical model) and
 * the same fail-closed auditing, only restyled with the warm design tokens.
 */
export function DeliveryExportMenu({
  getData,
  canExport = true,
  disabledReason,
  onExported,
}: {
  /** Resolved at export time so the menu never exports a stale snapshot. */
  getData: () => BusinessReportData | null | undefined;
  canExport?: boolean;
  disabledReason?: string;
  onExported?: (format: ExportFormat, ok: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [printDoc, setPrintDoc] = useState<GovernedExport | null>(null);
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = useCallback(
    async (format: ExportFormat) => {
      setOpen(false);
      if (!canExport) return;
      const data = getData();
      if (!data) return;
      setBusy(format);
      try {
        if (format === 'print') {
          const governed = await prepareGovernedExport(data, 'print');
          if (governed) {
            setPrintDoc(governed);
            onExported?.(format, true);
          } else {
            onExported?.(format, false);
          }
          return;
        }
        const outcome = await exportBusinessDocument(data, format);
        onExported?.(format, outcome.ok);
      } finally {
        setBusy(null);
      }
    },
    [canExport, getData, onExported],
  );

  const label = busy
    ? CHOICES.find((c) => c.format === busy)?.label ?? 'جارٍ التصدير…'
    : 'تصدير';

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!canExport || busy !== null}
        title={canExport ? 'تصدير التوصيلات (Excel / PDF / CSV / طباعة)' : disabledReason}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
      >
        <Download className="h-[20px] w-[20px]" aria-hidden="true" />
        <span className="truncate">{label}</span>
        <ChevronDown />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="صيغة التصدير"
          className="absolute end-0 z-30 mt-1 w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-1 shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container"
        >
          {CHOICES.map(({ format, label: itemLabel, hint, Icon }) => (
            <button
              key={format}
              type="button"
              role="menuitem"
              onClick={() => void choose(format)}
              className="flex w-full items-start gap-gutter-sm rounded-warm px-gutter-sm py-2.5 text-start transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
            >
              <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">{itemLabel}</span>
                <span className="block truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{hint}</span>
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
          onClose={() => setPrintDoc(null)}
        />
      )}
    </div>
  );
}

function ChevronDown() {
  return (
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
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}
