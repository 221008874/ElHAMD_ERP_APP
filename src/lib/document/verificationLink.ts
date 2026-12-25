/**
 * The verification-link contract between a printed document and the app.
 *
 * Every produced document carries an export id and a SHA-256 of its payload.
 * Encoding them as a URL (rather than free text) is what makes the printed QR
 * "scannable": a phone camera opens the verification page directly, and the
 * page can look the export up in the audit trail.
 *
 * `parseVerificationPayload` is deliberately tolerant: documents printed
 * before this contract existed carry `ELHAMD-DOC&export_id=…&sha256=…` text or
 * a small JSON object, and a user may paste only the hash from the footer.
 * Already-printed paper must stay verifiable, so all of those shapes parse to
 * the same `{ exportId?, sha256 }`.
 */

export const VERIFY_PATH = '/verify';

/** The SHA-256 hex digest, lower-case. */
const SHA256_RE = /^[a-f0-9]{64}$/;

/** Export ids are machine tokens; keep the accepted alphabet narrow. */
const EXPORT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface VerificationPayload {
  /** Optional: a hash alone is enough to verify. */
  exportId?: string;
  sha256: string;
}

export function isSha256Hex(value: string): boolean {
  return SHA256_RE.test(value);
}

function defaultOrigin(): string {
  return typeof window !== 'undefined' ? window.location.origin : '';
}

/** `https://host/verify?export=EXP-…&hash=…` (relative when no origin is known). */
export function buildVerificationUrl(payload: VerificationPayload, origin: string = defaultOrigin()): string {
  const params = new URLSearchParams();
  if (payload.exportId) params.set('export', payload.exportId);
  params.set('hash', payload.sha256.toLowerCase());
  return `${origin.replace(/\/+$/, '')}${VERIFY_PATH}?${params.toString()}`;
}

function normalize(exportId: string | null | undefined, hash: string | null | undefined): VerificationPayload | null {
  const sha256 = (hash ?? '').trim().toLowerCase();
  if (!SHA256_RE.test(sha256)) return null;
  const id = (exportId ?? '').trim();
  return {
    ...(id && EXPORT_ID_RE.test(id) ? { exportId: id } : {}),
    sha256,
  };
}

/**
 * Read a verification payload from anything a scanner or a user can produce:
 * a verification URL, the legacy `ELHAMD-DOC&…` text, the JSON object used by
 * the print dialogs, or a bare hash copied from the footer.
 */
export function parseVerificationPayload(raw: string): VerificationPayload | null {
  const text = (raw ?? '').trim();
  if (!text) return null;

  // 1) URL form (current QR payload). Relative URLs are accepted too.
  if (/^https?:\/\//i.test(text) || text.startsWith(VERIFY_PATH) || text.includes(`${VERIFY_PATH}?`)) {
    try {
      const url = new URL(text, 'https://placeholder.invalid');
      const parsed = normalize(
        url.searchParams.get('export') ?? url.searchParams.get('export_id'),
        url.searchParams.get('hash') ?? url.searchParams.get('sha256'),
      );
      if (parsed) return parsed;
    } catch {
      // Not a URL after all; fall through to the other shapes.
    }
  }

  // 2) Legacy key=value text: ELHAMD-DOC&export_id=…&sha256=…&generated_at=…
  if (text.includes('=') && (text.includes('sha256=') || text.includes('hash=') || text.includes('export_id='))) {
    const fields = new Map<string, string>();
    for (const part of text.split('&')) {
      const separator = part.indexOf('=');
      if (separator <= 0) continue;
      fields.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
    }
    const parsed = normalize(
      fields.get('export_id') ?? fields.get('export'),
      fields.get('sha256') ?? fields.get('hash'),
    );
    if (parsed) return parsed;
  }

  // 3) JSON object (print dialog / purchase-order document).
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const hash = typeof parsed.sha256 === 'string' ? parsed.sha256 : typeof parsed.hash === 'string' ? parsed.hash : undefined;
      const exportId = typeof parsed.exportId === 'string' ? parsed.exportId : typeof parsed.export === 'string' ? parsed.export : undefined;
      const result = normalize(exportId, hash);
      if (result) return result;
    } catch {
      // Not JSON; fall through.
    }
  }

  // 4) Bare hash (the value printed in the footer).
  return normalize(undefined, text);
}
