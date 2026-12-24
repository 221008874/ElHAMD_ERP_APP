/**
 * The sales-order confirm write set, measured against `firestore.rules`.
 *
 * Real-runner finding (`sales.orders.confirm`, live project elhamd-erp-b755a):
 * confirming a converted order came back `permission-denied`. The deployed
 * ruleset is byte-identical to `firestore.rules` (verified by downloading
 * ruleset 463ca66a from the Rules API), and the actor is the owner, so this is
 * not a deploy gap and not a permission gap — it is a rule VALIDATION verdict
 * on one write of the four-write confirm transaction, which Firestore denies
 * atomically.
 *
 * Isolated with the rules emulator: the `stock_levels` bump, the
 * `sales_orders` approval and the `audit_logs` entry are all ACCEPTED; the
 * `inventory_reservations` create is DENIED with an evaluation error at
 * `firestore.rules:1047`
 *
 *     allow create: if hasAnyPerm(['sales:write','sales:approve','inventory:write'])
 *       && validInventoryCreateMetadata()
 *       && validInventoryReservationSchema();
 *
 * RESOLVED (F4-01). The cause was `&& data.id == reservationId` inside
 * `validInventoryReservationSchema()`: `{reservationId}` is a match wildcard
 * and is not in scope inside a named function, so the reference resolved to
 * null and the rule raised "Null value error" instead of returning a boolean.
 * The fix removed that conjunct from the helper and added
 * `&& request.resource.data.id == reservationId` at the create and update
 * call sites, where the wildcard IS in scope. The rules emulator confirmed the
 * identical expression is clean inline in the `match` block and errors inside a
 * function (audit/a98, audit/a106).
 *
 * This test previously used `it.fails` to pin the blocker, per its own
 * documented contract: "it passes while the write is refused and turns red the
 * moment the rule is corrected - at which point flip it to `it`". The rule is
 * corrected, so the pin is now a positive assertion. The assertion itself is
 * unchanged.
 *
 * NOTE (F4-01, still open): a DENIED reservation create returns an
 * "evaluation error" rather than a clean deny, because the emulator evaluates
 * the sibling `allow update` rule during a CREATE. That is tracked separately
 * as NO-GO / real-Firestore semantics unproven; it does not affect this test.
 * Requires the Firestore emulator on 127.0.0.1:8081; skipped without it.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import net from 'net';

let testEnv: RulesTestEnvironment | undefined;

const PROJECT_ID = 'demo-factory-erp';
// Overridable so the suite can run while port 8081 is occupied by an unrelated
// local service. Defaults to the project's documented emulator port.
const EMULATOR_PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);
const OWNER = 'owner-user';
const SO_ID = 'so-confirm-1';
const SO_NUMBER = 'SO-000002';
const PRODUCT = 'P-STOCKED';
const WAREHOUSE = 'W-MAIN';
const STOCK_LEVEL_ID = `${PRODUCT}_${WAREHOUSE}`;
const RESERVATION_ID = `${SO_ID.length}:${SO_ID}:${STOCK_LEVEL_ID.length}:${STOCK_LEVEL_ID}`;

function probeEmulator(timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(EMULATOR_PORT, '127.0.0.1');
  });
}

const EMULATOR_UP = await probeEmulator();
const maybeDescribe = EMULATOR_UP ? describe : describe.skip;

function db() {
  return testEnv!.authenticatedContext(OWNER, { roleId: 'owner' }).firestore();
}

function reservationBody(id: string) {
  return {
    id,
    salesOrderId: SO_ID,
    salesOrderNumber: SO_NUMBER,
    productId: PRODUCT,
    warehouseId: WAREHOUSE,
    stockLevelId: STOCK_LEVEL_ID,
    originalQuantity: 2,
    reservedQuantity: 2,
    consumedQuantity: 0,
    releasedQuantity: 0,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: OWNER,
  };
}

async function seed() {
  // PHASE 2: hasPerm now requires the caller to have an ACTIVE `users`
  // document (firestore.rules isActiveUser), and that check is fail-closed.
  // These records MUST be written with the rules disabled: creating them through
  // the OWNER context would be a bootstrap deadlock, because the `users` create
  // rule itself calls hasPerm('users:write') -> isActiveUser() -> get() on the
  // very document being created. In production this is a non-issue because every
  // user document is provisioned by the Admin SDK (api/users/create.ts), which
  // bypasses rules; the client never creates its own user record.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const admin = ctx.firestore();
    await setDoc(doc(admin, 'users', OWNER), {
      firebaseUid: OWNER,
      email: 'owner@example.com',
      displayName: 'Owner',
      roleId: 'owner',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: OWNER,
      deletedAt: null,
    });
    await setDoc(doc(admin, 'users', 'viewer-user'), {
      firebaseUid: 'viewer-user',
      email: 'viewer@example.com',
      displayName: 'Viewer',
      roleId: 'no-such-role',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: OWNER,
      deletedAt: null,
    });
  });
  const d = db();
  await setDoc(doc(d, 'stock_levels', STOCK_LEVEL_ID), {
    productId: PRODUCT,
    warehouseId: WAREHOUSE,
    quantity: 10,
    reservedQuantity: 0,
    availableQuantity: 10,
    minimumStockLevel: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: OWNER,
  });
  await setDoc(doc(d, 'sales_orders', SO_ID), {
    soNumber: SO_NUMBER,
    customerId: 'c-1',
    warehouseId: WAREHOUSE,
    status: 'pending',
    total: 20,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    // Created by someone else: the approval below is by OWNER, and
    // notSelfApproveOrUnset denies a creator approving their own order.
    createdBy: 'order-creator',
  });
}

maybeDescribe('sales order confirm write set', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: '127.0.0.1',
        port: EMULATOR_PORT,
        rules: fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8'),
      },
    });
    await seed();
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it('accepts the stock-level reservation bump', async () => {
    const d = db();
    const batch = writeBatch(d);
    batch.update(doc(d, 'stock_levels', STOCK_LEVEL_ID), { reservedQuantity: 2, availableQuantity: 8 });
    await expect(batch.commit()).resolves.toBeUndefined();
    const after = (await getDoc(doc(d, 'stock_levels', STOCK_LEVEL_ID))).data();
    expect(after?.reservedQuantity).toBe(2);
    expect(after?.availableQuantity).toBe(8);
  });

  it('accepts the sales-order approval', async () => {
    const d = db();
    const batch = writeBatch(d);
    batch.update(doc(d, 'sales_orders', SO_ID), {
      status: 'approved',
      approvedBy: OWNER,
      approvedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await expect(batch.commit()).resolves.toBeUndefined();
    const after = (await getDoc(doc(d, 'sales_orders', SO_ID))).data();
    expect(after?.status).toBe('approved');
  });

  it('accepts the audit entry', async () => {
    const d = db();
    // Phase 1: `audit_logs` is payload-validated, so this fixture now carries
    // the exact key set AuditService.log / TransactionContext emit. Note the
    // rename from `createdAt` to `timestamp` (the field the rules pin to
    // request.time) and the required `userEmail` — the old rule accepted a
    // `createdAt` here only because it validated nothing but `userId`.
    await expect(
      setDoc(doc(d, 'audit_logs', 'audit-confirm'), {
        action: 'SALES_ORDER_CONFIRMED',
        resource: 'sales_orders',
        resourceId: SO_ID,
        userId: OWNER,
        userEmail: 'owner@example.com',
        details: { soNumber: SO_NUMBER },
        timestamp: serverTimestamp(),
      }),
    ).resolves.toBeUndefined();
  });

  it('ACCEPTED: the inventory reservation create is permitted for an authorized actor', async () => {
    const d = db();
    await expect(
      setDoc(doc(d, 'inventory_reservations', RESERVATION_ID), reservationBody(RESERVATION_ID) as never),
    ).resolves.toBeUndefined();
  });

  it('denies the reservation create to a role without the capability', async () => {
    const d = testEnv!.authenticatedContext('viewer-user', { roleId: 'no-such-role' }).firestore();
    await expect(
      setDoc(doc(d, 'inventory_reservations', `${RESERVATION_ID}-viewer`), {
        ...reservationBody(`${RESERVATION_ID}-viewer`),
        createdBy: 'viewer-user',
      } as never),
    ).rejects.toThrow(/PERMISSION_DENIED/);
  });
});
