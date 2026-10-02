import {
  initializeApp,
  getApps,
  cert,
} from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALL_PERMISSIONS, Permissions } from '../src/constants/permissions';

// ── Helpers ───────────────────────────────────────────────────

function usage(): never {
  console.log(`
Usage:
  npx tsx scripts/bootstrap-admin.ts <email> [--service-account <path>]

Arguments:
  <email>               Email of the user to assign admin role
  --service-account     Path to Firebase Admin SDK service account JSON file

Environment Variables (fallback if --service-account not provided):
  FIREBASE_SERVICE_ACCOUNT          JSON string of service account credentials
  GOOGLE_APPLICATION_CREDENTIALS    Path to service account JSON file (standard GCP)

Examples:
  npx tsx scripts/bootstrap-admin.ts admin@company.com --service-account ./service-account.json
  FIREBASE_SERVICE_ACCOUNT='{...}' npx tsx scripts/bootstrap-admin.ts admin@company.com

  ──────────────────────────────────────────────────────────────────────
  NOT RECOMMENDED FOR RECOVERY. USE scripts/bootstrap-owner.ts INSTEAD.
  ──────────────────────────────────────────────────────────────────────
  This script creates a real role document holding all ${Object.keys(Permissions).length} permissions in
  src/constants/permissions.ts, which is what the application actually
  enforces. It is a genuine, revocable, auditable grant.

  scripts/bootstrap-owner.ts instead sets the roleId=owner custom claim,
  which short-circuits authorization in firestore.rules, the client auth
  store, and AuthorizationService without reading any role document. An
  owner therefore still has full access when the 'roles' collection is
  empty or damaged, which is exactly the situation that makes recovery
  scripts necessary in the first place.

  Prefer owner for break-glass access. Use this script only when you want
  an ordinary, fully-privileged role that an administrator can later edit
  or revoke.
  ──────────────────────────────────────────────────────────────────────
`);
  process.exit(1);
}

function getServiceAccount(): Record<string, string> {
  const saFlagIndex = process.argv.indexOf('--service-account');
  if (saFlagIndex !== -1) {
    const path = process.argv[saFlagIndex + 1];
    if (!path) {
      console.error('Error: --service-account flag requires a file path argument');
      process.exit(1);
    }
    const resolved = resolve(path);
    if (!existsSync(resolved)) {
      console.error(`Error: Service account file not found at: ${resolved}`);
      process.exit(1);
    }
    return JSON.parse(readFileSync(resolved, 'utf-8'));
  }

  const envJson = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (envJson) {
    try {
      return JSON.parse(envJson);
    } catch {
      console.error('Error: FIREBASE_SERVICE_ACCOUNT is not valid JSON');
      process.exit(1);
    }
  }

  const envPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (envPath) {
    if (!existsSync(envPath)) {
      console.error(`Error: GOOGLE_APPLICATION_CREDENTIALS file not found: ${envPath}`);
      process.exit(1);
    }
    return JSON.parse(readFileSync(envPath, 'utf-8'));
  }

  console.error(
    'Error: No service account credentials found.\n' +
    'Provide via --service-account flag, FIREBASE_SERVICE_ACCOUNT env var, or GOOGLE_APPLICATION_CREDENTIALS env var.',
  );
  process.exit(1);
}

// ── Main ──────────────────────────────────────────────────────

