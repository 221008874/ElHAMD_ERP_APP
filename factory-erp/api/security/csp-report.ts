import type { IncomingMessage, ServerResponse } from 'node:http';
import { respond, readJsonBody } from '../_lib/http.js';
import { consumeRateLimit } from '../_lib/rateLimit.js';

/**
 * Content-Security-Policy violation collector.
 *
 * The app ships its CSP as `Content-Security-Policy-Report-Only`, which by itself
 * only writes violations to the developer's devtools console. Chrome says so
 * explicitly: "a Report-Only policy without a report-uri directive nor a
 * report-to directive ... cannot report violations of this policy". That is
 * exactly how the missing `fonts.googleapis.com` / `fonts.gstatic.com` origins
 * were found — by a human reading the console, not by any signal the app itself
 * had. This endpoint gives the browser somewhere to POST those reports, so
 * violations become countable rather than only visible to whoever happens to
 * have devtools open.
 *
 * `report-uri` is the directive that works without a Reporting-Endpoint header,
 * so the policy in vercel.json points at this path.
 *
 * Security notes:
 *  - UNAUTHENTICATED by necessity: a browser posts these reports without
 *    credentials, and a report that required auth would never arrive. Nothing
 *    here reads or mutates application data.
 *  - WRITE-ONLY. Reports are logged, never persisted to Firestore, so this
 *    cannot be used to inject documents. That is also why there is no `users`
 *    collection write: `firestore.rules` would deny it and the report would be
 *    lost.
 *  - RATE LIMITED per IP, because the endpoint is unauthenticated and would
 *    otherwise be a free log-spam target.
 *  - The body is size-capped, since the report payload is small and bounded
 *    (a handful of fields) but the caller is untrusted.
 */

const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;

/** A single report body. Only the fields that identify the violation are kept. */
interface CspReport {
  'document-uri'?: string;
  'referrer'?: string;
  'violated-directive'?: string;
  'effective-directive'?: string;
  'original-policy'?: string;
  disposition?: string;
  'blocked-uri'?: string;
  'status-code'?: number;
  'script-sample'?: string;
  'line-number'?: number;
  'column-number'?: number;
  'source-file'?: string;
}

function clientKey(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  return ip || req.socket.remoteAddress || 'unknown';
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // A browser's report POST is a CORS "simple request" in the wild, so the
  // preflight has to be answered or the report is dropped before it is sent.
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  const limit = consumeRateLimit(`csp-report:${clientKey(req)}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    respond(res, 429, { error: 'Too many reports' });
    return;
  }

  const parsed = await readJsonBody(req, res, 16 * 1024);
  if (!parsed) return;

  // Both documented shapes: the legacy `csp-report` array and the newer
  // Reporting-API `body` object are seen in the wild depending on the browser.
  const reports: CspReport[] = Array.isArray(parsed['csp-report'])
    ? (parsed['csp-report'] as CspReport[])
    : [parsed as CspReport];

  for (const r of reports) {
    if (!r || typeof r !== 'object') continue;
    // Never echo the whole payload: `original-policy` and `script-sample` can be
    // long, and an unauthenticated caller controls the whole body.
    const summary = {
      at: new Date().toISOString(),
      document: r['document-uri'] ?? null,
      directive: r['violated-directive'] ?? r['effective-directive'] ?? null,
      blocked: r['blocked-uri'] ?? null,
      source: r['source-file'] ?? null,
      line: r['line-number'] ?? null,
      disposition: r.disposition ?? null,
    };
    console.warn('[csp]', JSON.stringify(summary));
  }

  // 204: the report was accepted, and there is nothing useful to return.
  res.statusCode = 204;
  res.end();
}
