import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyAuth, type AuthResult } from '../_lib/auth.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';
import { isOwnerRole, loadRolePermissions } from '../_lib/roles.js';
import {
  MAX_FANOUT_BODY_BYTES,
  deliverFanout,
  fanoutTargeting,
  grantsFanoutCapability,
  parseFanoutRequest,
  resolveRecipients,
} from '../_lib/notifications.js';

const FORBIDDEN = 'Forbidden: insufficient permissions to fan out notifications';

// A fanout writes one notification per recipient (up to 500 targeted users, in
// 400-write batches), so a single caller could otherwise drive thousands of
// writes per request. Best-effort and per-instance, like the export endpoints.
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60_000;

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

  if (!isOwnerRole(auth.roleId)) {
    const permissions = await loadRolePermissions(auth.roleId);
    if (!grantsFanoutCapability(permissions)) {
      respond(res, 403, { error: FORBIDDEN, detail: `Role ${auth.roleId ?? 'none'} cannot fan out notifications` });
      return;
    }
  }

  const limit = consumeRateLimit(`notifications:fanout:${auth.uid}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    respond(res, 429, { error: 'Too many notification fanouts. Try again shortly.' });
    return;
  }

  const parsed = await readJsonBody(req, res, MAX_FANOUT_BODY_BYTES);
  if (!parsed) return;

  const result = parseFanoutRequest(parsed);
  if (!result.ok) {
    respond(res, 400, { error: result.error });
    return;
  }
  const request = result.value;
  const targeting = fanoutTargeting(request);

  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const db = getFirestore();
    const recipients = await resolveRecipients(db, request);
    const delivered = await deliverFanout(db, request, recipients, auth);
    respond(res, 200, { delivered, targeting });
  } catch (err: unknown) {
    respond(res, 500, { error: 'Failed to deliver notification fanout', detail: errorMessage(err) });
  }
}
