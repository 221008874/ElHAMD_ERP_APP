import { toBusinessReportData, type LegacyExportMeta } from '../../../lib/document/legacy';
import type { BusinessReportData, DocumentColumn } from '../../../lib/document/model';

/**
 * Every export produced by the reports module is a report export: the server
 * checks `reports:read` + `reports:export` on `POST /api/reports/export` and
 * records the `REPORT_EXPORT` audit entry before the file is written, so the
 * permission is enforced outside the UI and the export is logged centrally.
 *
 * The flag is applied HERE rather than at each of the report call sites, so no
 * report can forget it and quietly fall back to the weaker documents gate.
 */
export function toGovernedReportData(
  rows: Array<Record<string, unknown>>,
  columns: DocumentColumn[],
  filename: string,
  meta: Omit<LegacyExportMeta, 'requireReportExportPermission'>,
): BusinessReportData {
  return toBusinessReportData(rows, columns, filename, {
    ...meta,
    requireReportExportPermission: true,
  });
}
