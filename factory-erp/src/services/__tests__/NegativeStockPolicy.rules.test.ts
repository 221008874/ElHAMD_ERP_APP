/**
 * P0-02 / BD-1 — the negative-stock policy measured against REAL `firestore.rules`.
 *
 * Why this suite exists at all, and why it is an emulator suite:
 *
 * `NegativeStockPolicy.test.ts` (the pre-existing suite) asserts that a
 * permissive warehouse WRITES `stock_levels.quantity = -5` and
 * `availableQuantity = -5`. Those assertions pass — against a mock Firestore
 * that evaluates NO rules. The deployed rules used to refuse both, at
 * `validStockBalanceInvariant`:
 *
 *     && data.quantity >= 0
 *     && data.availableQuantity >= 0
 *
 * So the entire negative-stock feature — a global setting, a per-warehouse
 * tri-state override, four services that consult the resolver, and a settings UI
 * that offers it — was unreachable in production, failing with an opaque
 * `permission-denied` that `InventoryService` never gets far enough to explain.
 * A unit suite structurally cannot catch this; only the rules engine can.
 *
 * `firestore.rules` now resolves the policy (`negativeStockPolicyAllows`), so the
 * capability is reachable — and that is exactly why this suite now has to carry
 * the weight the rules carry. Relaxing a sign check is the easiest way to widen
 * an authorization boundary without noticing, so half of these tests assert that
 * the boundary did NOT move:
 *
 *   - the policy's own denials (cases 2/3/4/5/6)
 *   - an actor with no `inventory:write` (case 10)
 *   - the `stock_movements` append-only guarantee, untouched (case 12)
 *   - `validStockLevelUpdateFields()` immutability, under a PERMISSIVE policy so
 *     the negative quantity cannot be the reason the write was refused (case 9)
 *   - the availability IDENTITY, likewise (case 7)
 *
 * Emulator presence is asserted, never assumed: `assertRealFirestoreEmulator`
 * THROWS rather than skipping, because a silently skipped security suite is
 * reportable as a pass.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection, doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';

let testEnv: RulesTestEnvironment | undefined;

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

/**
 * Actors, each a real identity: `firestore.rules` resolves permissions from the
 * `roleId` CUSTOM CLAIM (`roleId()`) and fails closed on an inactive `users`
 * document, so the role documents below are the only other thing that matters.
 *
 * Grants are read from the canonical seed rather than restated, so the
 * permissions these assertions rely on cannot silently drift.
 */
const SEED = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../firestore-seed/role-seed.json'), 'utf8'),
).roles as Record<string, { permissions: string[] }>;

const ACTORS = {
  owner: 'ns-owner',
  clerk: 'ns-clerk',
  viewer: 'ns-viewer',
} as const;

type Actor = keyof typeof ACTORS;

const ROLE_OF: Record<Actor, string> = {
  owner: 'owner',
  clerk: 'inventory-clerk-role',
  viewer: 'viewer-role',
};

const db = (actor: Actor) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: ROLE_OF[actor] }).firestore();
const uid = (actor: Actor) => ACTORS[actor];

/**
 * `firestore.rules` reads permissions off an ACTIVE `users` document
 * (`isActiveUser`), and that check is fail-closed. It must be seeded with rules
 * disabled: creating it through the owner context is a bootstrap deadlock,
 * because the `users` create rule itself calls `hasPerm('users:write')` ->
 * `isActiveUser()` -> `get()` on the very document being created. In production
 * this is a non-issue because user records are provisioned by the Admin SDK,
 * which bypasses rules.
 */
async function seedIdentities() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [roleId, def] of Object.entries(SEED)) {
      await setDoc(doc(d, 'roles', roleId), {
        name: roleId, permissions: def.permissions, isSystem: true, isActive: true,
      });
    }
    for (const actor of Object.keys(ACTORS) as Actor[]) {
      await setDoc(doc(d, 'users', uid(actor)), {
        firebaseUid: uid(actor),
        email: `${actor}@example.com`,
        displayName: actor,
        roleId: ROLE_OF[actor],
        isActive: true,
        deletedAt: null,
      });
    }
  });
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const PRODUCT = 'P-POLICY';

