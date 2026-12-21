import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';
import { requireAllPermissions, requirePermission } from '../_lib/auth.js';
import { parseDocumentPath } from '../_lib/document-path.js';
import { resolveDocumentAccess, type DocumentAccess } from '../_lib/document-access.js';

function respond(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

async function referenceAccess(module: string, referenceType: string, referenceId: string): Promise<DocumentAccess> {
  const { getFirestore } = await import('firebase-admin/firestore');
  return resolveDocumentAccess(getFirestore(), module, referenceType, referenceId);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    await requirePermission(req, 'documents:read');
  } catch (err: unknown) {
    const status = err instanceof Error && err.message.startsWith('Forbidden') ? 403 : 401;
    respond(res, status, { error: 'Unauthorized' });
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;

  if (!token || !owner || !repo) {
    respond(res, 500, { error: 'Server configuration error' });
    return;
  }

  const urlObj = new URL(req.url ?? '', `http://${req.headers.host ?? 'localhost'}`);
  const path = urlObj.searchParams.get('path');
  const fileName = urlObj.searchParams.get('name') ?? 'document';

  const SAFE_FILENAME_REGEX = /^[^/\\]{1,200}$/;
const INERT_DOWNLOAD_TYPE = 'application/octet-stream';
const ACTIVE_CONTENT_TYPES = new Set([
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'application/xml',
  'text/xml',
  'application/javascript',
  'text/javascript',
]);

function safeDownloadMimeType(upstream: string | null): string {
  const value = (upstream ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (value.length === 0) return INERT_DOWNLOAD_TYPE;
  if (ACTIVE_CONTENT_TYPES.has(value)) return INERT_DOWNLOAD_TYPE;
  return value;
}

  if (!path || !fileName) {
    respond(res, 400, { error: 'Missing required parameter' });
    return;
  }

  const hasControlChars = [...fileName].some((ch) => ch.charCodeAt(0) < 0x20);
  if (hasControlChars || !SAFE_FILENAME_REGEX.test(fileName)) {
    respond(res, 400, { error: 'Invalid file name' });
    return;
  }

  const reference = parseDocumentPath(path);
  if (!reference) {
    respond(res, 400, { error: 'Invalid path' });
    return;
  }

  let access: DocumentAccess;
  try {
    access = await referenceAccess(reference.module, reference.referenceType, reference.referenceId);
  } catch (err: unknown) {
    console.error('Document reference lookup failed', {
      path,
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    respond(res, 500, { error: 'Failed to verify document access' });
    return;
  }

  if (access.permissions.length > 0) {
    try {
      await requireAllPermissions(req, access.permissions);
    } catch (err: unknown) {
      const status = err instanceof Error && err.message.startsWith('Forbidden') ? 403 : 401;
      respond(res, status, { error: 'Forbidden: read access to the attached record is required', required: access.permissions });
      return;
    }
  }

  const baseUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;

  const response = await fetch(baseUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.v3.raw',
    },
  });

  if (!response.ok) {
    console.error('GitHub download failed', {
      status: response.status,
      requestId: response.headers.get('x-github-request-id'),
    });
    respond(res, 502, { error: 'Failed to fetch document', upstreamStatus: response.status });
    return;
  }

  const arrayBuffer = await response.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString('base64');
  const mimeType = safeDownloadMimeType(response.headers.get('content-type'));

  respond(res, 200, {
    content: base64,
    mimeType,
    fileName,
  });
}
