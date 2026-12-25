import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, getDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { probeFirestoreEmulator } from '../../tests/emulatorProbe';

/**
 * `roles` metadata integrity, asserted on a real Firestore emulator.
 *
 * `roles` was the only audited, client-writable collection in the ruleset with
 * NO metadata validation: a `roles:write` holder could forge `createdBy` /
 * `createdAt` on create and rewrite `createdAt` on update, while `users`,
 * `role_permission_index`, and the inventory/quality/asset collections all pin
 * the same facts.
 *
 * The update predicate is deliberately the TOLERANT shape, not the shared
 * `validUpdateMetadata()`: seeded and bootstrapped roles carry no `createdBy` /
 * `deletedAt`, so the strict form would deny `RolesService.reactivateRole()` on
 * every seeded system role. The "legacy role, no metadata at all" case below is
 * the regression guard for that, and it is the reason the strict form is not
 * used. The forgery cases are the reason validation exists at all.
 */

let testEnv: RulesTestEnvironment | undefined;

const PROJECT_ID = 'demo-factory-erp';
const EMULATOR_HOST = '127.0.0.1';
const EMULATOR_PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

const ACTOR = 'role-meta-admin';
const ACTOR_ROLE = 'role-meta-admin-role';

/**
 * A role document shaped exactly like the ones the application actually writes.
 * Mirrors `BaseEntityService.createWithAudit` (createdAt/updatedAt =
 * serverTimestamp(), createdBy = ctx.userId, deletedAt = null) and
 * `RolesService.createRole` (isSystem forced false, isActive forced true).
 */
function roleCreateData(actor: string, over: Record<string, unknown> = {}) {
  return {
    name: 'Buyer',
    description: 'buys things',
    permissions: ['procurement:read', 'products:read'],
    isSystem: false,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor,
    deletedAt: null,
    ...over,
  };
}

function adminRole(permissions: string[]) {
  return {
    name: 'Role Meta Admin',
    description: 'holds roles:write and roles:read',
    permissions,
    isSystem: true,
    isActive: true,
  };
}

/**
 * Firestore emulator probe.
 *
 * Retries deliberately: a cold emulator compiles `firestore.rules` lazily on
 * its FIRST request, which can outlast a single short timeout. A single-shot
 * probe turns that warm-up into a silent SKIP, which is the one outcome a
 * security suite must never be able to produce.
 */
async function probeEmulator(attempts = 6, timeoutMs = 5000): Promise<boolean> {
  for (let i = 0; i < attempts; i += 1) {
    const ok = await probeOnce(timeoutMs);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/**
 * Uses the SHARED emulator probe (`src/tests/emulatorProbe.ts`) rather than a
 * third copy of it. The two copies that already existed diverged: the inline one
 * in SecurityRules.test.ts had no retry and, running at module scope during
 * collection, could silently SKIP a whole security suite when a cold emulator
 * outlasted its single attempt. The shared probe carries the same positive
 * check (the listCollectionIds REST surface plus a required Firestore status
 * envelope, so a TLS alert or an unrelated listener is still rejected) and adds
 * bounded retries for the warm-up.
 */
const EMULATOR_UP = await probeFirestoreEmulator(EMULATOR_PORT, PROJECT_ID);

const EMULATOR_PORT_REQUESTED = process.env.FACTORY_ERP_EMULATOR_PORT != null
  || process.env.FACTORY_ERP_ALLOW_FIRESTORE_IO === '1';

// A skip must never be able to look like a pass, same contract as
// SecurityRules.test.ts: an explicitly named port makes a missing emulator a
// hard failure, and an unconfigured default port falls back to a warned skip.
if (!EMULATOR_UP && EMULATOR_PORT_REQUESTED) {
  throw new Error(
    `[firestore-emulator-probe] FACTORY_ERP_EMULATOR_PORT=${EMULATOR_PORT} was requested, but `
    + `${EMULATOR_HOST}:${EMULATOR_PORT} did not answer as a Firestore emulator. Refusing to skip.`,
  );
}
if (!EMULATOR_UP) {
  console.warn(
    `[firestore-emulator-probe] No Firestore emulator on ${EMULATOR_HOST}:${EMULATOR_PORT} `
    + `(FACTORY_ERP_EMULATOR_PORT unset). The roles metadata rules suite is being SKIPPED - this run `
    + `does NOT verify firestore.rules.`,
  );
}
const maybeDescribe = EMULATOR_UP ? describe : describe.skip;

beforeAll(async () => {
  if (!EMULATOR_UP) return;
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules, host: EMULATOR_HOST, port: EMULATOR_PORT },
  });
});

afterAll(async () => {
  if (testEnv) await testEnv.cleanup();
});

const db = () => testEnv!.authenticatedContext(ACTOR, { roleId: ACTOR_ROLE }).firestore();