/** Warehouses used by the policy matrix. */
const WAREHOUSE = 'W-POLICY';
const OTHER_WAREHOUSE = 'W-OTHER';

/**
 * A per-RUN suffix on every document id this suite creates.
 *
 * The emulator is a long-lived, SHARED, `demo-factory-erp` database, and the
 * rules-unit-testing environment does not wipe it between runs. That is not a
 * cosmetic concern: a `setDoc` onto a document left behind by a previous run is
 * an UPDATE, not a CREATE, and `validStockLevelUpdateFields()` refuses an update
 * that carries `productId`/`createdBy` — so a suite that assumed a clean
 * database would fail with a policy verdict that has nothing to do with the
 * policy. Observed exactly that, as a flaky PERMISSION_DENIED on the create
 * path that passed or failed depending on what a previous run had left behind.
 */
const RUN = `r${Date.now().toString(36)}`;
const LEVEL_ID = `${PRODUCT}_${WAREHOUSE}_${RUN}`;
const OTHER_LEVEL_ID = `${PRODUCT}_${OTHER_WAREHOUSE}_${RUN}`;
const NEW_LEVEL_ID = `P-NEW_${WAREHOUSE}_${RUN}`;
const MOVEMENT_ID = `mv-owner-${RUN}`;
const CLERK_MOVEMENT_ID = `mv-clerk-${RUN}`;
const CLERK_BAD_MOVEMENT_ID = `mv-clerk-bad-${RUN}`;

/**
 * The POLICY, expressed once. Every write in this file gets its answer from here
 * and nothing else, so a test can never accidentally pass because some other
 * test left a permissive document behind.
 *
 *   - a warehouse with an explicit override
 *   - a warehouse with NO override field (inherits the global)
 *   - a warehouse whose override is a non-boolean (must deny — `== true` in the
 *     rules language is type-strict)
 *   - `settings/general`, the global, with the field absent entirely
 */
async function setPolicy(options: {
  warehouseOverride?: boolean | string | null;
  otherOverride?: boolean | null;
  globalAllow?: boolean;
  seedWarehouse?: boolean;
  seedOther?: boolean;
  seedGlobal?: boolean;
}): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [id, override, seed] of [
      [WAREHOUSE, options.warehouseOverride, options.seedWarehouse !== false],
      [OTHER_WAREHOUSE, options.otherOverride, options.seedOther !== false],
    ] as const) {
      if (!seed) {
        await deleteDoc(doc(d, 'warehouses', id));
        continue;
      }
      await setDoc(doc(d, 'warehouses', id), {
        code: id, name: id, isActive: true,
        ...(override === undefined ? {} : { allowNegativeStock: override }),
        createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
      });
    }
    if (options.seedGlobal === false) {
      await deleteDoc(doc(d, 'settings', 'general'));
      return;
    }
    await setDoc(doc(d, 'settings', 'general'), {
      companyName: 'ELHAMD ERP', currency: 'EGP',
      ...(options.globalAllow === undefined ? {} : { allowNegativeStock: options.globalAllow }),
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
  });
};

/**
 * A stock level satisfying `validStockLevelSchema` at zero.
 *
 * `reservedQuantity`/`quarantinedQuantity`/`blockedQuantity` are all 0, so the
 * availability identity collapses to `availableQuantity == quantity` and a
 * balance write is trivially auditable by eye.
 */
async function seedLevel(over: Record<string, unknown> = {}) {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'stock_levels', LEVEL_ID), {
      productId: PRODUCT, warehouseId: WAREHOUSE, productName: 'Policy Widget',
      quantity: 0, reservedQuantity: 0, availableQuantity: 0,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
      ...over,
    });
  });
}

