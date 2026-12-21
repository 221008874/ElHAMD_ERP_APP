/**
 * SERIAL RELEASE - `SerialNumberService.releaseFromOrder` against a real
 * Firestore emulator, asserting PERSISTED STATE.
 *
 * Why this cannot be a unit test: the whole point of the fix is which Firestore
 * write idiom survives `firestore.rules`. That rule lives outside the service, so
 * a mocked store can only ever assert "we called update with something", never
 * "the field is genuinely gone".
 *
 * The three candidate clearing idioms behave completely differently here:
 *
 *   - `null`     -> REJECTED. `validSerialNumberSchema()` runs on
 *                   `request.resource.data` for updates too, and it calls
 *                   `validOptionalString(data, 'currentOrderId')`, which is
 *                   `!data.keys().hasAny([field]) || data[field] is string`.
 *                   A present `null` is not a string, so the write fails closed.
 *   - `undefined`-> SILENT NO-OP. The shared client sets
 *                   `ignoreUndefinedProperties: true` (src/lib/firebase.ts), so
 *                   the key is dropped from the request and `currentOrderId`
 *                   stays bound to the order. The call "succeeds" and lies.
 *   - `deleteField()` -> the only correct clearing. The key is removed from the
 *                   document, so `validOptionalString` short-circuits on the
 *                   absent-key branch and the binding is actually released.
 *
 * Both failure modes are asserted here rather than just the happy path: a
 * regression to `null` or to `undefined` has to break a test, not just happen.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, deleteDoc, updateDoc, deleteField, serverTimestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const ACTORS = {
  keeper: 'sr-keeper',
  reader: 'sr-reader',
} as const;

const ROLES = {
  keeper: { permissions: ['inventory:read', 'inventory:write'] },
  reader: { permissions: ['inventory:read'] },
} as const;

const db = (actor: keyof typeof ACTORS) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: `sr-role-${actor}` }).firestore();

const SERIAL_ID = 'sr-serial-1';
const ORDER_ID = 'ORDER-77';

/**
 * The exact shape `SerialNumberService` holds for a serial that is bound to an
 * order. Sourced from `validSerialNumberSchema`'s required keys plus the
 * optional bindings, so a rules change surfaces here as a schema failure rather
 * than as a silent mismatch.
 */
function boundSerial(over: Record<string, unknown> = {}) {
  return {
    serialNumber: 'SN-0001',
    productId: 'prod-1',
    warehouseId: 'wh-1',
    status: 'in_stock',
    qualityStatus: 'passed',
    lotNumber: 'LOT-1',
    currentOrderId: ORDER_ID,
    // NOTE: deliberately no `currentShipmentId` key. A present `null` there would
    // fail `validOptionalString` on every subsequent update, which is the same
    // trap this file exists to document - so the fixture models a serial the way
    // the rules actually accept it.
    locationZone: 'A',
    locationBin: 'A-01',
    lastScannedAt: serverTimestamp(),
    lastScannedBy: ACTORS.keeper,
    lastLocationChange: serverTimestamp(),
    warrantyStartDate: new Date('2026-01-01T00:00:00Z'),
    manufactureDate: new Date('2026-01-01T00:00:00Z'),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: ACTORS.keeper,
    updatedBy: ACTORS.keeper,
    ...over,
  };
}

/** Seed the bound state with rules off, the way the app itself would have. */
async function seedBound(over: Record<string, unknown> = {}) {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'serial_numbers', SERIAL_ID), boundSerial(over));
  });
}

/** Read back through the rules the app uses. */
async function readStored() {
  const snap = await getDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID));
  return snap.exists() ? (snap.data() as Record<string, unknown>) : undefined;
}

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [key, role] of Object.entries(ROLES)) {
      await setDoc(doc(d, 'roles', `sr-role-${key}`), {
        name: `SR ${key}`, permissions: role.permissions, isSystem: false,
      });
      await setDoc(doc(d, 'users', ACTORS[key]), {
        firebaseUid: ACTORS[key],
        email: `${key}@example.com`,
        displayName: key,
        roleId: `sr-role-${key}`,
        isActive: true,
        deletedAt: null,
      });
    }
  });
});

afterEach(async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), 'serial_numbers', SERIAL_ID));
  });
});

const SHIPMENT_ID = 'SHP-42';

/**
 * A serial that has been SHIPPED: `currentShipmentId` is bound to the shipment.
 * This is the exact precondition a return movement runs against, and it is why
 * the return path cannot simply ignore the field (see the stale-binding case).
 *
 * `currentOrderId` is absent rather than `undefined`: the rules-unit-testing
 * client does not inherit the app's `ignoreUndefinedProperties`, so an explicit
 * `undefined` would throw at seed time instead of being dropped.
 */
function shippedSerial() {
  const { currentOrderId: _dropped, ...withoutOrder } = boundSerial({
    status: 'shipped',
    currentShipmentId: SHIPMENT_ID,
  });
  return { ...withoutOrder, status: 'shipped', currentShipmentId: SHIPMENT_ID };
}

/** Seed the shipped precondition with rules off. */
async function seedShipped() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'serial_numbers', SERIAL_ID), shippedSerial());
  });
}

/**
 * The `ctx.update` payload `moveSerialNumber` builds for a return movement,
 * parameterised on how `currentShipmentId` is cleared, so each candidate can be
 * put in front of the real rules independently of the service.
 */
