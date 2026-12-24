/**
 * Report export trigger.
 *
 * Was a hard-coded "تصدير CSV" button; now it opens the format picker, so one
 * report produces Excel, PDF, CSV or print from the same canonical model.
 *
 * Every report in the reports module is a GOVERNED export: the audit round trip
 * to `POST /api/reports/export` enforces `reports:read` + `reports:export`, and
 * no file is produced if the server refuses.
 */

import { DocumentExportMenu } from './DocumentExportMenu';
import type { BusinessReportData } from '../../lib/document/model';

export function ReportExportButton({
  canExport,
  getData,
  disabledReason,
}: {
  canExport: boolean;
  getData: () => BusinessReportData | null | undefined | Promise<BusinessReportData | null | undefined>;
  disabledReason?: string;
}) {
  return (
    <DocumentExportMenu
      canExport={canExport}
      getData={getData}
      disabledReason={disabledReason}
    />
  );
}
