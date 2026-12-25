import { getAuthHeaders } from './apiAuth';
import { settingsService } from '../services/SettingsService';
import { useAuthStore } from '../stores/authStore';
import type { GeneralSettings } from '../types/firebase/general_settings';

// ── SHA-256 ──────────────────────────────────────────────────────────────────

/**
 * SHA-256 hex digest of a UTF-8 string. Web Crypto is async, but this is only
 * awaited at export time (inside a user gesture) — never on the render path.
 */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ── Identity models ──────────────────────────────────────────────────────────

/** Company block lifted from the `settings/general` document. */
export interface DocumentCompany {
  name: string;
  nameEn?: string;
  taxId?: string;
  address?: string;
  phone?: string;
  email?: string;
}

/** User block for whoever generated the document. */
export interface DocumentUser {
  id: string;
  displayName: string;
  email: string;
  /** Role name if resolvable (e.g. "admin"). */
  role?: string;
}

/**
 * Everything a produced document carries so management can attribute and
 * verify it: company, generator, timestamp, unique id, and an integrity hash
 * of the full payload.
 */
export interface DocumentVerification {
  company?: DocumentCompany;
  user?: DocumentUser;
  /** ISO-8601 UTC instant, e.g. 2026-09-24T09:31:22.101Z */
  generatedAt: string;
  /** Human-readable local label, e.g. 2026-09-24 12:31 */
  generatedAtLabel: string;
  /** Unique export id for audit cross-reference, e.g. EXP-20260924-X7QK2M. */
  exportId: string;
  /** SHA-256 of the document payload (lines/body), hex. */
  sha256: string;
  /** Row/line count of the document body. */
  rowCount: number;
}

const EXPORT_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I/L/O/0/1 look-alikes

/** Random suffix for export ids, biased away from ambiguous characters. */
function randomSuffix(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const r = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
    out += EXPORT_ID_ALPHABET[r % EXPORT_ID_ALPHABET.length];
  }
  return out;
}

/** `EXP-20260924-X7QK2M` — unique per produced document. */
export function newExportId(now: Date = new Date()): string {
  // UTC, matching `generatedAt` (an ISO UTC instant). With local components the
  // id could name the next/previous day whenever the local date differs from
  // UTC, so the id and the timestamp recorded next to it disagreed.
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `EXP-${y}${m}${d}-${randomSuffix()}`;
}

// ── Identity resolution ──────────────────────────────────────────────────────

/** Company identity from General Settings; null when never configured. */
export async function getCompanyIdentity(): Promise<DocumentCompany | undefined> {
  try {
    const s: GeneralSettings | null = await settingsService.getGeneralSettings();
    if (!s?.companyName?.trim()) return undefined;
    return {
      name: s.companyName.trim(),
      nameEn: s.companyNameEn?.trim() || undefined,
      taxId: s.taxId?.trim() || undefined,
      address: s.address?.trim() || undefined,
      phone: s.contactPhone?.trim() || undefined,
      email: s.contactEmail?.trim() || undefined,
    };
  } catch {
    return undefined;
  }
}

/** Signed-in user from the auth store; undefined when logged out. */
export function getCurrentIdentity(): DocumentUser | undefined {
  const u = useAuthStore.getState().user;
  if (!u) return undefined;
  return { id: u.id, displayName: u.displayName, email: u.email, role: u.roleId };
}

/**
 * Resolve everything a document needs for attribution + verification.
 * Hash the EXACT lines that will be written (after escaping) so the SHA-256
 * truly covers the shipped bytes.
 */
export async function buildDocumentVerification(input: {
  reportName: string;
  reportCode?: string;
  company?: DocumentCompany;
  user?: DocumentUser;
  /** Final rendered lines/rows of the document body (pre-hash payload). */
  payloadLines: string[];
  /**
   * Business row count to publish, when it differs from `payloadLines.length`.
   *
   * The hashed payload legitimately includes the column-header line, so its
   * length is one greater than the number of data rows. Publishing that as
   * "rows" made a 2-row report claim `rows: 3` -- a document that misstated
   * its own size next to its integrity hash. Any caller that hashes a payload
   * containing a header must therefore pass the true business row count here.
   */
  rowCount?: number;
}): Promise<DocumentVerification> {
  const now = new Date();
  const [company, user] = await Promise.all([
    input.company ? Promise.resolve(input.company) : getCompanyIdentity(),
    Promise.resolve(input.user ?? getCurrentIdentity()),
  ]);

  const generatedAt = now.toISOString();
  const generatedAtLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const sha256 = await sha256Hex(input.payloadLines.join('\n'));

  return {
    ...(company ? { company } : {}),
    ...(user ? { user } : {}),
    generatedAt,
    generatedAtLabel,
    exportId: newExportId(now),
    sha256,
    rowCount: input.rowCount ?? input.payloadLines.length,
  };
}

// ── Rendering blocks ─────────────────────────────────────────────────────────

export const VERIFICATION_NOTE =
  'لا يُعتبر هذا المستند صحيحاً ما لم يطابق hash SHA-256 المدوّن في سجل التدقيق';

