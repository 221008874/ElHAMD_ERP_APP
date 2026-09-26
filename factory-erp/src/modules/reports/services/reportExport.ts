import { exportToCsv, type ExportMeta } from '../../../lib/exportCsv';

export type ReportExportMeta = Omit<ExportMeta, 'requireReportExportPermission'>;

/**
 * Every export produced by the reports module is a report export: the server
 * checks `reports:read` + `reports:export` on `POST /api/reports/export` and
 * records the `REPORT_EXPORT` audit entry before the file is written, so the
 * permission is enforced outside the UI and the export is logged centrally.
 */
export function exportReportToCsv<T extends Record<string, unknown>>(
  data: T[],
  columns: { key: keyof T; label: string }[],
  filename: string,
  meta: ReportExportMeta,
): void {
  exportToCsv(data, columns, filename, { ...meta, requireReportExportPermission: true });
}
