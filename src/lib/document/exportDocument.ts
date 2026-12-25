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
import { buildCanonicalDocument, type BusinessReportData, type CanonicalDocumentModel } from './model';
import { buildFactoryDocumentIdentity, verificationFields, type FactoryDocumentIdentity } from './identity';
import { renderPdf } from './renderPdf';
import { renderXlsx, type XlsxResult } from './renderXlsx';
import { toUserMessage } from '../../lib/errorMessages';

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
  // Quoted like every other cell: a metadata value (company name, address,
  // generator label) may contain a comma or a quote, which would otherwise
  // split the line into extra CSV columns.
  for (const field of verificationFields(identity)) lines.push(quote(`${field.label}: ${field.value}`));
  return lines;
}

export interface ExportDeps {
  exceljs?: typeof import('exceljs');
  pdfmake?: PdfMakeStatic;
}

/**
 * Steps 1-2 of the contract: build the model and its identity. Returns null
 * (after telling the operator) when the identity cannot be hashed.
 */
async function buildGovernedModel(
  data: BusinessReportData,
): Promise<{ model: CanonicalDocumentModel; identity: FactoryDocumentIdentity } | null> {
  const model = buildCanonicalDocument(data);
  try {
    const identity = await buildFactoryDocumentIdentity(model);
    return { model, identity };
  } catch (err) {
    surfaceError({
      title: FAILED_TITLE,
      description: `${toUserMessage(err)}`,
    });
    return null;
  }
}

function auditInputFor(model: CanonicalDocumentModel, format: ExportFormat): ExportAuditInput {
  return {
    reportName: model.title,
    ...(model.reportCode ? { reportCode: model.reportCode } : {}),
    exportFormat: format,
    rowCount: model.rowCount,
    requireReportExportPermission: model.requireReportExportPermission,
  };
}

/** Step 4: record the audit row. Returns false (after telling the operator) on refusal. */
async function recordGovernedAudit(
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
  format: ExportFormat,
): Promise<boolean> {
  try {
    await recordExportAudit(identity, auditInputFor(model, format));
    return true;
  } catch (err) {
    surfaceError({
      title: FAILED_TITLE,
      description: `${toUserMessage(err)} — لم يتم تصدير الملف.`,
    });
    return false;
  }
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
  const built = await buildGovernedModel(data);
  if (!built) return null;
  if (!(await recordGovernedAudit(built.model, built.identity, format))) return null;
  return built;
}

/** Render one format to memory. Throws on a renderer failure. */
async function renderToBlob(
  model: CanonicalDocumentModel,
  identity: FactoryDocumentIdentity,
  format: Exclude<ExportFormat, 'print'>,
  deps: ExportDeps,
): Promise<{ filename: string; blob: Blob }> {
  if (format === 'xlsx') {
    const out: XlsxResult = await renderXlsx(model, identity, deps.exceljs);
    return { filename: out.filename, blob: out.blob };
  }
  if (format === 'pdf') {
    const out = await renderPdf(model, identity, deps.pdfmake);
    return { filename: out.filename, blob: out.blob };
  }
  return { filename: `${model.filename}.csv`, blob: csvBlob(buildCsvLines(model, identity)) };
}

/**
 * Produce one business document in the requested file format.
 *
 * ORDER: render to memory → audit → download.
 *
 * The audit used to run before rendering, so a render failure left an audit row
 * claiming a document that was never produced. Rendering first cannot create an
 * unaudited file: the blob stays in memory and is only handed to the browser
 * after the audit row exists. A refusal therefore still produces no file, and a
 * failure produces no row.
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
  const built = await buildGovernedModel(data);
  if (!built) return { ok: false, format };
  const { model, identity } = built;

  let result: { filename: string; blob: Blob };
  try {
    result = await renderToBlob(model, identity, format, deps);
  } catch (err) {
    surfaceError({
      title: FAILED_TITLE,
      description: toUserMessage(err),
    });
    return { ok: false, format, identity };
  }

  if (!(await recordGovernedAudit(model, identity, format))) {
    return { ok: false, format, identity };
  }

  downloadBlob(result.blob, result.filename);
  return { ok: true, format, identity, result };
}
