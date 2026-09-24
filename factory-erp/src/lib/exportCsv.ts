import {
  buildDocumentVerification,
  logExport,
  newExportId,
  verificationFooterLines,
  type DocumentVerification,
} from './documentVerification';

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
}

export type { DocumentVerification } from './documentVerification';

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
  const rows = data.map((row) =>
    columns.map((c) => {
      const val = row[c.key];
      if (val === null || val === undefined) return '';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    }),
  );

  // Verify what we ship: hash the exact lines that will be written.
  const payloadLines = [
    columns.map((c) => `"${c.label}"`).join(','),
    ...rows.map((r) => r.join(',')),
  ];
  const v = await buildDocumentVerification({
    reportName: meta.reportName,
    reportCode: meta.reportCode,
    payloadLines,
  });

  const csv = [...payloadLines, ...verificationFooterLines(v)].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  logExport(v, {
    reportName: meta.reportName,
    reportCode: meta.reportCode,
    exportFormat: 'csv',
    rowCount: data.length,
  });
}

/** Sync path: environments without async (Web Crypto) support. */
export function exportToCsvSync<T extends Record<string, unknown>>(
  data: T[],
  columns: { key: keyof T; label: string }[],
  filename: string,
  meta?: ExportMeta,
): void {
  const header = columns.map((c) => `"${c.label}"`).join(',');
  const rows = data.map((row) =>
    columns.map((c) => {
      const val = row[c.key];
      if (val === null || val === undefined) return '';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    }),
  );
  const csv = [header, ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  if (meta) {
    logExport(
      {
        generatedAt: new Date().toISOString(),
        generatedAtLabel: '',
        exportId: newExportId(),
        sha256: '',
        rowCount: data.length,
      },
      { reportName: meta.reportName, reportCode: meta.reportCode, exportFormat: 'csv', rowCount: data.length },
    );
  }
}

/**
 * Back-compat signature, now governance-aware: pass `meta` and the export
 * carries company identity, generator identity, a unique export id and an
 * integrity hash, and is logged to the audit trail (action `export`).
 * Without `meta` the export stays plain.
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
  // Hashing is microseconds; the async hop keeps the click-gesture context
  // for the programmatic download.
  void exportToCsvWithIdentity(data, columns, filename, {
    reportName: meta.reportName,
    reportCode: meta.reportCode ?? filename,
  });
}
