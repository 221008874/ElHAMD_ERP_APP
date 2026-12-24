import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyAuth, type AuthResult } from '../_lib/auth.js';
import { roleGrants } from '../_lib/roles.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';
import {
  MAX_EXPORT_BODY_BYTES,
  parseExportAuditRequest,
  writeExportAudit,
} from '../_lib/exportAudit.js';

/**
 * This endpoint records the audit row for a *document* export (CSV / print of
 * list data) -- the report-export variant goes to /api/reports/export, which
 * requires `reports:read` + `reports:export`.
 *
 * It used to require nothing beyond a valid token, so ANY authenticated session
 * -- including one whose role was deactivated, or whose claim points at a
 * missing role -- could append arbitrary rows to the compliance `audit_logs`
 * trail (fabricated reportName / reportCode / sha256 / rowCount) and drive
 * unbounded Firestore writes.
 *
 * A caller must therefore hold a real export capability. We accept either the
 * report-export pair or `documents:read`, because the resource being audited is
 * a document and non-report exports (e.g. a stock list) are legitimately
 * performed by users who do not hold `reports:export`. A caller with neither
 * capability is refused.
 */
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;

async function hasExportCapability(auth: AuthResult): Promise<boolean> {
  if (await roleGrants(auth.roleId, 'documents:read')) return true;
  return (
    (await roleGrants(auth.roleId, 'reports:read'))
    && (await roleGrants(auth.roleId, 'reports:export'))
  );
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  let auth: AuthResult;
  try {
    auth = await verifyAuth(req);
  } catch {
    respond(res, 401, { error: 'Unauthorized' });
    return;
  }

  if (!(await hasExportCapability(auth))) {
    respond(res, 403, { error: 'Forbidden' });
    return;
  }

  const limit = consumeRateLimit(`exports:record:${auth.uid}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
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
    const auditId = await writeExportAudit(result.value, auth, 'export', 'documents');
    respond(res, 201, { logged: true, auditId });
  } catch (err: unknown) {
    respond(res, 500, { error: 'Failed to record the export audit entry', detail: errorMessage(err) });
  }
}
