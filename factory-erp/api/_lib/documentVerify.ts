/**
 * Public document-verification contract.
 *
 * A printed document carries an export id and the SHA-256 of its payload in
 * its QR. The app's export audit trail stores the same two values (see
 * `exportAudit.ts`), so verification is a lookup: does an audit row exist whose
 * hash matches, and -- when the paper shows an id -- whose export id agrees?
 *
 * This module is pure so the decision is testable without Firestore. The
 * endpoint (`api/verify/document.ts`) only adds transport, rate limiting and
 * the query.
 */

const SHA256_RE = /^[a-f0-9]{64}$/;
const EXPORT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface VerifyRequest {
  /** Optional: a hash alone is enough to verify. */
  exportId: string | null;
  sha256: string;
}

/** One audit row, reduced to what the decision needs. */
export interface AuditCandidate {
  id: string;
  details: Record<string, unknown>;
}

export interface VerifiedDocument {
  verified: true;
  auditId: string;
  /** The id stored on the audit row (absent on rows written before it was kept). */
  exportId: string | null;
  reportName: string;
  generatedAt: string | null;
  companyName: string | null;
  exportFormat: string | null;
  rowCount: number | null;
}

export interface UnverifiedDocument {
  verified: false;
  /**
   * `not_found`      -- no audit row carries this hash;
   * `export_id_mismatch` -- the hash exists but under a DIFFERENT export id,
   *                         i.e. an id and a hash that do not belong together.
   */
  reason: 'not_found' | 'export_id_mismatch';
}

export type VerifyResult = VerifiedDocument | UnverifiedDocument;

export type VerifyParseResult =
  | { ok: true; value: VerifyRequest }
  | { ok: false; error: string };

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function parseVerifyRequest(body: Record<string, unknown>): VerifyParseResult {
  const rawHash = typeof body.sha256 === 'string' ? body.sha256.trim().toLowerCase() : '';
  if (!SHA256_RE.test(rawHash)) {
    return { ok: false, error: 'Invalid document hash' };
  }

  const rawId = body.exportId;
  if (rawId === undefined || rawId === null || rawId === '') {
    return { ok: true, value: { exportId: null, sha256: rawHash } };
  }
  if (typeof rawId !== 'string' || !EXPORT_ID_RE.test(rawId.trim())) {
    return { ok: false, error: 'Invalid export id' };
  }
  return { ok: true, value: { exportId: rawId.trim(), sha256: rawHash } };
}

/**
 * Decide a verification from the audit rows carrying the requested hash.
 *
 * A row with no stored export id is a legacy row (written before the id was
 * recorded), so it matches on the hash alone -- old documents stay verifiable.
 * A row with a DIFFERENT id is never accepted: the hash and the id on the paper
 * must describe the same export.
 */
export function decideVerification(candidates: readonly AuditCandidate[], request: VerifyRequest): VerifyResult {
  const byHash = candidates.filter((candidate) => {
    const hash = asString(candidate.details.sha256);
    return hash !== null && hash.toLowerCase() === request.sha256;
  });

  const match = byHash.find((candidate) => {
    const storedId = asString(candidate.details.exportId);
    return !request.exportId || !storedId || storedId === request.exportId;
  });

  if (match) {
    return {
      verified: true,
      auditId: match.id,
      exportId: asString(match.details.exportId),
      reportName: asString(match.details.reportName) ?? 'مستند',
      generatedAt: asString(match.details.generatedAt),
      companyName: asString(match.details.companyName),
      exportFormat: asString(match.details.exportFormat),
      rowCount: asNumber(match.details.rowCount),
    };
  }

  return {
    verified: false,
    reason: byHash.length > 0 ? 'export_id_mismatch' : 'not_found',
  };
}
