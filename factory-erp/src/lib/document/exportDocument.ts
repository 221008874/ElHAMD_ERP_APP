/**
 * Export orchestrator: the single entry point every export in the app uses.
 *
 * Order of operations is the security contract, and it is identical for every
 * format:
 *
 *   1. build the canonical model            (pure)
 *   2. hash the CANONICAL BUSINESS DATA     (deterministic)
 *   3. mint the identity (export id, stamp) (after the hash)
 *   4. record the audit row  -- FAIL CLOSED
 *   5. only then render and download
 *
 * Step 4 before step 5 is not bookkeeping. The audit POST is the server-side
 * authorization check: `reports:read` + `reports:export` for reports,
 * `documents:read` otherwise. If it is refused, no file is produced, because a
 * document carrying a SHA-256 and the sentence "not valid unless it matches the
 * audit log" while no audit row exists is making a false claim about itself.
 *
 * The hash is taken in step 2, from business data alone. It never covers the
 * XLSX XML, the PDF bytes, the layout, the export id or the timestamp -- all of
 * which are generated afterwards, and none of which are deterministic.
 */

import { recordExportAudit, type ExportAuditInput } from '../documentVerification';
import { surfaceError } from '../surfaceError';
import { buildCanonicalDocument, type BusinessReportData } from './model';
import { buildFactoryDocumentIdentity, verificationFields, type FactoryDocumentIdentity } from './identity';
import { renderPdf } from './renderPdf';
import { renderXlsx, type XlsxResult } from './renderXlsx';

export type ExportFormat = 'xlsx' | 'pdf' | 'csv' | 'print';

export interface ExportOutcome {
  ok: boolean;
  format: ExportFormat;
  /** Absent only when the document could not even be hashed. */
  identity?: FactoryDocumentIdentity;
  /** Present only when a file was produced AND audited. */
  result?: { filename: string; blob: Blob };
}

/** A document that has been hashed, identified and audited. */
export interface GovernedExport {
  model: ReturnType<typeof buildCanonicalDocument>;
  identity: FactoryDocumentIdentity;
}

const FAILED_TITLE = 'تعذّر إتمام التصدير';

/** Trigger a browser download for a produced file. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Revoking in the same tick can cancel the download: the navigation the click
  // schedules may not have reached the download manager yet.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function csvBlob(lines: string[]): Blob {
  return new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
}

/**
 * CSV keeps its historical shape -- header, business rows, then the metadata
 * block appended as `key: value` lines -- because CSV has a single flat column
 * space and that is the only honest way to carry metadata in it. Callers that
 * need the metadata structurally separated should use XLSX, which has a second
 * sheet for exactly that.
 */
function buildCsvLines(model: ReturnType<typeof buildCanonicalDocument>, identity: FactoryDocumentIdentity): string[] {
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const lines = [model.columns.map((c) => quote(c.label)).join(',')];
  for (const row of model.rows) {
    lines.push(model.columns.map((c) => quote(row.byKey[c.key]?.text ?? '')).join(','));
  }
  if (model.totals) {
    lines.push(
      model.columns
        .map((c, i) => quote(i === 0 ? model.totals?.label ?? '' : model.totals?.byKey[c.key] ?? ''))
        .join(','),
    );
  }
  lines.push('');
  for (const field of verificationFields(identity)) lines.push(`${field.label}: ${field.value}`);
  return lines;
}

export interface ExportDeps {
  exceljs?: typeof import('exceljs');
  pdfmake?: PdfMakeStatic;
}

/**
 * Steps 1-4 of the contract: build, hash, identify, audit.
 *
 * Returned to callers that must render the document themselves (the print
 * dialog), so print goes through the SAME fail-closed gate as every file
 * format. Returning `null` means the export is refused: the operator has
 * already been told, and nothing may be rendered.
 */
export async function prepareGovernedExport(
  data: BusinessReportData,
  format: ExportFormat,
): Promise<GovernedExport | null> {
  const model = buildCanonicalDocument(data);

  let identity: FactoryDocumentIdentity;
  try {
    identity = await buildFactoryDocumentIdentity(model);
  } catch (err) {
    surfaceError({
      title: FAILED_TITLE,
      description: `${err instanceof Error ? err.message : 'Unknown error'}`,
    });
    return null;
  }

  const auditInput: ExportAuditInput = {
    reportName: model.title,
    ...(model.reportCode ? { reportCode: model.reportCode } : {}),
    exportFormat: format,
    rowCount: model.rowCount,
    requireReportExportPermission: model.requireReportExportPermission,
  };

  // Fail closed: no audit row, no document.
  try {
    await recordExportAudit(identity, auditInput);
  } catch (err) {
    surfaceError({
      title: FAILED_TITLE,
      description: `${err instanceof Error ? err.message : 'Unknown error'} — لم يتم تصدير الملف.`,
    });
    return null;
  }

  return { model, identity };
}

/**
 * Produce one business document in the requested file format.
 *
 * Returns `{ ok: false }` after surfacing an error to the operator; it never
 * throws for an expected failure, and it never returns a file that was not
 * audited.
 */
export async function exportBusinessDocument(
  data: BusinessReportData,
  format: Exclude<ExportFormat, 'print'>,
  deps: ExportDeps = {},
): Promise<ExportOutcome> {
  const governed = await prepareGovernedExport(data, format);
  if (!governed) return { ok: false, format };
  const { model, identity } = governed;

  try {
    let result: { filename: string; blob: Blob };
    if (format === 'xlsx') {
      const out: XlsxResult = await renderXlsx(model, identity, deps.exceljs);
      result = { filename: out.filename, blob: out.blob };
    } else if (format === 'pdf') {
      const out = await renderPdf(model, identity, deps.pdfmake);
      result = { filename: out.filename, blob: out.blob };
    } else {
      result = { filename: `${model.filename}.csv`, blob: csvBlob(buildCsvLines(model, identity)) };
    }
    downloadBlob(result.blob, result.filename);
    return { ok: true, format, identity, result };
  } catch (err) {
    // The audit row exists but the file failed. That is a real, visible fault:
    // report it rather than pretending the export succeeded.
    surfaceError({
      title: FAILED_TITLE,
      description: err instanceof Error ? err.message : 'Unknown error',
    });
    return { ok: false, format, identity };
  }
}
