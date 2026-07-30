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

export interface AuthResult {
  uid: string;
  roleId?: string;
}

export async function verifyAuth(req: IncomingMessage): Promise<AuthResult> {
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
  return { uid: decoded.uid, roleId: decoded.roleId as string | undefined };
}

export async function requirePermission(req: IncomingMessage, permission: string): Promise<AuthResult> {
  const auth = await verifyAuth(req);

  if (auth.roleId === 'owner') return auth;

  if (!auth.roleId) {
    throw new Error('Forbidden: no role assigned');
  }

  const { getFirestore } = await import('firebase-admin/firestore');
  const db = getFirestore();
  const roleDoc = await db.collection('roles').doc(auth.roleId).get();
  const roleData = roleDoc.data();

  if (!roleDoc.exists || !roleData?.permissions?.includes(permission)) {
    throw new Error('Forbidden: insufficient permissions');
  }

  return auth;
}
