import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';
import { requirePermission } from '../lib/auth.js';

function respond(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

const SAFE_PATH_REGEX = /^[a-zA-Z0-9_/.-]{1,500}$/;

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

  if (!path || !fileName) {
    respond(res, 400, { error: 'Missing required parameter' });
    return;
  }

  const hasControlChars = [...fileName].some((ch) => ch.charCodeAt(0) < 0x20);
  if (hasControlChars || !SAFE_FILENAME_REGEX.test(fileName)) {
    respond(res, 400, { error: 'Invalid file name' });
    return;
  }

  if (!SAFE_PATH_REGEX.test(path)) {
    respond(res, 400, { error: 'Invalid path' });
    return;
  }

  if (path.includes('..')) {
    respond(res, 400, { error: 'Invalid path' });
    return;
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
  const mimeType = response.headers.get('content-type') ?? 'application/octet-stream';

  respond(res, 200, {
    content: base64,
    mimeType,
    fileName,
  });
}
