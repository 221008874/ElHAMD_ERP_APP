import type { IncomingMessage, ServerResponse } from 'node:http';
import { requirePermission } from '../_lib/auth.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';
import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  let auth;
  try {
    auth = await requirePermission(req, 'users:write');
  } catch (err: unknown) {
    const status = err instanceof Error && err.message.startsWith('Forbidden') ? 403 : 401;
    respond(res, status, { error: 'Unauthorized' });
    return;
  }

  // Rate limit: 10 password resets per minute per admin
  const limit = consumeRateLimit(`reset-password:${auth.uid}`, 10, 60_000);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    respond(res, 429, { error: 'Too many password resets. Try again shortly.' });
    return;
  }

  const serviceAccountEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountEnv) {
    respond(res, 500, { error: 'Server configuration error' });
    return;
  }

  if (!getApps().length) {
    initializeApp({ credential: cert(JSON.parse(serviceAccountEnv)) });
  }

  const parsed = await readJsonBody(req, res);
  if (!parsed) return;
  const body = parsed as { email: string; newPassword: string };

  if (!body.email || !body.newPassword) {
    respond(res, 400, { error: 'Missing required fields' });
    return;
  }

  if (typeof body.email !== 'string' || typeof body.newPassword !== 'string') {
    respond(res, 400, { error: 'Invalid field types' });
    return;
  }

  if (body.newPassword.length < 8) {
    respond(res, 400, { error: 'Password must be at least 8 characters' });
    return;
  }

  try {
    const userRecord = await getAuth().getUserByEmail(body.email);
    await getAuth().updateUser(userRecord.uid, { password: body.newPassword });
    respond(res, 200, { success: true, uid: userRecord.uid });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/user-not-found') {
      respond(res, 404, { error: 'User not found' });
      return;
    }
    respond(res, 500, { error: 'Failed to update password', detail: errorMessage(err) });
  }
}
