import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServiceAccount } from 'firebase-admin/app';
import { requirePermission, type AuthResult } from '../lib/auth.js';
import { evaluateRoleAssignment } from '../lib/roles.js';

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

// Role assignment is validated against the Firestore `roles` collection (the
// single source of truth). 'owner' is bootstrap-only; elevated roles need
// 'roles:write'. See api/lib/roles.ts.

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    respond(res, 405, { error: 'Method not allowed' });
    return;
  }

  let auth: AuthResult;
  try {
    auth = await requirePermission(req, 'users:write');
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

  const roleCheck = await evaluateRoleAssignment(body.roleId, auth);
  if (!roleCheck.ok) {
    respond(res, roleCheck.status!, { error: roleCheck.error! });
    return;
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
