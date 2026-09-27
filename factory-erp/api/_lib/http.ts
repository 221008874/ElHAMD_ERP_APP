import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Request body ceiling for the identity endpoints. Both handlers accept a
 * handful of short fields (email, password, displayName, roleId, phone); 16 KB
 * is orders of magnitude more than any legitimate payload, so anything larger
 * is a mistake or an attempt to exhaust the function's memory. The body is
 * rejected as soon as the limit is crossed instead of being buffered first.
 */
export const MAX_BODY_BYTES = 16 * 1024;

export class BodyTooLargeError extends Error {
  constructor(limit: number) {
    super(`Request body exceeds the ${limit} byte limit`);
    this.name = 'BodyTooLargeError';
  }
}

export function readBody(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(err);
    };
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        fail(new BodyTooLargeError(limit));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf-8'));
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new BodyTooLargeError(limit)));
  });
}

export function respond(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'Unexpected error';
}

/**
 * Parse a JSON request body, distinguishing "malformed" from "too large" so the
 * caller can answer 400 vs 413 instead of collapsing both into one opaque
 * failure.
 */
export async function readJsonBody(
  req: IncomingMessage,
  res: ServerResponse,
  limit = MAX_BODY_BYTES,
): Promise<Record<string, unknown> | null> {
  let raw: string;
  try {
    raw = await readBody(req, limit);
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      respond(res, 413, { error: 'Request body too large' });
      return null;
    }
    respond(res, 400, { error: 'Could not read request body' });
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return null;
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    respond(res, 400, { error: 'Invalid JSON body' });
    return null;
  }

  return parsed as Record<string, unknown>;
}
