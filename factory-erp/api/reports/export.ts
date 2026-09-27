import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireAllPermissions, type AuthResult } from '../_lib/auth.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import {
  MAX_EXPORT_BODY_BYTES,
  parseExportAuditRequest,
  writeExportAudit,
} from '../_lib/exportAudit.js';

const REPORT_EXPORT_PERMISSIONS = ['reports:read', 'reports:export'] as const;
const FORBIDDEN = 'Forbidden: report export requires reports:read and reports:export';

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
