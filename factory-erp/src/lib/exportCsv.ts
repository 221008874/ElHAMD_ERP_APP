import { surfaceError } from './surfaceError';
import {
  buildDocumentVerification,
  recordExportAudit,
  verificationFooterLines,
  type DocumentVerification,
  type ExportAuditInput,
} from './documentVerification';

const EXPORT_FAILED_TITLE = 'تعذّر توثيق التصدير';

/**
 * Governance metadata for one produced document (CSV, print, PDF).
 * Everything is optional: an unconfigured install still exports exactly as
 * before — no letterhead, no footer block, no behavior change.
 */
export interface ExportMeta {
  /** Human report name, e.g. "تقرير مستويات المخزون". */
  reportName: string;
  /** Stable machine code for audit cross-reference, e.g. "stock-levels-report". */
  reportCode?: string;
  /**
   * Server-enforced gate. `true` is required by api/reports/export.ts
   * (`reports:read` + `reports:export`); the default goes to
   * api/exports/record.ts, which requires `documents:read` OR both report
   * permissions. Either way the audit round trip is the authorization check:
   * if it is refused, no file is written. Set by the reports module.
   */
  requireReportExportPermission?: boolean;
}

export type { DocumentVerification } from './documentVerification';

function writeCsvFile(filename: string, lines: string[]): void {
  const csv = lines.join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoking in the same tick as click() can cancel the download in some
  // browsers: the navigation the click schedules may not have been handed to
  // the download manager yet. Deferring one macrotask lets the click complete
  // first, and the blob is released immediately afterwards.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function buildCsvRows<T extends Record<string, unknown>>(
  data: T[],
  columns: { key: keyof T; label: string }[],
): { header: string; rows: string[] } {
  const header = columns.map((c) => `"${c.label}"`).join(',');
  const rows = data.map((row) =>
    columns
      .map((c) => {
        const val = row[c.key];
        if (val === null || val === undefined) return '';
        const str = String(val).replace(/"/g, '""');
        return `"${str}"`;
      })
      .join(','),
  );
  return { header, rows };
}

async function writeGovernedCsv(
  filename: string,
  v: DocumentVerification,
  auditInput: ExportAuditInput,
  payloadLines: string[],
): Promise<void> {
  // Fail CLOSED. The audit call is the server-side authorization gate
  // (`documents:read`, or `reports:read` + `reports:export` -- see
  // api/reports/export.ts and api/exports/record.ts), not a bookkeeping step.
  // This used to write the file anyway on a rejected audit, which meant a
  // caller holding neither permission still received the complete report and
  // the only thing missing was the trail. It is also a self-defeating
  // fallback: the file carries a verification block with a SHA-256 hash that
  // asserts a governed export, and documentVerification states the invariant
  // directly -- a document that claims audit verifiability while no audit row
  // exists is a false claim. A transient network failure blocks the export
  // too, which is the correct direction for an auditable artifact: the user
  // retries, and nothing unrecorded is ever produced.
  try {
    await recordExportAudit(v, auditInput);
  } catch (err) {
    surfaceError({
      title: EXPORT_FAILED_TITLE,
      description: `${err instanceof Error ? err.message : 'Unknown error'} — لم يتم تصدير الملف.`,
    });
    return;
  }
  writeCsvFile(filename, [...payloadLines, ...verificationFooterLines(v)]);
}

/**
 * Pure line-builder shared by every export format: builds the verification
 * block (async — SHA-256) from the final lines of the document.
 */
export async function buildExportIdentity(payloadLines: string[]): Promise<DocumentVerification> {
  return buildDocumentVerification({ reportName: '', payloadLines });
}

/** Async path: governance-enabled CSV export. */
export async function exportToCsvWithIdentity<T extends Record<string, unknown>>(
  data: T[],
  columns: { key: keyof T; label: string }[],
  filename: string,
  meta: ExportMeta,
): Promise<void> {
  // Verify what we ship: hash the exact lines that will be written.
  const { header, rows } = buildCsvRows(data, columns);
  const payloadLines = [header, ...rows];
  const v = await buildDocumentVerification({
    reportName: meta.reportName,
    reportCode: meta.reportCode,
    payloadLines,
  });

  await writeGovernedCsv(
    filename,
    v,
    {
      reportName: meta.reportName,
      reportCode: meta.reportCode,
      exportFormat: 'csv',
      rowCount: data.length,
      requireReportExportPermission: meta.requireReportExportPermission,
    },
    payloadLines,
  );
}

/** Sync path: environments without async (Web Crypto) support. */
export function exportToCsvSync<T extends Record<string, unknown>>(
  data: T[],
  columns: { key: keyof T; label: string }[],
  filename: string,
  _meta?: ExportMeta,
): void {
  const { header, rows } = buildCsvRows(data, columns);
  writeCsvFile(filename, [header, ...rows]);
}

/**
 * Back-compat signature, now governance-aware: pass `meta` and the export
 * carries company identity, generator identity, a unique export id and an
 * integrity hash, and the export is recorded in the audit trail server-side
 * (action `export`). Without `meta` the export stays plain and ungoverned.
 */
export function exportToCsv<T extends Record<string, unknown>>(
  data: T[],
  columns: { key: keyof T; label: string }[],
  filename: string,
  meta?: ExportMeta,
): void {
  if (!meta) {
    exportToCsvSync(data, columns, filename);
    return;
  }
  // Hashing and the audit round trip are microseconds; the async hop keeps the
  // click-gesture context for the programmatic download.
  void exportToCsvWithIdentity(data, columns, filename, meta).catch((err: unknown) => {
    surfaceError({
      title: EXPORT_FAILED_TITLE,
      description: err instanceof Error ? err.message : 'Unknown error',
    });
  });
}