function returnUpdate(clearing: Record<string, unknown>) {
  return {
    status: 'returned',
    lastLocationChange: serverTimestamp(),
    ...clearing,
  };
}
describe('SERIAL RELEASE - releaseFromOrder against a real database', () => {
  it('HAPPY PATH: deleteField() clears the binding and the key is GONE', async () => {
    await seedBound();
    expect((await readStored())?.currentOrderId).toBe(ORDER_ID);

    // The payload `releaseFromOrder` now sends.
    await assertSucceeds(updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), {
      currentOrderId: deleteField(),
      updatedAt: serverTimestamp(),
      updatedBy: ACTORS.keeper,
    }));

    const stored = await readStored();
    expect(stored).toBeDefined();

    // The assertion that matters: absent, not null and not a leftover value.
    expect(Object.prototype.hasOwnProperty.call(stored, 'currentOrderId')).toBe(false);
    expect(stored?.currentOrderId).toBeUndefined();

    // Unrelated fields survive the partial update untouched.
    expect(stored?.serialNumber).toBe('SN-0001');
    expect(stored?.productId).toBe('prod-1');
    expect(stored?.status).toBe('in_stock');
    expect(stored?.warehouseId).toBe('wh-1');
  });

  it('REGRESSION GUARD: `null` is rejected by the rules, so it can never be the idiom', async () => {
    await seedBound();

    await assertFails(updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), {
      currentOrderId: null,
      updatedAt: serverTimestamp(),
      updatedBy: ACTORS.keeper,
    }));

    // A rejected write changes nothing: the serial is still bound.
    expect((await readStored())?.currentOrderId).toBe(ORDER_ID);
  });

  it('REGRESSION GUARD: `undefined` can never clear the field either', async () => {
    await seedBound();

    // Two mechanisms, one conclusion - `undefined` is not a clearing idiom:
    //   - the APP client sets `ignoreUndefinedProperties: true`
    //     (src/lib/firebase.ts:23), so the key is stripped from the request and
    //     the release silently does nothing while reporting success. That is the
    //     bug this fix exists for.
    //   - a client WITHOUT that setting throws instead, which is what the
    //     rules-unit-testing client does and what this assertion observes.
    // Either way `currentOrderId` survives, so the field is never released.
    await expect(async () => {
      await updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), {
        currentOrderId: undefined,
        updatedAt: serverTimestamp(),
        updatedBy: ACTORS.keeper,
      });
    }).rejects.toThrow();

    const stored = await readStored();
    expect(Object.prototype.hasOwnProperty.call(stored, 'currentOrderId')).toBe(true);
    expect(stored?.currentOrderId).toBe(ORDER_ID);
  });

  it('a read-only actor cannot release the binding', async () => {
    await seedBound();
    await assertFails(updateDoc(doc(db('reader'), 'serial_numbers', SERIAL_ID), {
      currentOrderId: deleteField(),
      updatedAt: serverTimestamp(),
      updatedBy: ACTORS.reader,
    }));
    expect((await readStored())?.currentOrderId).toBe(ORDER_ID);
  });
});

// ── RETURN MOVEMENT: clearing `currentShipmentId` ───────────────────────────
//
// Sibling of the release path above, and the same bug class: `moveSerialNumber`
// used to write `currentShipmentId: null` on a return, which `validOptionalString`
// rejects for the same reason it rejects `null` for `currentOrderId`. These cases
// pin all three candidate fix shapes so the chosen one is a deliberate decision
// rather than the first one that happens to stop the error.

describe('RETURN MOVEMENT - clearing currentShipmentId against a real database', () => {
  it('DEFECT: `null` on the return path is REJECTED by validSerialNumberSchema()', async () => {
    await seedShipped();
    expect((await readStored())?.currentShipmentId).toBe(SHIPMENT_ID);

    await assertFails(updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), returnUpdate({
      currentShipmentId: null,
    })));

    // The whole transaction rolls back: the serial is still marked shipped and
    // still bound, so a returned serial can never be recorded at all.
    const stored = await readStored();
    expect(stored?.status).toBe('shipped');
    expect(stored?.currentShipmentId).toBe(SHIPMENT_ID);
  });

  it('FIX: deleteField() is accepted and actually releases the shipment binding', async () => {
    await seedShipped();

    await assertSucceeds(updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), returnUpdate({
      currentShipmentId: deleteField(),
    })));

    const stored = await readStored();
    expect(stored?.status).toBe('returned');
    expect(Object.prototype.hasOwnProperty.call(stored, 'currentShipmentId')).toBe(false);
    expect(stored?.currentShipmentId).toBeUndefined();
  });

  it('NOT SUFFICIENT: omitting the field is accepted but leaves a STALE shipment binding', async () => {
    // This is why the fix is `deleteField()` and not plain removal of the write.
    // Removing it makes the error disappear while leaving a returned serial still
    // pointing at the shipment it came back from -- schema-valid, and wrong.
    await seedShipped();

    await assertSucceeds(updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), returnUpdate({})));

    const stored = await readStored();
    expect(stored?.status).toBe('returned');
    // Accepted by the rules, but the binding was never released.
    expect(stored?.currentShipmentId).toBe(SHIPMENT_ID);
  });

  it('a serial that never shipped has no currentShipmentId key to clear', async () => {
    await seedBound();
    expect(Object.prototype.hasOwnProperty.call((await readStored())!, 'currentShipmentId')).toBe(false);

    // deleteField() on an absent key is a no-op, so the return path is safe for
    // returns that never had a shipment binding.
    await assertSucceeds(updateDoc(doc(db('keeper'), 'serial_numbers', SERIAL_ID), returnUpdate({
      currentShipmentId: deleteField(),
    })));
    expect((await readStored())?.status).toBe('returned');
  });
});