/** A stored non-system role carrying full metadata, as the app writes it. */
async function seedRichRole(id: string, over: Record<string, unknown> = {}): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'roles', id), {
      name: 'Rich Role',
      description: 'seeded with metadata',
      permissions: ['procurement:read'],
      isSystem: false,
      isActive: true,
      createdAt: Timestamp.fromMillis(1_700_000_000_000),
      updatedAt: Timestamp.fromMillis(1_700_000_000_000),
      createdBy: 'original-author',
      ...over,
    });
  });
}

/** A stored role with NO metadata, shaped like firestore-seed/role-seed.json. */
async function seedLegacyRole(id: string): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'roles', id), {
      name: 'Legacy Role',
      description: 'written before metadata existed',
      permissions: ['procurement:read'],
      isSystem: false,
      isActive: true,
    });
  });
}

beforeEach(async () => {
  if (!EMULATOR_UP) return;
  await testEnv!.clearFirestore();
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    // The actor must exist and be active: hasPerm() is gated on isActiveUser().
    await setDoc(doc(ctx.firestore(), 'users', ACTOR), {
      firebaseUid: ACTOR,
      email: 'role-meta-admin@example.com',
      displayName: 'Role Meta Admin',
      roleId: ACTOR_ROLE,
      isActive: true,
      deletedAt: null,
      createdAt: Timestamp.fromMillis(1_700_000_000_000),
      updatedAt: Timestamp.fromMillis(1_700_000_000_000),
      createdBy: 'seed',
    });
    await setDoc(doc(ctx.firestore(), 'roles', ACTOR_ROLE), adminRole([
      'roles:read', 'roles:write', 'users:read',
      // The subset gate: the actor may only grant what it holds itself.
      'procurement:read', 'products:read', 'products:write', 'settings:write',
    ]));
    // A SYSTEM role, as the seeds write it: no createdBy, no deletedAt.
    await setDoc(doc(ctx.firestore(), 'roles', 'legacy-system-role'), {
      name: 'Legacy System Role',
      description: 'seeded, no metadata',
      permissions: ['procurement:read'],
      isSystem: true,
      isActive: false,
    });
  });
});

maybeDescribe('roles metadata integrity', () => {
  // ── create ────────────────────────────────────────────────────────────────
  it('allows a correctly stamped role create', async () => {
    await assertSucceeds(setDoc(doc(db(), 'roles', 'fresh-role'), roleCreateData(ACTOR)));
  });

  it('refuses a create that forges createdBy', async () => {
    await assertFails(
      setDoc(doc(db(), 'roles', 'forged-author'), roleCreateData('somebody-else')),
    );
  });

  it('refuses a create that forges createdAt to a literal past timestamp', async () => {
    await assertFails(
      setDoc(
        doc(db(), 'roles', 'forged-created-at'),
        roleCreateData(ACTOR, { createdAt: Timestamp.fromMillis(1_600_000_000_000) }),
      ),
    );
  });

  it('refuses a create with no createdBy at all', async () => {
    const data = roleCreateData(ACTOR) as Record<string, unknown>;
    delete data.createdBy;
    await assertFails(setDoc(doc(db(), 'roles', 'no-author'), data));
  });

  it('refuses a create with no createdAt at all', async () => {
    const data = roleCreateData(ACTOR) as Record<string, unknown>;
    delete data.createdAt;
    await assertFails(setDoc(doc(db(), 'roles', 'no-created-at'), data));
  });

  it('refuses a create whose deletedAt is not null', async () => {
    await assertFails(
      setDoc(
        doc(db(), 'roles', 'pre-deleted'),
        roleCreateData(ACTOR, { deletedAt: Timestamp.fromMillis(1_700_000_000_000) }),
      ),
    );
  });

  it('still refuses a create of the owner role', async () => {
    // Pre-existing protection, pinned so the metadata work did not disturb it.
    await assertFails(setDoc(doc(db(), 'roles', 'owner'), roleCreateData(ACTOR)));
  });

  it('still refuses a create that grants a permission the caller lacks', async () => {
    // Pre-existing subset gate, pinned for the same reason.
    await assertFails(
      setDoc(doc(db(), 'roles', 'too-wide'), roleCreateData(ACTOR, {
        permissions: ['procurement:read', 'accounting:post'],
      })),
    );
  });

  // ── update ────────────────────────────────────────────────────────────────
  it('allows a correctly stamped update that leaves createdAt alone', async () => {
    await seedRichRole('rich-role');
    await assertSucceeds(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        name: 'Renamed',
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
      }),
    );
  });

  it('allows a correctly stamped update on a role with NO stored metadata', async () => {
    // The legacy shape from firestore-seed/role-seed.json. This is the case the
    // strict validUpdateMetadata() would have denied, taking
    // RolesService.reactivateRole() on every seeded system role with it.
    await seedLegacyRole('legacy-custom');
    await assertSucceeds(
      updateDoc(doc(db(), 'roles', 'legacy-custom'), {
        description: 'touched by the app',
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
      }),
    );
  });

  it('refuses an update that rewrites createdAt', async () => {
    await seedRichRole('rich-role');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        updatedAt: serverTimestamp(),
        createdAt: Timestamp.fromMillis(1_600_000_000_000),
      }),
    );
  });

  it('refuses an update that rewrites createdBy', async () => {
    await seedRichRole('rich-role');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        updatedAt: serverTimestamp(),
        createdBy: 'somebody-else',
      }),
    );
  });

  it('refuses an update that introduces createdAt onto a role that had none', async () => {
    // Forgery, not preservation: a role with no creation time cannot acquire
    // one after the fact.
    await seedLegacyRole('legacy-custom');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'legacy-custom'), {
        updatedAt: serverTimestamp(),
        createdAt: Timestamp.fromMillis(1_600_000_000_000),
      }),
    );
  });

  it('refuses an update that introduces createdBy onto a role that had none', async () => {
    await seedLegacyRole('legacy-custom');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'legacy-custom'), {
        updatedAt: serverTimestamp(),
        createdBy: 'somebody-else',
      }),
    );
  });

  it('refuses an update that does not touch updatedAt', async () => {
    await seedRichRole('rich-role');
    await assertFails(updateDoc(doc(db(), 'roles', 'rich-role'), { name: 'Renamed' }));
  });

