import type { IncomingMessage, ServerResponse } from 'node:http';
import { requirePermission } from '../lib/auth.js';

interface UploadBody {
  fileName: string;
  mimeType: string;
  content: string;
  module: string;
  referenceType: string;
  referenceId: string;
}

const MAX_FILE_SIZE_MB = 10;
const MAX_BASE64_LENGTH = MAX_FILE_SIZE_MB * 1024 * 1024 * 1.37;

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
  'application/pdf',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv',
  'application/zip',
]);

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_MODULE_REGEX = /^[a-z_]{1,50}$/;
const SAFE_REF_TYPE_REGEX = /^[a-z_]{1,50}$/;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function respond(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    await requirePermission(req, 'documents:write');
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

  let body: UploadBody;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  const { fileName, mimeType, content, module, referenceType, referenceId } = body;

  if (!fileName || !mimeType || !content || !module || !referenceType || !referenceId) {
    respond(res, 400, { error: 'Missing required fields' });
    return;
  }

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    respond(res, 400, { error: 'File type not allowed' });
    return;
  }

  if (content.length > MAX_BASE64_LENGTH) {
    respond(res, 400, { error: `File too large. Max ${MAX_FILE_SIZE_MB}MB` });
    return;
  }

  if (!SAFE_ID_REGEX.test(referenceId)) {
    respond(res, 400, { error: 'Invalid reference ID' });
    return;
  }

  if (!SAFE_MODULE_REGEX.test(module)) {
    respond(res, 400, { error: 'Invalid module name' });
    return;
  }

  if (!SAFE_REF_TYPE_REGEX.test(referenceType)) {
    respond(res, 400, { error: 'Invalid reference type' });
    return;
  }

  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
  const repositoryPath = `${module}/${referenceType}/${referenceId}/${Date.now()}-${safeName}`;

  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${repositoryPath}`;

  const githubResponse = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify({
      message: `Upload ${safeName} to ${module}/${referenceType}`,
      content,
      branch: 'main',
    }),
  });

  if (!githubResponse.ok) {
    respond(res, 502, { error: 'File upload failed' });
    return;
  }

  await githubResponse.json();

  respond(res, 201, {
    repositoryPath,
  });
}
