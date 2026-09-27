import type { IncomingMessage } from 'node:http';
import type { ServiceAccount } from 'firebase-admin/app';
import { roleGrants } from './roles.js';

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
    initializeApp({ credential: cert(serviceAccount as ServiceAccount) });
  }

  const decoded = await getAuth().verifyIdToken(token);
  return { uid: decoded.uid, roleId: decoded.roleId as string | undefined };
}

export async function requirePermission(req: IncomingMessage, permission: string): Promise<AuthResult> {
  const auth = await verifyAuth(req);

  if (!(await roleGrants(auth.roleId, permission))) {
    throw new Error('Forbidden: insufficient permissions');
  }

  return auth;
}

export async function requireAllPermissions(
  req: IncomingMessage,
  permissions: readonly string[],
): Promise<AuthResult> {
  const auth = await verifyAuth(req);

  for (const permission of permissions) {
    if (!(await roleGrants(auth.roleId, permission))) {
      throw new Error('Forbidden: insufficient permissions');
    }
  }

  return auth;
}
