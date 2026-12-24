/**
 * Shared state machine behind every export menu.
 *
 * Three menus render the same four renditions of a governed document
 * (`DocumentExportMenu`, `SalesExportMenu`, `DeliveryExportMenu`) and differ
 * only in styling. Their behaviour -- format dispatch, the fail-closed audit
 * gate, busy state, outside-click / Escape closing, and the print hand-off --
 * was copy-pasted three times, so every fix had to be made three times. This
 * hook owns that behaviour; each menu keeps its own markup and labels.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  exportBusinessDocument,
  prepareGovernedExport,
  type ExportFormat,
  type GovernedExport,
} from './exportDocument';
import type { BusinessReportData } from './model';
import { surfaceError } from '../surfaceError';
import { toUserMessage } from '../errorMessages';

export interface UseGovernedExportOptions {
  /**
   * Resolved at export time, not at render time: report data loads
   * asynchronously, so capturing it during render would export nothing or a
   * stale snapshot.
   *
   * May return a promise: a paginated report has to read the remaining pages
   * at export time, otherwise the file silently contains only the page the
   * user happened to be looking at.
   */
  getData: () => BusinessReportData | null | undefined | Promise<BusinessReportData | null | undefined>;
  canExport?: boolean;
  onExported?: (format: ExportFormat, ok: boolean) => void;
}

export interface GovernedExportController {
  open: boolean;
  toggle: () => void;
  close: () => void;
  busy: ExportFormat | null;
  choose: (format: ExportFormat) => Promise<void>;
  /** Present when the print format was audited and is ready to preview. */
  printDoc: GovernedExport | null;
  closePrint: () => void;
  /** Attach to the menu's wrapper so outside clicks can close it. */
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export function useGovernedExport({
  getData,
  canExport = true,
  onExported,
}: UseGovernedExportOptions): GovernedExportController {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [printDoc, setPrintDoc] = useState<GovernedExport | null>(null);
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
      setBusy(format);
      try {
        let data: BusinessReportData | null | undefined;
        try {
          data = await getData();
        } catch (err) {
          // A paging read can fail (offline, permission). The export must say
          // so and produce no file rather than export a partial page silently.
          surfaceError({ title: 'تعذّر تحميل بيانات التقرير', description: toUserMessage(err) });
          return;
        }
        if (!data) return;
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

  const toggle = useCallback(() => setOpen((value) => !value), []);
  const close = useCallback(() => setOpen(false), []);
  const closePrint = useCallback(() => setPrintDoc(null), []);

  return { open, toggle, close, busy, choose, printDoc, closePrint, containerRef };
}
