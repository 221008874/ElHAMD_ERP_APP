// Backfill `roles.isActive = true` on role documents that predate the flag.
//
// Why this exists
// ---------------
// `api/_lib/roles.ts` deliberately uses TWO different predicates:
//
//   - `permissionList()`  (the GRANT path)  -> opt-out: `isActive === false` grants nothing
//   - `isRoleAssignable()` (the ASSIGN path) -> STRICT: `isActive === true` required
//
// The asymmetry is intentional and documented in that file: a role written
// before the flag existed must keep granting what it granted, but a NEW grant
// of authority is held to the strict standard.
//
// Every seeded/bootstraped role omitted the flag, so the two predicates
// disagreed in the worst possible way: such a role granted its full permission
// set to whoever already held it, yet `POST /api/users/create` and
// `POST /api/users/update-role` refused to hand it to anyone with
// "Cannot assign an inactive role" — while the Users UI still listed it in the
// role picker. The strict predicate is correct; the DATA was wrong. This script
// fixes the data.
//
// Modelled on scripts/backfill-role-permission-index.ts: same credential
// resolution order, same --dry-run convention, same "would write"/"unchanged"
// logging, same `current.x ?? serverTimestamp()` field-preservation idiom.
//
// This script has NOT been executed against production. Run it yourself:
//   node --experimental-strip-types scripts/backfill-role-isactive.ts --dry-run
//   node --experimental-strip-types scripts/backfill-role-isactive.ts
import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const ROLES = 'roles';
const DEFAULT_PROJECT = 'elhamd-erp-b755a';

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

const DRY_RUN = process.argv.includes('--dry-run');

function projectId(): string {
  return argValue('--project') ?? process.env.FIREBASE_PROJECT_ID ?? DEFAULT_PROJECT;
}

function initialize(): void {
  if (getApps().length) return;

  const inline = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (inline) {
    const parsed = JSON.parse(inline) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return;
  }

  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyFile) {
    const parsed = JSON.parse(readFileSync(keyFile, 'utf-8')) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return;
  }

  initializeApp({ projectId: projectId() });
}

/**
 * Mirrors `permissionList()` / `isRoleAssignable()` in api/_lib/roles.ts so this
 * script reports exactly what the API would decide. A role is left alone when
 * it is already strictly assignable, and also when it is already EXPLICITLY
 * deactivated (`isActive === false`) — that is an intentional operator action,
 * not legacy data, and must never be silently re-enabled.
 */
function alreadyAssignable(data: Record<string, unknown>): boolean {
  return data.isActive === true;
}

function isExplicitlyDeactivated(data: Record<string, unknown>): boolean {
  return data.isActive === false;
}

async function backfill(db: Firestore): Promise<void> {
  const roleSnapshot = await db.collection(ROLES).get();
  let written = 0;
  let unchanged = 0;
  let skippedDeactivated = 0;

  for (const roleDoc of roleSnapshot.docs) {
    const data = (roleDoc.data() ?? {}) as Record<string, unknown>;

    if (alreadyAssignable(data)) {
      unchanged += 1;
      console.log(`  = ${roleDoc.id} (isActive: true, unchanged)`);
      continue;
    }
    if (isExplicitlyDeactivated(data)) {
      skippedDeactivated += 1;
      console.log(`  - ${roleDoc.id} (isActive: false — intentionally deactivated, left alone)`);
      continue;
    }

    console.log(`  ${DRY_RUN ? 'would write' : 'wrote'} ${roleDoc.id} (isActive: true)`);
    if (DRY_RUN) continue;
    written += 1;

    // Merge, and write ONLY the flag: every other field on a role document is
    // load-bearing (permissions, isSystem, name) and `roles` has no field
    // whitelist in firestore.rules, so a whole-document `set` could silently
    // drop something this script never meant to touch.
    await roleDoc.ref.set({ isActive: true }, { merge: true });
  }

  console.log(
    `${DRY_RUN ? 'dry run: ' : ''}${roleSnapshot.size} roles scanned, ` +
      `${unchanged} already assignable, ${skippedDeactivated} intentionally deactivated`,
  );
  if (!DRY_RUN && written > 0) {
    console.log(`  ${written} role(s) updated.`);
  }
}

async function main(): Promise<void> {
  initialize();
  console.log(`Backfilling ${ROLES}.isActive in project ${projectId()}${DRY_RUN ? ' (dry run)' : ''}`);
  await backfill(getFirestore());
}

main().catch((err: unknown) => {
  console.error('role isActive backfill failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
