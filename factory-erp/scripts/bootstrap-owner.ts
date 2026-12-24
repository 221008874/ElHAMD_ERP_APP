import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// ── CLI Argument Parsing ──────────────────────────────────────

function getArg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function usage(): never {
  console.log(`
Usage:
  npx tsx scripts/bootstrap-owner.ts --name <name> --email <email> --password <password> [options]

Required:
  --name                Display name for the owner user
  --email               Email address for the owner user
  --password            Password for the owner user
  --service-account     Path to Firebase Admin SDK service account JSON file
                        (or set FIREBASE_SERVICE_ACCOUNT or GOOGLE_APPLICATION_CREDENTIALS)

Options:
  --force               Allow creating a second owner (use with caution)
  --help, -h            Show this help

Environment Variables (fallback if --service-account not provided):
  FIREBASE_SERVICE_ACCOUNT          JSON string of service account credentials
  GOOGLE_APPLICATION_CREDENTIALS    Path to service account JSON file (standard GCP)

Examples:
  npx tsx scripts/bootstrap-owner.ts --name "Founder" --email owner@company.com --password s3cret --service-account ./service-account.json
  FIREBASE_SERVICE_ACCOUNT='{...}' npx tsx scripts/bootstrap-owner.ts --name "Founder" --email owner@company.com --password s3cret
`);
  process.exit(1);
}

// ── Helpers ───────────────────────────────────────────────────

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
  const name = getArg('name');
  const email = getArg('email');
  const password = getArg('password');
  const force = hasFlag('force');

  if (!name || !email || !password) {
    console.error('Error: --name, --email, and --password are required');
    usage();
  }

  if (hasFlag('help') || hasFlag('h')) {
    usage();
  }

  console.log(`\n==  Owner Bootstrap Script  ==\n`);
  console.log(`Name:     ${name}`);
  console.log(`Email:    ${email}`);
  console.log(`Password: ${'*'.repeat(password.length)}`);
  console.log(`Force:    ${force ? 'yes' : 'no'}`);

  // Initialize Firebase Admin
  if (!getApps().length) {
    const credentials = getServiceAccount();
    initializeApp({ credential: cert(credentials) });
  }

  const auth = getAuth();
  const db = getFirestore();

  // ── Step 1: Check for existing owner ────────────────────────

  console.log(`\n[Step 1/5] Checking for existing owner...`);

  const existingOwners = await db.collection('users').where('roleId', '==', 'owner').get();

  if (!existingOwners.empty) {
    const existingOwner = existingOwners.docs[0];
    const ownerData = existingOwner.data() as { email?: string; displayName?: string };

    if (ownerData.email !== email) {
      const msg = `[FAIL] Owner already exists: ${ownerData.email ?? 'unknown'} (${ownerData.displayName ?? 'unknown'})`;
      console.error(`  ${msg}`);
      if (!force) {
        console.error(`       Use --force to create a second owner (not recommended for single-factory ERP).`);
        process.exit(1);
      }
      console.log(`  [WARN] --force specified: proceeding with second owner creation.`);
    } else {
      console.log(`  [SKIP] Owner already exists for this email -- reusing existing configuration.`);
    }
  } else {
    console.log(`  [OK]   No existing owner found.`);
  }

  // ── Step 2: Create or reuse Firebase Auth user ──────────────

  console.log(`\n[Step 2/5] Setting up Firebase Auth user...`);

  let uid: string;
  let userCreated = false;

  try {
    const existingUser = await auth.getUserByEmail(email);
    uid = existingUser.uid;
    console.log(`  [SKIP] Auth user already exists: ${uid}`);
  } catch (err: unknown) {
    const fbErr = err as { code?: string };
    if (fbErr.code === 'auth/user-not-found') {
      const userRecord = await auth.createUser({
        email,
        password,
        displayName: name,
      });
      uid = userRecord.uid;
      userCreated = true;
      console.log(`  [OK]   Auth user created: ${uid}`);
    } else {
      console.error(`  [FAIL] Error looking up user: ${(err as Error).message}`);
      process.exit(1);
    }
  }

  // ── Step 3: Create or update Firestore user document ────────

  console.log(`\n[Step 3/5] Setting up Firestore user document...`);

  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();

  if (userSnap.exists) {
    const userData = userSnap.data()!;
    if (userData.roleId === 'owner') {
      console.log(`  [SKIP] Firestore user document already has roleId=owner`);
    } else {
      await userRef.update({ roleId: 'owner', updatedAt: new Date() });
      console.log(`  [OK]   Firestore user document updated: roleId -> owner`);
    }
  } else {
    await userRef.set({
      id: uid,
      email,
      displayName: name,
      roleId: 'owner',
      isActive: true,
      firebaseUid: uid,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log(`  [OK]   Firestore user document created.`);
  }

  // ── Step 4: Set custom claim ────────────────────────────────

  console.log(`\n[Step 4/5] Setting custom claim roleId=owner...`);

  const existingClaims = (await auth.getUser(uid)).customClaims ?? {};
  if (existingClaims.roleId === 'owner') {
    console.log(`  [SKIP] Custom claim already set to roleId=owner`);
  } else {
    await auth.setCustomUserClaims(uid, { ...existingClaims, roleId: 'owner' });
    console.log(`  [OK]   Custom claim 'roleId: owner' assigned.`);
  }

  // ── Step 5: Verification ────────────────────────────────────

  console.log(`\n[Step 5/5] Verifying...`);

  const updatedUser = await auth.getUser(uid);
  const claim = updatedUser.customClaims?.roleId;
  if (claim === 'owner') {
    console.log(`  [OK]   Verified: custom claim roleId = ${claim}`);
  } else {
    console.error(`  [FAIL] Verification failed. Expected 'owner', got: ${claim}`);
    process.exit(1);
  }

  console.log(`\n==  Owner bootstrap complete! ==`);
  console.log(``);
  console.log(`  Name:   ${name}`);
  console.log(`  Email:  ${email}`);
  console.log(`  UID:    ${uid}`);
  console.log(`  New:    ${userCreated ? 'Yes (new account)' : 'No (existing account reused)'}`);
  console.log(``);
  console.log(`Next steps:`);
  console.log(`  1. Login as ${email} at your app URL`);
  console.log(`  2. Verify ALL_PERMISSIONS are applied (you should see all modules)`);
  console.log(`  3. Create additional roles, users, and data via the UI`);
  console.log(``);
  console.log(`Note: Owner bypass works entirely via custom claim (roleId=owner).`);
  console.log(`      No Firestore role document is read -- AuthorizationService`);
  console.log(`      returns ALL_PERMISSIONS directly from the claim check.\n`);
}

main().catch((err) => {
  console.error(`\n[FAIL] Bootstrap failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
