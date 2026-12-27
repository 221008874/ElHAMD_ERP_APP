/**
 * Regression for the Firestore authorization recursion.
 *
 * hasPerm() -> isActiveUser()/rolePermissions() -> get(users/{uid}) /
 * get(roles/{self}) -> those documents' read rules called hasPerm() BEFORE
 * the self short-circuit, so evaluating them re-entered hasPerm() with no
 * base case. Every authenticated read and write was denied with
 * "Permission denied on the service" even for callers holding the
 * permission. The fix short-circuits the self branch BEFORE hasPerm in
 * both the users/{uid} and roles/{roleId} read rules.
 *
 * These assertions run against the real rules engine, so they fail if the
 * recursion returns.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, beforeAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const db = (uid: string, roleId: string) =>
  testEnv!.authenticatedContext(uid, { roleId }).firestore();

const ROLES = {
  'choc-role': {
    name: 'Chocolate Operator',
    permissions: [
      'production:read', 'production:write', 'inventory:read', 'inventory:write',
      'accounting:read', 'accounting:write', 'accounting:post',
      'quality:write', 'audit:write', 'users:read', 'products:read',
    ],
    isSystem: false,
    isActive: true,
  },
  'viewer-role': {
    name: 'Viewer',
    permissions: ['products:read'],
    isSystem: false,
    isActive: true,
  },
  'owner-role': {
    name: 'Owner',
    permissions: ['users:read', 'roles:read', 'products:read'],
    isSystem: true,
    isActive: true,
  },
} as const;

const USERS = {
  op1: { roleId: 'choc-role', isActive: true },
  op2: { roleId: 'viewer-role', isActive: true },
  op3: { roleId: 'choc-role', isActive: false },
  owner1: { roleId: 'owner-role', isActive: true },
} as const;

async function seedAll(): Promise<void> {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [id, role] of Object.entries(ROLES)) {
      await setDoc(doc(d, 'roles', id), {
        ...role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    for (const [id, u] of Object.entries(USERS)) {
      await setDoc(doc(d, 'users', id), {
        firebaseUid: id,
        email: `${id}@elhamd.test`,
        displayName: id,
        roleId: u.roleId,
        isActive: u.isActive,
        deletedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    // A minimal production order used only to prove a hasPerm-gated read works.
    await setDoc(doc(d, 'production_orders', 'po-read-probe'), {
      orderNumber: 'PO-000001',
      status: 'pending',
      productId: 'prod-bulk-chocolate',
      bomId: 'bom-bulk',
      quantity: 300,
      createdBy: 'op1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
}

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await seedAll();
});

describe('Firestore authorization recursion (users/roles self-read)', () => {
  it('lets an active user read their own profile without recursing', async () => {
    // Before the fix this denied: users/{uid} read rule called hasPerm first.
    await assertSucceeds(getDoc(doc(db('op1', 'choc-role'), 'users', 'op1')));
  });

  it('lets an inactive user read their own profile (deactivation banner)', async () => {
    // Self-read is intentionally ungated by isActiveUser.
    await assertSucceeds(getDoc(doc(db('op3', 'choc-role'), 'users', 'op3')));
  });

  it('denies a non-admin reading another user', async () => {
    await assertFails(getDoc(doc(db('op2', 'viewer-role'), 'users', 'op1')));
  });

  it('denies an inactive user a gated read (isActiveUser must still gate)', async () => {
    await assertFails(getDoc(doc(db('op3', 'choc-role'), 'production_orders', 'po-read-probe')));
  });

  it('lets an owner read another user', async () => {
    await assertSucceeds(getDoc(doc(db('owner1', 'owner-role'), 'users', 'op1')));
  });

  it('enables a hasPerm-gated read once the caller profile resolves', async () => {
    // Production orders read requires production:read. Before the fix this
    // denied through the same recursion even though choc-role holds it.
    await assertSucceeds(getDoc(doc(db('op1', 'choc-role'), 'production_orders', 'po-read-probe')));
  });

  it('allows a hasPerm-gated write (document counter create)', async () => {
    // document_counters create requires isDocumentNumberIssuer (production:write).
    // Before the fix this denied through the same recursion.
    await assertSucceeds(
      setDoc(doc(db('op1', 'choc-role'), 'document_counters', 'recursion-probe'), {
        value: 1,
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('denies an inactive user a gated write', async () => {
    await assertFails(
      setDoc(doc(db('op3', 'choc-role'), 'document_counters', 'recursion-probe-inactive'), {
        value: 1,
        updatedAt: serverTimestamp(),
      }),
    );
  });
});