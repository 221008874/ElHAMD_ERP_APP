import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServiceAccount } from 'firebase-admin/app';
import { requirePermission, type AuthResult } from '../_lib/auth.js';
import { evaluateRoleAssignment } from '../_lib/roles.js';
import { createAuditRef, writeAuditInTransaction } from '../_lib/audit.js';
import { respond, errorMessage, readJsonBody } from '../_lib/http.js';

const USER_NOT_FOUND = 'USER_NOT_FOUND';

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
    // Reading the user document to be changed is part of the operation, so a
    // role rewrite requires the read permission as well as the write one:
    // `users:write` alone must not be enough to re-role any account in the
    // system.
    await requirePermission(req, 'users:read');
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
  const body = parsed as { uid: string; roleId: string };

  if (!body.uid || !body.roleId) {
    respond(res, 400, { error: 'Missing required fields' });
    return;
  }

  if (typeof body.uid !== 'string' || typeof body.roleId !== 'string') {
    respond(res, 400, { error: 'Invalid field types' });
    return;
  }

  // `body.uid` is the EXISTING user being re-roled, so it must be passed as the
  // self-assignment target. Without it `evaluateRoleAssignment` could not compare
  // the target against `auth.uid` and its self-assignment guard was unreachable on
  // the only path where a target user exists - which is precisely the case the
  // guard's own comment says it closes. (`api/users/create.ts` is correctly
  // argument-less: it creates a new user, so there is no existing target.)
  const roleCheck = await evaluateRoleAssignment(body.roleId, auth, body.uid);
  if (!roleCheck.ok) {
    respond(res, roleCheck.status!, { error: roleCheck.error! });
    return;
  }

  try {
    const { initializeApp, getApps, cert } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const { getFirestore, FieldValue } = await import('firebase-admin/firestore');

    if (!getApps().length) {
      const sa = JSON.parse(serviceAccountEnv);
      initializeApp({ credential: cert(sa as ServiceAccount), projectId: sa.project_id });
    }

    const db = getFirestore();
    const userRef = db.collection('users').doc(body.uid);

    // Read first: writing a claim for a user that has no document would create
    // an account the application can never list, deactivate or revoke.
    const current = await db.collection('users').doc(body.uid).get();
    if (!current.exists) {
      respond(res, 404, { error: `User ${body.uid} not found`, code: USER_NOT_FOUND });
      return;
    }

    // Offboarding floor, the role-change half of it.
    //
    // `UsersService` refuses to deactivate or soft-delete the LAST active owner
    // because `owner` is bootstrap-only and cannot be re-granted from the
    // application. A demotion removes that account just as surely - and the
    // subset rule in `evaluateRoleAssignment` does not stop it, because it
    // checks only the role being ASSIGNED, never the target's current one. A
    // delegated role manager could therefore demote the last owner to an
    // ordinary role. This endpoint is the only path that can change `roleId`
    // (`firestore.rules` freezes it on every client write), so the guard
    // belongs here.
    //
    // Same READ-then-WRITE limitation as the client-side floor: the count is a
    // query, and Firestore transactions cannot run queries, so two concurrent
    // demotions could both pass. Documented rather than papered over.
    const currentData = (current.data() ?? {}) as Record<string, unknown>;
    const targetIsActiveOwner = currentData.roleId === 'owner'
      && currentData.isActive === true
      && currentData.deletedAt == null;
    if (targetIsActiveOwner && body.roleId !== 'owner') {
      const owners = await db.collection('users').where('roleId', '==', 'owner').get();
      const remainingOwners = owners.docs.filter((docSnapshot) => {
        if (docSnapshot.id === body.uid) return false;
        const data = (docSnapshot.data() ?? {}) as Record<string, unknown>;
        return data.isActive === true && data.deletedAt == null;
      }).length;
      if (remainingOwners === 0) {
        respond(res, 409, {
          error: 'This change would remove the last active owner account, which cannot be recovered '
            + 'from the application. Promote or activate a second owner first.',
        });
        return;
      }
    }

    // Claim first, document second. The custom claim is what the API and
    // firestore.rules enforce, so writing it first keeps the failure mode
    // fail-closed: if the document write below fails, the API already denies
    // the new (or no longer the old) role and the UI merely shows stale data.
    // A retry of the same request converges.
    await getAuth().setCustomUserClaims(body.uid, { roleId: body.roleId });

    await db.runTransaction(async (transaction) => {
      // Re-read inside the transaction so the audit records the role that was
      // actually replaced, and so a concurrent offboarding is observed.
      const fresh = await transaction.get(userRef);
      if (!fresh.exists) {
        const err = new Error(`User ${body.uid} disappeared during the role update`);
        (err as { code?: string }).code = USER_NOT_FOUND;
        throw err;
      }
      const previousRoleId = ((fresh.data() ?? {}) as Record<string, unknown>).roleId ?? null;

      transaction.update(userRef, {
        roleId: body.roleId,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: auth.uid,
      });
      writeAuditInTransaction(transaction, createAuditRef(), {
        action: 'USER_ROLE_UPDATED',
        resource: 'users',
        resourceId: body.uid,
        userId: auth.uid,
        details: {
          previousRoleId: previousRoleId as string | null,
          roleId: body.roleId,
        },
      });
    });

    respond(res, 200, { success: true, roleId: body.roleId });
  } catch (err) {
    // A document that vanished mid-transaction is a 404, not a server fault:
    // reporting 500 for it told the operator the system was broken when the
    // account had simply been removed.
    const code = (err as { code?: string } | null)?.code;
    if (code === USER_NOT_FOUND) {
      respond(res, 404, { error: `User ${body.uid} not found`, code: USER_NOT_FOUND, detail: errorMessage(err) });
      return;
    }
    respond(res, 500, { error: 'Failed to update role', detail: errorMessage(err) });
  }
}
