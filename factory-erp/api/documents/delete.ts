import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyAuth } from '../lib/auth';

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

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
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

  let body: DeleteBody;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  const { repositoryPath } = body;

  if (!repositoryPath) {
    respond(res, 400, { error: 'Missing required field: repositoryPath' });
    return;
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
      respond(res, 200, { success: true, note: 'File not found on GitHub, removing reference' });
      return;
    }
    const errText = await getResponse.text();
    respond(res, getResponse.status, { error: `GitHub API error: ${errText}` });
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
    const errText = await deleteResponse.text();
    respond(res, deleteResponse.status, { error: `GitHub API error: ${errText}` });
    return;
  }

  respond(res, 200, { success: true });
}