async function main() {
  const email = process.argv[2];
  if (!email || email.startsWith('--')) {
    console.error('Error: Please provide a user email as the first argument');
    usage();
  }

  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    usage();
  }

  console.log(`\n🔐  Admin Bootstrap Script\n`);
  console.log(`Target user: ${email}`);

  // Initialize Firebase Admin
  if (!getApps().length) {
    const credentials = getServiceAccount();
    initializeApp({ credential: cert(credentials as Record<string, string>) });
  }

  const auth = getAuth();
  const db = getFirestore();

  // ── Step 1: Validate user exists ────────────────────────────

  console.log(`\n📋  Step 1/3: Validating user exists in Firebase Auth...`);
  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(email);
    console.log(`  ✅  User found: ${userRecord.uid} (${userRecord.email})`);
  } catch (err: unknown) {
    const fbErr = err as { code?: string; message?: string };
    if (fbErr.code === 'auth/user-not-found') {
      console.error(`  ❌  User not found: ${email}`);
      console.error(`      Create the user in Firebase Console before running this script.`);
      process.exit(1);
    }
    console.error(`  ❌  Error looking up user: ${fbErr.message ?? err}`);
    process.exit(1);
  }

  // ── Step 2: Create admin role document (if not exists) ──────

  console.log(`\n📋  Step 2/3: Creating admin role document in Firestore...`);

  const roleRef = db.collection('roles').doc('admin');
  const roleSnap = await roleRef.get();

  if (roleSnap.exists) {
    console.log(`  ℹ️   Role 'admin' already exists — skipping creation (idempotent).`);
    // An existing role may still carry the legacy `permissions: ['*']` grant,
    // which is NOT a member of the enforced vocabulary and therefore grants
    // nothing: hasPerm() compares against a literal list with no wildcard
    // branch. Report it rather than leaving a working-looking role that
    // silently authorises no one.
    const existing = roleSnap.data() as { permissions?: unknown; isActive?: unknown };
    const perms = Array.isArray(existing.permissions) ? existing.permissions : [];
    if (perms.length === 1 && perms[0] === '*') {
      console.error(
        `  ❌  Role 'admin' still has the legacy permissions: ['*'] grant, which grants NOTHING.` +
          `\n      Delete this role document and re-run, or update it with the real permission list.`,
      );
      process.exit(1);
    }
    // A role written before `isActive` was made part of the creation contract
    // grants its permissions (the grant path is opt-out) but cannot be handed
    // to anyone (the assignment path is strict), so an administrator picking it
    // in the UI gets "Cannot assign an inactive role". Report it and name the
    // remediation rather than leaving a role that looks assignable and is not.
    if (existing.isActive !== true) {
      console.error(
        `  ❌  Role 'admin' has no isActive: true, so /api/users/create and /api/users/update-role` +
          `\n      will refuse to assign it ("Cannot assign an inactive role"). Its permissions` +
          `\n      still work for current holders, so this is easy to miss.` +
          `\n      Fix: node --experimental-strip-types scripts/backfill-role-isactive.ts --dry-run` +
          `\n      then re-run without --dry-run.`,
      );
      process.exit(1);
    }
  } else {
    // Expanded from the real constant rather than the literal ['*'] this used
    // to write. ['*'] is not a member of the enforced vocabulary, so the role
    // looked like a full-access administrator while authorising nothing — a
    // silent lockout that is very hard to diagnose from the UI.
    await roleRef.set({
      name: 'Administrator',
      permissions: ALL_PERMISSIONS,
      description: 'Full system access',
      isSystem: true,
      // `api/_lib/roles.ts:isRoleAssignable()` requires `isActive === true` for
      // ASSIGNMENT, while `permissionList()` grants on the opt-out
      // `isActive === false`. A role without the flag therefore grants its
      // permissions to whoever already holds it yet is refused by
      // /api/users/create and /api/users/update-role with
      // "Cannot assign an inactive role". Write it explicitly.
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log(`  ✅  Role 'admin' created with all ${ALL_PERMISSIONS.length} permissions.`);
  }

  // ── Step 3: Assign admin custom claim ───────────────────────

  console.log(`\n📋  Step 3/3: Assigning admin custom claim...`);

  const existingClaims = userRecord.customClaims ?? {};
  if (existingClaims.roleId === 'admin') {
    console.log(`  ℹ️   User already has roleId=admin — skipping assignment (idempotent).`);
  } else {
    await auth.setCustomUserClaims(userRecord.uid, {
      ...existingClaims,
      roleId: 'admin',
    });
    console.log(`  ✅  Custom claim 'roleId: admin' assigned to ${email}`);
  }

  // ── Verification ────────────────────────────────────────────

  console.log(`\n📋  Verifying claim was applied...`);
  const updatedUser = await auth.getUser(userRecord.uid);
  const claim = updatedUser.customClaims?.roleId;
  if (claim === 'admin') {
    console.log(`  ✅  Verified: roleId = ${claim}`);
  } else {
    console.error(`  ❌  Verification failed. Expected 'admin', got: ${claim}`);
    process.exit(1);
  }

  console.log(`\n🎉  Bootstrap complete! User ${email} is now an admin.`);
  console.log(`\n➡️  Next steps:`);
  console.log(`     1. Login as ${email} at your app URL`);
  console.log(`     2. Verify permissions work (you should see all modules)`);
  console.log(`     3. Create additional roles and users via the UI\n`);
}

main().catch((err) => {
  console.error(`\n❌  Bootstrap failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
