import type { IncomingMessage, ServerResponse } from 'node:http';
import { URL } from 'node:url';
import { verifyAuth } from '../lib/auth';

function respond(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    await verifyAuth(req);
  } catch (err: unknown) {
    respond(res, 401, { error: err instanceof Error ? err.message : 'Unauthorized' });
    return;
  }

  const token = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;

  if (!token || !owner || !repo) {
    respond(res, 500, { error: 'GitHub credentials not configured' });
    return;
  }

  const urlObj = new URL(req.url ?? '', `http://${req.headers.host ?? 'localhost'}`);
  const path = urlObj.searchParams.get('path');
  const fileName = urlObj.searchParams.get('name') ?? 'document';

  if (!path) {
    respond(res, 400, { error: 'Missing required query parameter: path' });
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
    const errText = await response.text();
    respond(res, response.status, { error: `GitHub API error: ${errText}` });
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
