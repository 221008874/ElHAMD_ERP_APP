import type { IncomingMessage } from 'node:http';

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function getAuthToken(req: IncomingMessage): string | null {
  const header = req.headers['authorization'] ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

export async function verifyAuth(req: IncomingMessage): Promise<{ uid: string }> {
  const token = getAuthToken(req);
  if (!token) {
    throw new Error('Missing Authorization header');
  }

  const serviceAccountEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountEnv) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT not configured');
  }

  let serviceAccount: Record<string, string>;
  try {
    serviceAccount = JSON.parse(serviceAccountEnv);
  } catch {
    throw new Error('Invalid FIREBASE_SERVICE_ACCOUNT format');
  }

  const { initializeApp, getApps, cert } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');

  if (!getApps().length) {
    initializeApp({ credential: cert(serviceAccount as any) });
  }

  const decoded = await getAuth().verifyIdToken(token);
  return { uid: decoded.uid };
}