it('refuses an update whose updatedAt is not request.time', async () => {
    await seedRichRole('rich-role');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        updatedAt: Timestamp.fromMillis(1_600_000_000_000),
      }),
    );
  });

  // ── deletedAt (mirrors validUpdateMetadata's soft-delete transition) ───────

  it('refuses an update that forges deletedAt onto a role that had none', async () => {
    // RolesService lists roles with `where('deletedAt','==',null)`, so a forged
    // value hides a role from the admin list without any lifecycle step.
    await seedLegacyRole('legacy-custom');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'legacy-custom'), {
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
        deletedAt: Timestamp.fromMillis(1_600_000_000_000),
      }),
    );
  });

  it('refuses an update that rewrites an existing deletedAt', async () => {
    await seedRichRole('rich-role', { deletedAt: Timestamp.fromMillis(1_700_000_000_000) });
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
        deletedAt: Timestamp.fromMillis(1_600_000_000_000),
      }),
    );
  });

  it('refuses an update that REMOVES an existing deletedAt', async () => {
    await seedRichRole('rich-role', { deletedAt: Timestamp.fromMillis(1_700_000_000_000) });
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
        deletedAt: null,
      }),
    );
  });

  it('still ALLOWS the soft-delete transition (deletedAt -> request.time)', async () => {
    // The legitimate move every other collection allows, so the clause above is
    // a forgery guard and not a ban on soft-deleting a role.
    await seedLegacyRole('legacy-custom');
    await assertSucceeds(
      updateDoc(doc(db(), 'roles', 'legacy-custom'), {
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
        deletedAt: serverTimestamp(),
      }),
    );
  });

  it('preserves createdAt across a real update', async () => {
    await seedRichRole('rich-role');
    const before = await getDoc(doc(db(), 'roles', 'rich-role'));
    const beforeCreatedAt = before.data()?.createdAt as Timestamp;
    await assertSucceeds(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        name: 'Renamed',
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
      }),
    );
    const after = await getDoc(doc(db(), 'roles', 'rich-role'));
    expect((after.data()?.createdAt as Timestamp).toMillis()).toBe(beforeCreatedAt.toMillis());
  });

  // ── pre-existing protections, pinned ──────────────────────────────────────
  it('still allows REACTIVATING a system role', async () => {
    // RolesService.reactivateRole() -> updateWithAudit({isActive: true}), which
    // writes {isActive, updatedAt, updatedBy} over stored metadata. The metadata
    // predicate must not break the system-role reactivation path.
    await assertSucceeds(
      updateDoc(doc(db(), 'roles', 'legacy-system-role'), {
        isActive: true,
        updatedAt: serverTimestamp(),
        updatedBy: ACTOR,
      }),
    );
  });

  it('still refuses reconfiguring a system role', async () => {
    await assertFails(
      updateDoc(doc(db(), 'roles', 'legacy-system-role'), {
        permissions: ['procurement:read', 'settings:write'],
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('still refuses flipping the isSystem flag', async () => {
    await seedRichRole('rich-role');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        isSystem: true,
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('still refuses widening a role beyond the caller own permissions', async () => {
    await seedRichRole('rich-role');
    await assertFails(
      updateDoc(doc(db(), 'roles', 'rich-role'), {
        permissions: ['procurement:read', 'accounting:post'],
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('never hard-deletes a role', async () => {
    await seedRichRole('rich-role');
    await assertFails(deleteDoc(doc(db(), 'roles', 'rich-role')));
  });
});
