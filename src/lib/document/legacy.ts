/**
 * Bridge for the existing `{ rows, columns, filename, meta }` export call
 * shape, so every report already in the app moves onto the shared pipeline
 * without hand-rewriting its data assembly.
 *
 * This is the migration seam, not a second data path: the result is an ordinary
 * `BusinessReportData` and flows through exactly the same orchestrator, hash
 * and renderers as everything else. The only added behaviour is column-type
 * inference, which is what gives legacy reports number formatting, ISO dates
 * and a totals row they never had before.
 *
 * It exists so a report's Arabic labels are never touched by the migration.
 */

import { withInferredTypes, type BusinessReportData, type DocumentColumn } from './model';

/** Mirrors the old `ExportMeta`, minus the fields the pipeline derives itself. */
export interface LegacyExportMeta {
  reportName: string;
  reportCode?: string;
  requireReportExportPermission?: boolean;
  /** Document-level metadata (period, filters) for the header and info sheet. */
  meta?: Record<string, string | number | null | undefined>;
  subtitle?: string;
  kind?: 'report' | 'document';
  orientation?: 'portrait' | 'landscape';
}

export function toBusinessReportData(
  rows: Array<Record<string, unknown>>,
  columns: DocumentColumn[],
  filename: string,
  meta: LegacyExportMeta,
): BusinessReportData {
  return {
    title: meta.reportName,
    ...(meta.subtitle ? { subtitle: meta.subtitle } : {}),
    ...(meta.reportCode ? { reportCode: meta.reportCode } : {}),
    ...(meta.kind ? { kind: meta.kind } : {}),
    ...(meta.orientation ? { orientation: meta.orientation } : {}),
    requireReportExportPermission: meta.requireReportExportPermission ?? false,
    columns: withInferredTypes(columns, rows),
    rows,
    ...(meta.meta ? { meta: meta.meta } : {}),
    filename,
  };
}
