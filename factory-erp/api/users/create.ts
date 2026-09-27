import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServiceAccount } from 'firebase-admin/app';
import { requirePermission, type AuthResult } from '../_lib/auth.js';
import { evaluateRoleAssignment } from '../_lib/roles.js';
import { createAuditRef, writeAuditInTransaction } from '../_lib/audit.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';

interface AdminAuth {
  createUser: (args: { email: string; password: string; displayName: string }) => Promise<{ uid: string }>;
  getUserByEmail: (email: string) => Promise<{ uid: string }>;
  setCustomUserClaims: (uid: string, claims: object) => Promise<void>;
  deleteUser: (uid: string) => Promise<void>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[\d\s()-]{6,32}$/;
const MAX_PHONE_LENGTH = 32;
const MAX_DISPLAY_NAME_LENGTH = 120;

function isEmailAlreadyExists(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === 'auth/email-already-exists' || code === 'auth/user-already-exists';
}

function validatePhone(phone: unknown): string | null {
  if (phone === undefined || phone === null || phone === '') return null;
  if (typeof phone !== 'string') return 'Invalid phone format';
  const trimmed = phone.trim();
  if (trimmed.length > MAX_PHONE_LENGTH) return `Phone must be at most ${MAX_PHONE_LENGTH} characters`;
  if (!PHONE_REGEX.test(trimmed)) return 'Invalid phone format';
  return null;
}

// Role assignment is validated against the Firestore `roles` collection (the
// single source of truth). 'owner' is bootstrap-only, and assigning ANY role
// requires 'roles:write'. See api/_lib/roles.ts.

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

  const parsed = await readJsonBody(req, res);
  if (!parsed) return;
  const body = parsed as {
    email: string; password: string; displayName: string; roleId: string; phone?: string;
  };

  if (!body.email || !body.password || !body.displayName || !body.roleId) {
    respond(res, 400, { error: 'Missing required fields' });
    return;
  }

  if (typeof body.email !== 'string' || typeof body.password !== 'string'
    || typeof body.displayName !== 'string' || typeof body.roleId !== 'string') {
    respond(res, 400, { error: 'Invalid field types' });
    return;
  }

  if (body.displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    respond(res, 400, { error: `Display name must be at most ${MAX_DISPLAY_NAME_LENGTH} characters` });
    return;
  }

  const phoneError = validatePhone(body.phone);
  if (phoneError) {
    respond(res, 400, { error: phoneError });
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

  if (!EMAIL_REGEX.test(body.email)) {
    respond(res, 400, { error: 'Invalid email format' });
    return;
  }

  let adminAuth: AdminAuth | null = null;
  let createdUid: string | null = null;

  try {
    const { initializeApp, getApps, cert } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const { getFirestore, FieldValue } = await import('firebase-admin/firestore');

    if (!getApps().length) {
      const sa = JSON.parse(serviceAccountEnv);
      initializeApp({ credential: cert(sa as ServiceAccount), projectId: sa.project_id });
    }

    adminAuth = getAuth() as unknown as AdminAuth;

    // Idempotency: a retry after a transient failure (auth account created but
    // the Firestore write never landed) must not stop at
    // "email-already-exists" and leave the account orphaned. The existing
    // account is adopted and the rest of the flow (claim + document + audit)
    // re-runs, converging on the same state.
    let uid: string;
    try {
      const userRecord = await adminAuth.createUser({
        email: body.email,
        password: body.password,
        displayName: body.displayName,
      });
      uid = userRecord.uid;
      createdUid = uid;
    } catch (err: unknown) {
      if (!isEmailAlreadyExists(err)) throw err;
      const existing = await adminAuth.getUserByEmail(body.email);
      uid = existing.uid;
    }

    await adminAuth.setCustomUserClaims(uid, { roleId: body.roleId });

    const db = getFirestore();
    await db.runTransaction(async (transaction) => {
      const userRef = db.collection('users').doc(uid);
      const existing = await transaction.get(userRef);
      const existingData = (existing.data() ?? {}) as Record<string, unknown>;
      transaction.set(
        userRef,
        {
          firebaseUid: uid,
          email: body.email,
          displayName: body.displayName,
          roleId: body.roleId,
          phone: body.phone ?? '',
          isActive: true,
          createdBy: auth.uid,
          updatedBy: auth.uid,
          createdAt: existing.exists ? existingData.createdAt : FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          deletedAt: null,
        },
        { merge: true },
      );
      writeAuditInTransaction(transaction, createAuditRef(), {
        action: 'USER_CREATED',
        resource: 'users',
        resourceId: uid,
        userId: auth.uid,
        details: {
          roleId: body.roleId,
          adoptedExistingAuthAccount: createdUid === null,
        },
      });
    });

    respond(res, 201, {
      uid,
      email: body.email,
      adoptedExistingAuthAccount: createdUid === null,
    });
  } catch (err) {
    // An auth account carrying a live role claim but no user document is the
    // worst outcome: the token grants access the application can neither show
    // nor revoke. Undo the identity created by THIS request (an adopted
    // pre-existing account is left alone), then report the real failure so the
    // caller can retry -- the retry adopts whatever survived.
    await rollbackAuthUser(adminAuth, createdUid);
    respond(res, 500, { error: 'Failed to create user', detail: errorMessage(err) });
  }
}

async function rollbackAuthUser(adminAuth: AdminAuth | null, uid: string | null): Promise<void> {
  if (!adminAuth || !uid) return;
  try {
    await adminAuth.setCustomUserClaims(uid, {});
  } catch {
    /* best effort: the delete below is the authoritative cleanup */
  }
  try {
    await adminAuth.deleteUser(uid);
  } catch {
    /* best effort: a surviving account is adopted by the next retry */
  }
}
