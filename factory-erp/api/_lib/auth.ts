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

  const auth = { uid: decoded.uid, roleId: decoded.roleId as string | undefined };

  await assertUserIsActive(auth.uid);

  return auth;
}

/**
 * Offboarding gate.
 *
 * A Firebase ID token stays valid for up to an hour after it is issued, and
 * `verifyIdToken` is called without `checkRevoked`, so a disabled or soft-deleted
 * user kept full API access for that whole window: authorization here is
 * 100% claim-based and the `users` document was never consulted. That also made
 * this endpoint disagree with api/_lib/notifications.ts, which already honoured
 * `isActive` / `deletedAt` when resolving recipients.
 *
 * The same rule is applied here so both subsystems agree. A missing `users`
 * document is treated as inactive (fail closed) -- an Auth identity with no
 * application record has nothing the application can show or revoke.
 */
async function assertUserIsActive(uid: string): Promise<void> {
  const { getFirestore } = await import('firebase-admin/firestore');
  const snapshot = await getFirestore().collection('users').doc(uid).get();

  if (!snapshot.exists) {
    throw new Error('Account is not provisioned');
  }

  const data = (snapshot.data() ?? {}) as Record<string, unknown>;
  if (data.isActive !== true) {
    throw new Error('Account is inactive');
  }
  if (data.deletedAt !== null && data.deletedAt !== undefined) {
    throw new Error('Account is deleted');
  }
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
