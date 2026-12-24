import type { IncomingMessage, ServerResponse } from 'node:http';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';
import { adminDb } from '../_lib/adminDb.js';
import { decideVerification, parseVerifyRequest, type AuditCandidate } from '../_lib/documentVerify.js';

/**
 * POST /api/verify/document -- PUBLIC verification of a printed document.
 *
 * No auth on purpose: a customer, auditor or driver holding a printed copy has
 * no account, and the QR is meant to be scannable by them. Nothing private is
 * returned -- only fields already printed on the paper (report name, company,
 * timestamp, format, row count) plus whether the hash exists in the trail.
 *
 * Rate limited by IP to bound hash guessing; the hash space makes enumeration
 * impractical anyway, and a miss reveals nothing.
 */
const MAX_BODY_BYTES = 2 * 1024;
const RATE_LIMIT_MAX = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_AUDIT_ROWS = 10;

function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  if (typeof first === 'string' && first.trim()) return first.split(',')[0]!.trim();
  return req.socket?.remoteAddress ?? 'unknown';
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  const limit = consumeRateLimit(`verify:${clientIp(req)}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    respond(res, 429, { error: 'Too many verification attempts. Try again shortly.' });
    return;
  }

  const body = await readJsonBody(req, res, MAX_BODY_BYTES);
  if (!body) return;

  const request = parseVerifyRequest(body);
  if (!request.ok) {
    respond(res, 400, { error: request.error });
    return;
  }

  try {
    const db = await adminDb();
    // Single-field equality on a nested map field: Firestore indexes every
    // field automatically, so this needs no composite index.
    const snapshot = await db
      .collection('audit_logs')
      .where('details.sha256', '==', request.value.sha256)
      .limit(MAX_AUDIT_ROWS)
      .get();
    const candidates: AuditCandidate[] = snapshot.docs.map((doc) => ({
      id: doc.id,
      details: (doc.data().details ?? {}) as Record<string, unknown>,
    }));
    respond(res, 200, decideVerification(candidates, request.value));
  } catch (err) {
    respond(res, 500, { error: 'Verification failed', detail: errorMessage(err) });
  }
}
