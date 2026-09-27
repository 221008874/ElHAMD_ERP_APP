import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyAuth, type AuthResult } from '../_lib/auth.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import {
  MAX_EXPORT_BODY_BYTES,
  parseExportAuditRequest,
  writeExportAudit,
} from '../_lib/exportAudit.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  let auth: AuthResult;
  try {
    auth = await verifyAuth(req);
  } catch (err: unknown) {
    respond(res, 401, { error: 'Unauthorized', detail: errorMessage(err) });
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
