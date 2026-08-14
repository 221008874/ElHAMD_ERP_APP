import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServiceAccount } from 'firebase-admin/app';
import { requirePermission } from '../lib/auth.js';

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

// 'owner' is intentionally NOT assignable here — it can only be granted via the
// Admin SDK bootstrap script (scripts/bootstrap-owner.ts). Assigning 'admin'
// requires the elevated 'roles:write' permission.
const ALLOWED_ROLES = ['admin', 'manager', 'operator', 'viewer'];
const ELEVATED_ROLES = ['admin'];

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    await requirePermission(req, 'users:write');
  } catch (err: unknown) {
    const status = err instanceof Error && err.message.startsWith('Forbidden') ? 403 : 401;
    respond(res, status, { error: 'Unauthorized' });
    return;
  }

  const serviceAccountEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!serviceAccountEnv) {
    respond(res, 500, { error: 'Server configuration error' });
    return;
  }

  let body: {
    email: string; password: string; displayName: string; roleId: string; phone?: string;
  };
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    respond(res, 400, { error: 'Invalid JSON body' });
    return;
  }

  if (!body.email || !body.password || !body.displayName || !body.roleId) {
    respond(res, 400, { error: 'Missing required fields' });
    return;
  }

  if (!ALLOWED_ROLES.includes(body.roleId)) {
    respond(res, 400, { error: 'Invalid role' });
    return;
  }

  if (ELEVATED_ROLES.includes(body.roleId)) {
    try {
      await requirePermission(req, 'roles:write');
    } catch {
      respond(res, 403, { error: 'Insufficient permissions to assign this role' });
      return;
    }
  }

  if (body.password.length < 8) {
    respond(res, 400, { error: 'Password must be at least 8 characters' });
    return;
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(body.email)) {
    respond(res, 400, { error: 'Invalid email format' });
    return;
  }

  try {
    const { initializeApp, getApps, cert } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const { getFirestore } = await import('firebase-admin/firestore');

    if (!getApps().length) {
      const sa = JSON.parse(serviceAccountEnv);
      initializeApp({ credential: cert(sa as ServiceAccount), projectId: sa.project_id });
    }

    const userRecord = await getAuth().createUser({
      email: body.email,
      password: body.password,
      displayName: body.displayName,
    });

    await getAuth().setCustomUserClaims(userRecord.uid, { roleId: body.roleId });

    const db = getFirestore();
    await db.collection('users').doc(userRecord.uid).set({
      firebaseUid: userRecord.uid,
      email: body.email,
      displayName: body.displayName,
      roleId: body.roleId,
      phone: body.phone ?? '',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });

    respond(res, 201, { uid: userRecord.uid, email: body.email });
  } catch {
    respond(res, 500, { error: 'Failed to create user' });
  }
}
