import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireAllPermissions, requirePermission } from '../_lib/auth.js';
import { parseDocumentPath } from '../_lib/document-path.js';
import { resolveDocumentAccess, type DocumentAccess } from '../_lib/document-access.js';

interface DeleteBody {
  repositoryPath: string;
}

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

async function referenceAccess(module: string, referenceType: string, referenceId: string): Promise<DocumentAccess> {
  const { getFirestore } = await import('firebase-admin/firestore');
  return resolveDocumentAccess(getFirestore(), module, referenceType, referenceId);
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

  let body: DeleteBody;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  const { repositoryPath } = body;

  if (!repositoryPath) {
    respond(res, 400, { error: 'Missing required field' });
    return;
  }

  const reference = parseDocumentPath(repositoryPath);
  if (!reference) {
    respond(res, 400, { error: 'Invalid path' });
    return;
  }

  let access: DocumentAccess;
  try {
    access = await referenceAccess(reference.module, reference.referenceType, reference.referenceId);
  } catch (err: unknown) {
    console.error('Document reference lookup failed', {
      path: repositoryPath,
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

  const baseUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${repositoryPath}`;

  const getResponse = await fetch(baseUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
  });

  if (!getResponse.ok) {
    if (getResponse.status === 404) {
      respond(res, 200, { success: true });
      return;
    }
    console.error('GitHub delete lookup failed', {
      status: getResponse.status,
      requestId: getResponse.headers.get('x-github-request-id'),
    });
    respond(res, 502, { error: 'Failed to delete document', upstreamStatus: getResponse.status });
    return;
  }

  const fileData: { sha: string } = await getResponse.json();

  const deleteResponse = await fetch(baseUrl, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify({
      message: `Delete ${repositoryPath}`,
      sha: fileData.sha,
      branch: 'main',
    }),
  });

  if (!deleteResponse.ok) {
    console.error('GitHub delete failed', {
      status: deleteResponse.status,
      requestId: deleteResponse.headers.get('x-github-request-id'),
    });
    respond(res, 502, { error: 'Failed to delete document', upstreamStatus: deleteResponse.status });
    return;
  }

  respond(res, 200, { success: true });
}
