import type { AuthResult } from './auth.js';
import { createAuditRef, writeAuditInBatch } from './audit.js';

export const MAX_EXPORT_BODY_BYTES = 8 * 1024;

export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf', 'print'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

const MAX_REPORT_NAME_LENGTH = 200;
const MAX_REPORT_CODE_LENGTH = 100;
const MAX_COMPANY_NAME_LENGTH = 200;
const MAX_COMPANY_TAX_ID_LENGTH = 100;
const MAX_ROW_COUNT = 1_000_000;
const SHA256_RE = /^[a-f0-9]{64}$/;
const REPORT_CODE_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const TAX_ID_RE = /^[A-Za-z0-9-]{1,100}$/;
/** Same alphabet the client mints (`EXP-YYYYMMDD-XXXXXX`); no path characters. */
const EXPORT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_EXPORT_ID_LENGTH = 64;

export interface ExportAuditRequest {
  reportName: string;
  reportCode: string | null;
  exportFormat: ExportFormat;
  rowCount: number;
  sha256: string;
  generatedAt: string;
  /**
   * The export id printed on the document (and encoded in its QR). Optional so
   * a client deployed before the id was recorded keeps working; when present it
   * is what a scanned document is looked up by.
   */
  exportId: string | null;
  companyName: string | null;
  companyTaxId: string | null;
}

export type ExportAuditParseResult =
  | { ok: true; value: ExportAuditRequest }
  | { ok: false; error: string };

function optionalString(
  value: unknown,
  max: number,
  validate: (entry: string) => boolean,
  field: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    return { ok: false, error: `Invalid ${field}` };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || !validate(trimmed)) {
    return { ok: false, error: `Invalid ${field}` };
  }
  return { ok: true, value: trimmed };
}

export function parseExportAuditRequest(body: Record<string, unknown>): ExportAuditParseResult {
  const { reportName, reportCode, exportFormat, rowCount, sha256, generatedAt, exportId: rawExportId, companyName, companyTaxId } = body;

  if (typeof reportName !== 'string' || reportName.trim().length === 0) {
    return { ok: false, error: 'Missing required fields' };
  }
  if (reportName.length > MAX_REPORT_NAME_LENGTH) {
    return { ok: false, error: `Report name must be at most ${MAX_REPORT_NAME_LENGTH} characters` };
  }
  if (typeof exportFormat !== 'string' || !EXPORT_FORMATS.includes(exportFormat as ExportFormat)) {
    return { ok: false, error: 'Invalid export format' };
  }
  if (typeof rowCount !== 'number' || !Number.isInteger(rowCount) || rowCount < 0 || rowCount > MAX_ROW_COUNT) {
    return { ok: false, error: 'Invalid row count' };
  }
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) {
    return { ok: false, error: 'Invalid document hash' };
  }
  if (typeof generatedAt !== 'string' || Number.isNaN(Date.parse(generatedAt))) {
    return { ok: false, error: 'Invalid generated timestamp' };
  }

  const code = optionalString(reportCode, MAX_REPORT_CODE_LENGTH, (entry) => REPORT_CODE_RE.test(entry), 'report code');
  if (!code.ok) return { ok: false, error: code.error };

  const name = optionalString(companyName, MAX_COMPANY_NAME_LENGTH, () => true, 'company name');
  if (!name.ok) return { ok: false, error: name.error };

  const taxId = optionalString(companyTaxId, MAX_COMPANY_TAX_ID_LENGTH, (entry) => TAX_ID_RE.test(entry), 'company tax id');
  if (!taxId.ok) return { ok: false, error: taxId.error };

  const exportId = optionalString(rawExportId, MAX_EXPORT_ID_LENGTH, (entry) => EXPORT_ID_RE.test(entry), 'export id');
  if (!exportId.ok) return { ok: false, error: exportId.error };

  return {
    ok: true,
    value: {
      reportName: reportName.trim(),
      reportCode: code.value,
      exportFormat: exportFormat as ExportFormat,
      rowCount,
      sha256,
      generatedAt,
      exportId: exportId.value,
      companyName: name.value,
      companyTaxId: taxId.value,
    },
  };
}

export async function writeExportAudit(
  request: ExportAuditRequest,
  actor: AuthResult,
  action: string,
  resource: string,
): Promise<string> {
  const { getFirestore } = await import('firebase-admin/firestore');
  const db = getFirestore();
  const ref = createAuditRef();
  const batch = db.batch();
  writeAuditInBatch(batch, ref, {
    action,
    resource,
    resourceId: request.reportCode ?? request.reportName,
    userId: actor.uid,
    details: {
      reportName: request.reportName,
      exportFormat: request.exportFormat,
      rowCount: request.rowCount,
      sha256: request.sha256,
      generatedAt: request.generatedAt,
      // Absent for legacy clients; the verification endpoint treats a missing
      // id as "match by hash only" rather than as a mismatch.
      ...(request.exportId ? { exportId: request.exportId } : {}),
      companyName: request.companyName,
      companyTaxId: request.companyTaxId,
    },
  });
  await batch.commit();
  return ref.id;
}