/**
 * "Name · email" for the generator line.
 *
 * The separator is deliberately NOT angle brackets. `<` and `>` are bidi
 * MIRRORED characters, so in an Arabic (RTL) paragraph the browser swaps them
 * and the document printed `>m@user.example<` — the audit trail showing a
 * visibly mangled operator identity. A middle dot is a neutral character with
 * no mirrored form, so it reads the same in both directions.
 */
function generatorLabel(v: DocumentVerification): string {
  return v.user ? `${v.user.displayName} · ${v.user.email}` : 'system';
}

/**
 * Header comment block for line-oriented CSV (the `#`-prefixed kind).
 * Comment lines are ignored by spreadsheet apps and survive round-trips.
 */
export function verificationBlock(v: DocumentVerification): string[] {
  const lines = [
    `# document: ${v.company?.name ?? '—'}`,
    `# export_id: ${v.exportId}`,
    `# generated_at: ${v.generatedAt} (UTC)`,
    `# generated_by: ${generatorLabel(v)}`,
  ];
  if (v.user?.role) lines.push(`# generated_by_role: ${v.user.role}`);
  if (v.company?.taxId) lines.push(`# company_tax_id: ${v.company.taxId}`);
  if (v.company?.nameEn) lines.push(`# company_name_en: ${v.company.nameEn}`);
  if (v.company?.address) lines.push(`# company_address: ${v.company.address}`);
  if (v.company?.phone) lines.push(`# company_phone: ${v.company.phone}`);
  if (v.company?.email) lines.push(`# company_email: ${v.company.email}`);
  lines.push(`# rows: ${v.rowCount}`);
  lines.push(`# sha256: ${v.sha256}`);
  return lines;
}

/** Data footer rows for column-layout CSV (metadata as label/value pairs). */
export function verificationFooterRows(v: DocumentVerification): string[][] {
  return [
    ['export_id', v.exportId],
    ['generated_at_utc', v.generatedAt],
    ['generated_by', generatorLabel(v)],
    ...(v.user?.role ? [['generated_by_role', v.user.role]] : []),
    ...(v.company?.taxId ? [['company_tax_id', v.company.taxId]] : []),
    ['rows', String(v.rowCount)],
    ['sha256', v.sha256],
    ['verify', VERIFICATION_NOTE],
  ];
}

/**
 * Full verification footer as text — the trailing block appended to CSV
 * payloads before hashing and writing.
 */
export function verificationFooterLines(v: DocumentVerification): string[] {
  return verificationFooterRows(v).map(([k, val]) => `${k}: ${val}`);
}

// ── Audit logging ────────────────────────────────────────────────────────────

export type ExportFormat = 'csv' | 'xlsx' | 'pdf' | 'print';

export interface ExportAuditInput {
  reportName: string;
  reportCode?: string;
  exportFormat: ExportFormat;
  rowCount: number;
  /** Report exports are permission-checked server-side; other exports only need a session. */
  requireReportExportPermission?: boolean;
}

export class ExportAuditError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ExportAuditError';
    this.status = status;
  }
}

const EXPORT_AUDIT_ENDPOINT = '/api/exports/record';
const REPORT_EXPORT_ENDPOINT = '/api/reports/export';

async function postExportAudit(
  endpoint: string,
  v: DocumentVerification,
  input: ExportAuditInput,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await getAuthHeaders()) },
      body: JSON.stringify({
        reportName: input.reportName,
        reportCode: input.reportCode ?? null,
        exportFormat: input.exportFormat,
        rowCount: input.rowCount,
        sha256: v.sha256,
        generatedAt: v.generatedAt,
        // The printed QR carries this id; storing it is what lets a scanned
        // document be found in the trail by the id on the paper.
        exportId: v.exportId,
        companyName: v.company?.name ?? null,
        companyTaxId: v.company?.taxId ?? null,
      }),
    });
  } catch (err) {
    throw new ExportAuditError(
      err instanceof Error ? err.message : 'Network error while recording the export audit',
      0,
    );
  }

  if (response.ok) return;

  const body = (await response.json().catch(() => null)) as
    | { error?: string; detail?: string }
    | null;
  const reason = body?.error ?? `Export audit refused (${response.status})`;
  throw new ExportAuditError(
    body?.detail ? `${reason}: ${body.detail}` : reason,
    response.status,
  );
}

/**
 * Record an export in the audit trail, durably, and throw when it could not be
 * recorded.
 *
 * The entry is written by the server with the verified uid, because the audit
 * rule only accepts `userId == request.auth.uid` — a client-side write with a
 * missing uid is dropped, and a printed document that claims audit
 * verifiability while no audit row exists is a false claim. Callers must
 * therefore treat a rejection as "the export is not verifiable": suppress the
 * verification block and tell the operator.
 */
export async function recordExportAudit(
  v: DocumentVerification,
  input: ExportAuditInput,
): Promise<void> {
  const endpoint = input.requireReportExportPermission
    ? REPORT_EXPORT_ENDPOINT
    : EXPORT_AUDIT_ENDPOINT;
  await postExportAudit(endpoint, v, input);
}
