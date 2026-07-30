import {
  initializeApp,
  getApps,
  cert,
  applicationDefault,
} from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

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
  const projectId = process.env.FIREBASE_PROJECT_ID ?? 'elhamd-erp-b755a';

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
  } else {
    await roleRef.set({
      name: 'Administrator',
      permissions: ['*'],
      description: 'Full system access',
      isSystem: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log(`  ✅  Role 'admin' created successfully.`);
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
