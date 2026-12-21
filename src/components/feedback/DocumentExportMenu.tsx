/**
 * Export format picker.
 *
 * Replaces the old single "تصدير CSV" button. One click offers the four
 * renditions of the SAME document -- Excel, PDF, CSV and print -- which is only
 * possible because they are all renderers over one canonical model.
 *
 * Responsive at 320-430px: the trigger is a fixed-height icon+label button,
 * and the menu is a full-width panel anchored to the trigger, so nothing is
 * clipped on a narrow screen and nothing reflows at desktop widths.
 */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  exportBusinessDocument,
  prepareGovernedExport,
  type ExportFormat,
} from '../../lib/document/exportDocument';
import { DocumentPrintDialog } from '../../lib/document/DocumentPrintDialog';
import type { GovernedExport } from '../../lib/document/exportDocument';
import type { BusinessReportData } from '../../lib/document/model';

interface Choice {
  format: ExportFormat;
  label: string;
  hint: string;
  icon: string;
}

const CHOICES: Choice[] = [
  { format: 'xlsx', label: 'إكسل (xlsx)', hint: 'جدول أعمال + ورقة معلومات التصدير', icon: '▦' },
  { format: 'pdf', label: 'ملف PDF', hint: 'A4 بترويسة متكررة وأرقام صفحات', icon: '▤' },
  { format: 'csv', label: 'ملف CSV', hint: 'للاستيراد والتحليل البرمجي', icon: '≡' },
  { format: 'print', label: 'طباعة', hint: 'معاينة ثم طباعة أو حفظ PDF', icon: '⎙' },
];

export function DocumentExportMenu({
  getData,
  canExport = true,
  disabledReason,
  onExported,
}: {
  /**
   * Resolved at export time, not at render time: the report data is loaded
   * asynchronously, so capturing it during render would either export nothing
   * or export a stale snapshot.
   */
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
          // Print goes through the same fail-closed audit gate, then renders
          // the governed model rather than downloading a file.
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
        title={canExport ? 'تصدير التقرير (Excel / PDF / CSV / طباعة)' : disabledReason}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="inline-flex h-9 min-w-[5.5rem] items-center justify-center gap-1.5 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
      >
        <span aria-hidden="true">⇩</span>
        <span className="truncate">{label}</span>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="صيغة التصدير"
          className="absolute end-0 z-50 mt-1 w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-1 font-warm-body shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
        >
          {CHOICES.map((choice) => (
            <button
              key={choice.format}
              type="button"
              role="menuitem"
              onClick={() => void choose(choice.format)}
              className="flex w-full items-start gap-2 rounded-warm px-2 py-2 text-start font-warm-body text-warm-body-sm text-light-on-surface transition-colors hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              <span aria-hidden="true" className="mt-0.5 w-4 shrink-0 text-center">
                {choice.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-warm-label text-warm-label-lg">{choice.label}</span>
                <span className="block truncate text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{choice.hint}</span>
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
