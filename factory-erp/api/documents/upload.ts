import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyAuth } from '../lib/auth';

interface UploadBody {
  fileName: string;
  mimeType: string;
  content: string;
  module: string;
  referenceType: string;
  referenceId: string;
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

  let body: UploadBody;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  const { fileName, mimeType, content, module, referenceType, referenceId } = body;

  if (!fileName || !mimeType || !content || !module || !referenceType || !referenceId) {
    respond(res, 400, { error: 'Missing required fields: fileName, mimeType, content, module, referenceType, referenceId' });
    return;
  }

  const timestamp = Date.now();
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const repositoryPath = `${module}/${referenceType}/${referenceId}/${timestamp}-${safeName}`;

  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${repositoryPath}`;

  const githubResponse = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
    },
    body: JSON.stringify({
      message: `Upload ${fileName} to ${module}/${referenceType}`,
      content,
      branch: 'main',
    }),
  });

  if (!githubResponse.ok) {
    const errText = await githubResponse.text();
    respond(res, githubResponse.status, { error: `GitHub API error: ${errText}` });
    return;
  }

  const githubData: { content?: { download_url?: string } } = await githubResponse.json();

  respond(res, 201, {
    url: githubData.content?.download_url ?? `https://raw.githubusercontent.com/${owner}/${repo}/main/${repositoryPath}`,
    repositoryPath,
  });
}