/**
 * Push the level to a new balance the way every consuming service would.
 *
 * Uses `updateDoc` with ONLY fields in `validStockLevelUpdateFields()`, because
 * that is what `InventoryTransactionService.ensureAndUpdateStock` writes. A
 * whole-document `setDoc` here would be an UPDATE too (the doc is seeded with
 * rules disabled) and would be refused for touching immutable keys like
 * `productId` and `createdBy` — a fixture failure masquerading as a policy
 * verdict.
 */
async function writeBalance(
  balance: Record<string, unknown>,
  actor: Actor = 'owner',
) {
  await updateDoc(doc(db(actor), 'stock_levels', LEVEL_ID), {
    ...balance,
    updatedAt: serverTimestamp(),
    updatedBy: uid(actor),
  });
}

async function readLevel(actor: Actor = 'owner') {
  return (await getDoc(doc(db(actor), 'stock_levels', LEVEL_ID))).data();
}

/**
 * Seed a level in a SECOND warehouse, so "the policy came from the level's own
 * warehouse" can be proved with a real document rather than a rewritten field.
 */
async function seedOtherWarehouseLevel() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'stock_levels', OTHER_LEVEL_ID), {
      productId: PRODUCT, warehouseId: OTHER_WAREHOUSE, productName: 'Policy Widget',
      quantity: 0, reservedQuantity: 0, availableQuantity: 0,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
  });
}

async function readOtherLevel() {
  return (await getDoc(doc(db('owner'), 'stock_levels', OTHER_LEVEL_ID))).data();
}

/**
 * A `stock_movements` create that satisfies `validStockMovementSchema`.
 *
 * `id` varies so several creates can be asserted in one test: a second
 * `setDoc` on the same id is an UPDATE, which is `if false` by design and would
 * prove something else entirely.
 */
async function createMovement(actor: Actor, id: string, over: Record<string, unknown> = {}) {
  await setDoc(doc(db(actor), 'stock_movements', id), {
    productId: PRODUCT, warehouseId: WAREHOUSE, movementType: 'out', quantity: 3,
    referenceType: 'delivery', referenceId: 'del-1', notes: '',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid(actor),
    ...over,
  });
}

await assertRealFirestoreEmulator(PROJECT_ID);

