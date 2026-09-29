import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireAllPermissions, type AuthResult } from '../_lib/auth.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';
import {
  MAX_EXPORT_BODY_BYTES,
  parseExportAuditRequest,
  writeExportAudit,
} from '../_lib/exportAudit.js';

const REPORT_EXPORT_PERMISSIONS = ['reports:read', 'reports:export'] as const;
const FORBIDDEN = 'Forbidden: report export requires reports:read and reports:export';

/**
 * This endpoint appends a row to the compliance `audit_logs` trail on every
 * call, exactly as `/api/exports/record` does for document exports. That
 * sibling caps itself at 30/min per uid; without a matching cap here, a single
 * authenticated holder of `reports:read` + `reports:export` can drive unbounded
 * Firestore writes against the audit trail. The limiter is best-effort and
 * per-instance (see api/_lib/rateLimit.ts) — its purpose is to bound
 * write-amplification, not to enforce an exact quota.
 *
 * The limit is consumed AFTER authentication and authorization, so an
 * unauthenticated caller cannot exhaust another user's bucket.
 */
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_SCOPE = 'reports:export';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  let auth: AuthResult;
  try {
    auth = await requireAllPermissions(req, REPORT_EXPORT_PERMISSIONS);
  } catch (err: unknown) {
    const message = errorMessage(err);
    const status = message.startsWith('Forbidden') ? 403 : 401;
    respond(res, status, { error: message.startsWith('Forbidden') ? FORBIDDEN : 'Unauthorized', detail: message });
    return;
  }

  const limit = consumeRateLimit(`${RATE_LIMIT_SCOPE}:${auth.uid}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    respond(res, 429, { error: 'Too many export audit records. Try again shortly.' });
    return;
  }

  const parsed = await readJsonBody(req, res, MAX_EXPORT_BODY_BYTES);
  if (!parsed) return;

  const result = parseExportAuditRequest(parsed);
  if (!result.ok) {
    respond(res, 400, { error: result.error });
    return;
  }

  try {
    const auditId = await writeExportAudit(result.value, auth, 'REPORT_EXPORT', 'reports');
    respond(res, 201, { logged: true, auditId });
  } catch (err: unknown) {
    respond(res, 500, { error: 'Failed to record the report export', detail: errorMessage(err) });
  }
}
