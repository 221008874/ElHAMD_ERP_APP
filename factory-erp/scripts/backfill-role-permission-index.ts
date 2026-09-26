import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore } from 'firebase-admin/firestore';

const ROLES = 'roles';
const PROJECTION = 'role_permission_index';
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

function isUsable(data: Record<string, unknown>): boolean {
  return data.isActive !== false;
}

function permissionsOf(data: Record<string, unknown>): string[] {
  if (!Array.isArray(data.permissions)) return [];
  return data.permissions.filter((permission): permission is string => typeof permission === 'string');
}

async function backfill(db: Firestore): Promise<void> {
  const roleSnapshot = await db.collection(ROLES).get();
  const expectedRoleIds = new Set<string>();

  for (const roleDoc of roleSnapshot.docs) {
    const data = (roleDoc.data() ?? {}) as Record<string, unknown>;
    if (!isUsable(data)) continue;

    expectedRoleIds.add(roleDoc.id);
    const projectionRef = db.collection(PROJECTION).doc(roleDoc.id);
    const existing = await projectionRef.get();
    const current = (existing.data() ?? {}) as Record<string, unknown>;
    const permissions = permissionsOf(data);

    if (
      existing.exists
      && Array.isArray(current.permissions)
      && JSON.stringify(current.permissions) === JSON.stringify(permissions)
    ) {
      console.log(`  = ${roleDoc.id} (${permissions.length} permissions, unchanged)`);
      continue;
    }

    console.log(`  ${DRY_RUN ? 'would write' : 'wrote'} ${roleDoc.id} (${permissions.length} permissions)`);
    if (DRY_RUN) continue;

    await projectionRef.set({
      roleId: roleDoc.id,
      permissions,
      createdAt: current.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: current.createdBy ?? 'backfill:role-permission-index',
    });
  }

  const projectionSnapshot = await db.collection(PROJECTION).get();
  for (const projectionDoc of projectionSnapshot.docs) {
    if (expectedRoleIds.has(projectionDoc.id)) continue;
    console.log(`  ${DRY_RUN ? 'would delete' : 'deleted'} orphan projection ${projectionDoc.id}`);
    if (DRY_RUN) continue;
    await projectionDoc.ref.delete();
  }

  console.log(
    `${DRY_RUN ? 'dry run: ' : ''}${expectedRoleIds.size} usable roles, ${projectionSnapshot.size} projections scanned`,
  );
}

async function main(): Promise<void> {
  initialize();
  console.log(`Backfilling ${PROJECTION} in project ${projectId()}${DRY_RUN ? ' (dry run)' : ''}`);
  await backfill(getFirestore());
}

main().catch((err: unknown) => {
  console.error('role_permission_index backfill failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
