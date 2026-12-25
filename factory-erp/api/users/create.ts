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

  // A whitespace-only name passes the truthiness check above, and the client
  // schema validates the trimmed value - but this endpoint is callable
  // directly, so it must enforce the same rule itself.
  const displayName = body.displayName.trim();
  if (displayName.length === 0) {
    respond(res, 400, { error: 'Display name is required' });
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
  // An ADOPTED orphan is an Auth identity this request did not create, so it
  // must never be deleted -- but it must not keep the role claim written
  // below either. See the catch block.
  let adoptedOrphanUid: string | null = null;

  try {
    const { initializeApp, getApps, cert } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const { getFirestore, FieldValue } = await import('firebase-admin/firestore');

    if (!getApps().length) {
      const sa = JSON.parse(serviceAccountEnv);
      initializeApp({ credential: cert(sa as ServiceAccount), projectId: sa.project_id });
    }

    adminAuth = getAuth() as unknown as AdminAuth;

    // Adoption is a narrow recovery path, NOT a way to claim an existing
    // account. It is permitted only when the Auth account exists AND the
    // `users` document is a verified ORPHAN -- i.e. this exact request created
    // the Auth identity but the Firestore write never landed. Anything else
    // (a real user, a soft-deleted user, a disabled user) is refused, so a
    // caller can never resurrect an offboarded account or re-role it.
    let uid: string;
    let adoptedOrphan = false;
    try {
      const userRecord = await adminAuth.createUser({
        email: body.email,
        password: body.password,
        displayName,
      });
      uid = userRecord.uid;
      createdUid = uid;
    } catch (err: unknown) {
      if (!isEmailAlreadyExists(err)) throw err;
      const existing = await adminAuth.getUserByEmail(body.email);
      uid = existing.uid;

      const { getFirestore: getDb } = await import('firebase-admin/firestore');
      const probeDb = getDb();
      const existingUserDoc = await probeDb.collection('users').doc(uid).get();
      if (existingUserDoc.exists) {
        const prior = (existingUserDoc.data() ?? {}) as Record<string, unknown>;
        const isRetryOfSameRequest =
          prior.email === body.email
          && prior.roleId === body.roleId
          && prior.isActive === true
          && (prior.deletedAt === null || prior.deletedAt === undefined);
        if (!isRetryOfSameRequest) {
          respond(res, 409, {
            error: 'This email belongs to an existing account. Use the update or reactivation flow instead.',
          });
          return;
        }
        // Exact retry of a request that already completed: converge, do not
        // re-apply a role or re-enable anything.
        respond(res, 200, { uid, email: body.email, adoptedExistingAuthAccount: false });
        return;
      }
      adoptedOrphan = true;
      adoptedOrphanUid = uid;
    }

    await adminAuth.setCustomUserClaims(uid, { roleId: body.roleId });

    const db = getFirestore();
    let previousRoleId: string | null = null;
    await db.runTransaction(async (transaction) => {
      const userRef = db.collection('users').doc(uid);
      const existing = await transaction.get(userRef);
      const existingData = (existing.data() ?? {}) as Record<string, unknown>;
      if (existing.exists) {
        previousRoleId = typeof existingData.roleId === 'string' ? existingData.roleId : null;
      }
      transaction.set(
        userRef,
        {
          firebaseUid: uid,
          email: body.email,
          displayName,
          roleId: body.roleId,
          // validatePhone trims before checking, so storing the raw value would
          // persist padding the validation never saw.
          phone: (body.phone ?? '').trim(),
          isActive: true,
          createdBy: existingData.createdBy ?? auth.uid,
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
          previousRoleId,
          adoptedExistingAuthAccount: adoptedOrphan,
        },
      });
    });

    respond(res, 201, {
      uid,
      email: body.email,
      adoptedExistingAuthAccount: adoptedOrphan,
    });
  } catch (err) {
    // An auth account carrying a live role claim but no user document is the
    // worst outcome: the token grants access the application can neither show
    // nor revoke. Undo the identity created by THIS request -- but only if
    // this request still owns it. A concurrent request may have adopted the
    // same uid and already committed a live user document; deleting the Auth
    // account underneath it would leave that document pointing at a dead
    // identity. Ownership is decided by the `users` document's createdBy.
    //
    // An ADOPTED orphan takes the other branch. `createdUid` is null there, so
    // the delete below was skipped entirely and the identity kept the claim
    // written at L163 -- the exact worst outcome above, left in place by
    // construction. It cannot be deleted (this request never created it, and a
    // concurrent request may be mid-adoption), so the claim is cleared
    // instead: roleId() then resolves to null, which every permission helper
    // in firestore.rules treats as "no permissions", and the identity is also
    // unreachable through the API because assertUserIsActive() requires a
    // provisioned `users` document. This is the fail-closed direction.
    if (adoptedOrphanUid) {
      await clearAuthClaims(adminAuth, adoptedOrphanUid);
    }
    await rollbackAuthUser(adminAuth, createdUid, auth.uid);
    respond(res, 500, { error: 'Failed to create user', detail: errorMessage(err) });
  }
}

/**
 * Strip every custom claim from an identity this request does not own.
 *
 * Best effort by design: once the claim clears, `roleId()` is null and the
 * caller holds no permissions, so a failure here leaves an identity that is
 * already unable to reach Firestore. Never propagates -- it runs from the
 * error path, where a second throw would replace the real diagnostic.
 */
async function clearAuthClaims(adminAuth: AdminAuth | null, uid: string): Promise<void> {
  if (!adminAuth) return;
  try {
    await adminAuth.setCustomUserClaims(uid, {});
  } catch {
    // Intentionally swallowed; see the doc comment.
  }
}

async function rollbackAuthUser(
  adminAuth: AdminAuth | null,
  uid: string | null,
  requesterUid: string,
): Promise<void> {
  if (!adminAuth || !uid) return;

  // Refuse to delete an identity that now belongs to somebody else.
  try {
    const { getFirestore } = await import('firebase-admin/firestore');
    const owner = await getFirestore().collection('users').doc(uid).get();
    if (owner.exists) {
      const createdBy = (owner.data() ?? {}).createdBy;
      if (createdBy !== requesterUid) return;
    }
  } catch {
    // If ownership cannot be established, do not delete. Failing closed here
    // leaves at worst an orphaned Auth account, which the next create adopts;
    // deleting risks destroying a live, role-bearing account.
    return;
  }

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