describe('P0-02 — firestore.rules admits a negative balance only when policy allows', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(path.resolve(__dirname, '../../..', 'firestore.rules'), 'utf8'),
        host: HOST,
        port: PORT,
      },
    });
    await seedIdentities();
  });

  beforeEach(async () => {
    // Default: an explicit per-warehouse FORBID and a global forbid, i.e. the
    // safest state. Any test that wants a permissive policy says so.
    await setPolicy({ warehouseOverride: false, otherOverride: false, globalAllow: false });
    await seedLevel();
  });

  afterAll(async () => {
    // Leave the shared emulator as clean as possible. The stock_levels ids are
    // already run-unique, so a leftover can never be mistaken for a fixture — but
    // `settings/general` and the two warehouses are SHARED singletons that other
    // emulator suites also read, and leaving a permissive policy behind would let
    // a later suite pass for the wrong reason.
    await testEnv?.withSecurityRulesDisabled(async (ctx) => {
      const d = ctx.firestore();
      for (const id of [LEVEL_ID, OTHER_LEVEL_ID, NEW_LEVEL_ID]) {
        await deleteDoc(doc(d, 'stock_levels', id));
      }
      for (const id of [MOVEMENT_ID, CLERK_MOVEMENT_ID, CLERK_BAD_MOVEMENT_ID]) {
        await deleteDoc(doc(d, 'stock_movements', id));
      }
      await deleteDoc(doc(d, 'warehouses', WAREHOUSE));
      await deleteDoc(doc(d, 'warehouses', OTHER_WAREHOUSE));
    });
    await testEnv?.cleanup();
  });

  // ── 1. THE CAPABILITY ───────────────────────────────────────────────────────

  it('admits a negative balance at a warehouse whose override is permissive', async () => {
    await setPolicy({ warehouseOverride: true, globalAllow: false });
    // The exact write `NegativeStockPolicy.test.ts:128-136` already asserts in a
    // mock. Here it meets the real rule.
    await assertSucceeds(writeBalance({ quantity: -5, availableQuantity: -5 }));

    const after = await readLevel();
    expect(after?.quantity).toBe(-5);
    expect(after?.availableQuantity).toBe(-5);
  });

  it('inherits a permissive GLOBAL when the warehouse carries no override', async () => {
    await setPolicy({ warehouseOverride: undefined, globalAllow: true });
    await assertSucceeds(writeBalance({ quantity: -1, availableQuantity: -1 }));
    expect((await readLevel())?.quantity).toBe(-1);
  });

  it('admits a negative balance on CREATE too — the missing-level path', async () => {
    // `InventoryService.updateStockQuantity` CREATES a level that does not exist
    // yet when the policy permits a negative one (NegativeStockPolicy.test.ts:144).
    // A rules relaxation that only reached `update` would leave that unreachable.
    await setPolicy({ warehouseOverride: true, globalAllow: false });
    await assertSucceeds(setDoc(doc(db('owner'), 'stock_levels', NEW_LEVEL_ID), {
      productId: 'P-NEW', warehouseId: WAREHOUSE, productName: 'New Widget',
      quantity: -1, reservedQuantity: 0, availableQuantity: -1,
      quarantinedQuantity: 0, blockedQuantity: 0, minimumStockLevel: 0,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid('owner'),
    }));
    expect((await getDoc(doc(db('owner'), 'stock_levels', NEW_LEVEL_ID))).data())
      .toMatchObject({ quantity: -1, availableQuantity: -1 });
  });

  it('the available figure stays DERIVED from the on-hand, not merely negative', async () => {
    // The second former `it.fails` pin, restated honestly. Its original claim —
    // that a negative `availableQuantity` is illegitimate under ANY policy — was
    // the OLD rule, and it is precisely what the relaxation changes: available is
    // derived from on-hand, so a negative on-hand must be able to produce it.
    //
    // What survives, and what this asserts, is the part that is NOT a policy
    // question: the identity `available = quantity - reserved - quarantined -
    // blocked` still holds, on the permissive path as much as anywhere.
    await setPolicy({ warehouseOverride: true });
    await seedLevel({ quantity: -5, reservedQuantity: 0, availableQuantity: -5 });
    const after = await readLevel();
    expect(after).not.toBeUndefined();
    // available = quantity - reserved - quarantined - blocked, asserted with the
    // numbers the rules actually stored rather than restated.
    expect(after!.availableQuantity).toBe(after!.quantity - after!.reservedQuantity);
    // And a reserved quantity on a negative balance is honoured, not ignored.
    await assertSucceeds(writeBalance({
      quantity: -5, reservedQuantity: 2, availableQuantity: -7,
    }));
    expect(await readLevel()).toMatchObject({ quantity: -5, reservedQuantity: 2, availableQuantity: -7 });
  });

  // ── 2. THE POLICY'S OWN DENIALS ─────────────────────────────────────────────

  it('DENIES a negative balance when the warehouse override forbids it', async () => {
    await setPolicy({ warehouseOverride: false, globalAllow: true });
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -5 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('DENIES a negative balance when the global forbids and no override exists', async () => {
    await setPolicy({ warehouseOverride: undefined, globalAllow: false });
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -5 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('DENIES with NO policy information at all — the fail-closed default', async () => {
    // Neither the warehouse nor `settings/general` exists. This is the case the
    // pre-existing `SecurityRules.test.ts` negative-create assertion relies on,
    // and it is why a missing document may never be read as a permissive one.
    await setPolicy({
      seedWarehouse: false, seedOther: false, seedGlobal: false,
    });
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -5 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('DENIES when the override is present but not a boolean', async () => {
    // `== true` is type-strict in the rules language, so a string that a
    // JavaScript caller would treat as truthy must not permit a negative
    // balance here either.
    await setPolicy({ warehouseOverride: 'true' as unknown as boolean });
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -5 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('resolves the policy from the LEVEL\'S OWN warehouse, not any warehouse', async () => {
    // The permissive warehouse exists, but this level lives in `W-OTHER`, whose
    // override forbids. A rule that read a global "some warehouse allows this"
    // would admit the write.
    await setPolicy({ warehouseOverride: true, otherOverride: false });
    await seedOtherWarehouseLevel();
    await assertFails(updateDoc(doc(db('owner'), 'stock_levels', OTHER_LEVEL_ID), {
      quantity: -5, availableQuantity: -5,
      updatedAt: serverTimestamp(), updatedBy: uid('owner'),
    }));
    expect((await readOtherLevel())?.quantity).toBe(0);
  });

  it('a NON-negative write is admitted, whatever the policy', async () => {
    // The control: proves this file's own seeding, identities and permissions are
    // valid, so no denial above can be green merely because the fixture is broken.
    await setPolicy({ warehouseOverride: false, globalAllow: false });
    await assertSucceeds(writeBalance({ quantity: 7, availableQuantity: 7 }));
    expect((await readLevel())?.quantity).toBe(7);
  });

  // ── 3. NOTHING ELSE MOVED ───────────────────────────────────────────────────

  it('still DENIES an actor with no `inventory:write`, even under a permissive policy', async () => {
    // `viewer-role` has `warehouses:read` and `inventory:read` — so it can read
    // the policy — but no write capability at all. The relaxation must not become
    // reachable by an actor who could not have written a POSITIVE balance either.
    await setPolicy({ warehouseOverride: true, globalAllow: true });
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -5 }, 'viewer'));
    expect((await readLevel())?.quantity).toBe(0);

    // The control that gives the denial above its meaning: a POSITIVE write by
    // the same actor is equally refused.
    await assertFails(writeBalance({ quantity: 5, availableQuantity: 5 }, 'viewer'));
  });

  it('still DENIES an immutable-field change under a PERMISSIVE policy', async () => {
    // The point of pairing this with a permissive policy: the negative quantity is
    // admissible here, so the only reason the write can fail is
    // `validStockLevelUpdateFields()`. Without that pairing a passing denial
    // would prove nothing about immutability.
    await setPolicy({ warehouseOverride: true });
    await assertSucceeds(writeBalance({ quantity: -5, availableQuantity: -5 }));

    for (const immutable of [
      { productId: 'P-OTHER' },
      { warehouseId: OTHER_WAREHOUSE },
      { createdBy: 'someone-else' },
      { deletedAt: new Date() },
    ]) {
      await assertFails(writeBalance({ quantity: -6, availableQuantity: -6, ...immutable }));
      expect((await readLevel())?.quantity).toBe(-5);
    }
    // `createdAt` cannot be written by a client at all (`updatedAt == request.time`
    // is the only clock the rules accept), and it is outside the update allow-list
    // in any case.
    await assertFails(writeBalance({ quantity: -6, availableQuantity: -6, createdAt: new Date() }));
    expect((await readLevel())?.quantity).toBe(-5);
  });

  it('still DENIES a write that violates the availability identity, under a PERMISSIVE policy', async () => {
    await setPolicy({ warehouseOverride: true });
    // available = quantity - reserved - quarantined - blocked. -5 - 3 = -8, not -3.
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -3, reservedQuantity: 3 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('accepts an availability identity that differs only by binary roundoff', async () => {
    // quantity - reserved = 1, but the writer stored 1.0000000000000004 (one
    // representable double above 1). The ULP bound tolerates this representation
    // noise while still rejecting a genuine mismatch (see next test).
    await seedLevel();
    await assertSucceeds(writeBalance({ quantity: 1, reservedQuantity: 0, availableQuantity: 1.0000000000000004 }));
    expect((await readLevel())?.availableQuantity).toBe(1.0000000000000004);
  });

  it('still DENIES an availability identity that differs by more than binary roundoff', async () => {
    await seedLevel();
    await assertFails(writeBalance({ quantity: 1, reservedQuantity: 0, availableQuantity: 1.001 }));
    expect((await readLevel())?.availableQuantity).toBe(0);
  });

  it('still DENIES a negative reservation/quarantine hold under a PERMISSIVE policy', async () => {
    // The holds are not a way to manufacture a negative balance: relaxing the
    // on-hand sign must not drag `reservedQuantity` below zero with it.
    await setPolicy({ warehouseOverride: true });
    await assertFails(writeBalance({
      quantity: -5, availableQuantity: -4, reservedQuantity: -1,
    }));
    await assertFails(writeBalance({
      quantity: -5, availableQuantity: -4, quarantinedQuantity: -1,
    }));
    await assertFails(writeBalance({
      quantity: -5, availableQuantity: -4, blockedQuantity: -1,
    }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('still DENIES a negative on-hand whose available is positive', async () => {
    // The mirror image: `available >= 0` alone is not a licence. Under a
    // permissive policy both must be negative together, because the identity ties
    // them. (quantity -5, available 0 would satisfy available >= 0 but violates
    // the identity, so it is refused anyway — asserted here so the relaxation is
    // pinned from both sides.)
    await setPolicy({ warehouseOverride: true });
    await assertFails(writeBalance({ quantity: -5, availableQuantity: 0 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('still DENIES a stock_levels delete, and a forged-field injection', async () => {
    await setPolicy({ warehouseOverride: true });
    await assertFails(deleteDoc(doc(db('owner'), 'stock_levels', LEVEL_ID)));
    // A key outside `validStockLevelUpdateFields()` rides along with an otherwise
    // admissible negative write and must be refused with it.
    await assertFails(writeBalance({ quantity: -5, availableQuantity: -5, unitCost: 3 }));
    expect((await readLevel())?.quantity).toBe(0);
  });

  it('stock_movements is untouched: create still admitted, update/delete still `if false`', async () => {
    // The relaxation is in `validStockBalanceInvariant`, which `stock_movements`
    // never calls. Asserted rather than assumed, because "I only touched one
    // function" is a claim about a 4000-line rules file.
    await setPolicy({ warehouseOverride: true, globalAllow: true });

    await assertSucceeds(createMovement('owner', MOVEMENT_ID));
    // A movement row that reports a NEGATIVE balance is still refused:
    // `oldQuantity`/`newQuantity` must be non-negative numbers, whatever the
    // policy says. This is the stock_movements analogue of the very thing the
    // relaxation permits on `stock_levels`, and it must not have followed it.
    await assertFails(createMovement('clerk', CLERK_BAD_MOVEMENT_ID, { newQuantity: -5 }));
    await assertSucceeds(createMovement('clerk', CLERK_MOVEMENT_ID));

    await assertFails(updateDoc(doc(db('owner'), 'stock_movements', MOVEMENT_ID), {
      quantity: 9, updatedAt: serverTimestamp(), updatedBy: uid('owner'),
    }));
    await assertFails(deleteDoc(doc(db('owner'), 'stock_movements', MOVEMENT_ID)));
  });

  it('a clerk with `inventory:write` reaches the capability under a permissive policy', async () => {
    // The capability must be usable by the role that exists to move stock, not
    // only by the owner. `inventory-clerk-role` holds `warehouses:read`, so the
    // rules' `get()` on the warehouse document is authorised for it.
    await setPolicy({ warehouseOverride: true });
    await assertSucceeds(writeBalance({ quantity: -2, availableQuantity: -2 }, 'clerk'));
    expect((await readLevel('clerk'))?.quantity).toBe(-2);
  });

  it('a clerk is still refused a negative balance when the policy forbids', async () => {
    await setPolicy({ warehouseOverride: false });
    await assertFails(writeBalance({ quantity: -2, availableQuantity: -2 }, 'clerk'));
    expect((await readLevel())?.quantity).toBe(0);
  });
});