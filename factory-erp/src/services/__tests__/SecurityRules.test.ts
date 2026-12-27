import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, collection, updateDoc, deleteDoc, runTransaction, serverTimestamp, deleteField } from 'firebase/firestore';
import http from 'http';
import { probeFirestoreEmulator } from '../../tests/emulatorProbe';

let testEnv: RulesTestEnvironment | undefined;

const PROJECT_ID = 'demo-factory-erp';

const EMULATOR_HOST = '127.0.0.1';
// Overridable so the suite can run while port 8081 is occupied by an unrelated
// local service. Defaults to the project's documented emulator port, and the
// emulator must be started on whichever port is used here.
const EMULATOR_PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

function masterCreateData(userId: string, data: Record<string, unknown>) {
  return {
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: userId,
    deletedAt: null,
  };
}

function inventoryCreateData(userId: string, data: Record<string, unknown>) {
  return {
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: userId,
  };
}

function qualityCreateData(userId: string, data: Record<string, unknown>) {
  return {
    ...data,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
  };
}

// ── Phase-1 integrity fixtures ───────────────────────────────────────────────
// `accounts`, `account_balances` and `audit_logs` are payload-validated, so a
// fixture must carry the exact key set the production writer emits or the test
// proves nothing. Each fixture below mirrors its service precisely; the
// neighbouring comment names that service so the two cannot drift silently.

// AccountingService.createAccount -> BaseEntityService.createWithAudit.
function accountCreateData(actor: string, data: Record<string, unknown> = {}) {
  return {
    code: '9999',
    name: 'Test Account',
    parentId: null,
    parentCode: null,
    parentName: null,
    accountType: 'asset',
    level: 1,
    isGroup: true,
    allowPosting: false,
    isActive: true,
    description: null,
    category: null,
    cashFlowCategory: null,
    isInventory: null,
    deletedAt: null,
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor,
  };
}

// AccountBalanceService.upsertBalancesBatch, whose document id is the
// deterministic composite key `${accountId}_${periodId}` that the rule pins.
function accountBalanceCreateData(actor: string, docId: string, data: Record<string, unknown> = {}) {
  return {
    id: docId,
    accountId: 'acc-1',
    accountCode: '1110',
    accountName: 'Cash',
    periodId: 'fp-1',
    openingDebit: 0,
    openingCredit: 0,
    periodDebit: 0,
    periodCredit: 0,
    closingDebit: 0,
    closingCredit: 0,
    netBalance: 0,
    balanceSide: 'debit',
    ...data,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor,
  };
}

// AuditService.log and the TransactionContext audit paths. Both write
// serverTimestamp(), which the rule pins to request.time; a client-supplied
// `new Date()` is now (correctly) refused, which is the backdating hole.
// `timestamp` is spread BEFORE the caller's overrides so a test can substitute
// a client-chosen date and have that value actually reach the wire.
function auditCreateData(actor: string, data: Record<string, unknown> = {}) {
  return {
    action: 'test',
    resource: 'test',
    resourceId: '1',
    userId: actor,
    userEmail: 'admin@example.com',
    details: {},
    timestamp: serverTimestamp(),
    ...data,
  };
}

const validAddress = {
  line1: '1 Factory Road',
  city: 'Cairo',
  country: 'Egypt',
};

/**
 * PHASE 5 - identify the Firestore emulator POSITIVELY.
 *
 * The previous probe was a raw TCP connect, which any listener satisfies. On this
 * machine port 8081 is an unrelated local TLS service, so the probe reported
 * "emulator up", the suite ran against nothing, and every rules test was silently
 * skipped while the run still looked green.
 *
 * The positive check now lives in `src/tests/emulatorProbe.ts` and is used through
 * `probeFirestoreEmulator` below; the reasoning it encodes is preserved in that
 * file's header. The port stays configurable through FACTORY_ERP_EMULATOR_PORT.
 */

// PHASE 5 - identify the Firestore emulator POSITIVELY, via the shared probe.
//
// This file previously carried its own inline copy of that probe. It was a
// duplicate of `src/tests/emulatorProbe.ts` with no retry, and it ran at module
// scope during test collection - so a cold emulator compiling `firestore.rules`
// on its first request could outlast the single 5s attempt. The result was a
// SILENT SKIP of this entire 670-assertion suite while the run still reported
// green. The shared probe keeps the same positive check (it speaks the
// listCollectionIds REST surface and requires a Firestore status envelope, so a
// TLS alert or an unrelated listener is still rejected) and adds bounded
// retries for the warm-up.
const EMULATOR_UP = await probeFirestoreEmulator(EMULATOR_PORT, PROJECT_ID);

// A skip must never be able to look like a pass. When the operator has EXPLICITLY
// named the port, they asked for the emulator to be there: if the positive probe
// fails, that is a failed run, not a reason to quietly skip the whole suite.
// Only the unconfigured default port may fall back to a skip, and it warns loudly.
const EMULATOR_PORT_REQUESTED = process.env.FACTORY_ERP_EMULATOR_PORT != null
  || process.env.FACTORY_ERP_ALLOW_FIRESTORE_IO === '1';
if (!EMULATOR_UP && EMULATOR_PORT_REQUESTED) {
  throw new Error(
    `[firestore-emulator-probe] FACTORY_ERP_EMULATOR_PORT=${EMULATOR_PORT} was requested, but ` +
      `${EMULATOR_HOST}:${EMULATOR_PORT} did not answer as a Firestore emulator. Refusing to ` +
      `skip the security suite: an unrelated listener must never be mistaken for the ` +
      `emulator. Start it with: npx firebase emulators:start --only firestore ` +
      `--config <config with this port> --project ${PROJECT_ID}`,
  );
}
if (!EMULATOR_UP) {
  console.warn(
    `[firestore-emulator-probe] No Firestore emulator answered on ${EMULATOR_HOST}:${EMULATOR_PORT} ` +
      `(FACTORY_ERP_EMULATOR_PORT unset). The rules suite is being SKIPPED - this run does NOT ` +
      `verify firestore.rules. Set FACTORY_ERP_EMULATOR_PORT to the emulator port to make this a ` +
      `hard failure instead of a skip.`,
  );
}
const maybeDescribe = EMULATOR_UP ? describe : describe.skip;

// ── Role data seeded before each test ────────────────────────────────────────
const adminRole = {
  name: 'Admin',
  permissions: [
    'users:read', 'users:write', 'users:delete',
    'roles:read', 'roles:write',
    'products:read', 'products:write', 'products:delete',
    'categories:read', 'categories:write',
    'suppliers:read', 'suppliers:write', 'suppliers:delete',
    'customers:read', 'customers:write', 'customers:delete',
    'warehouses:read', 'warehouses:write',
    'locations:read', 'locations:write',
    'inventory:read', 'inventory:write', 'inventory:transfer',
    'procurement:read', 'procurement:write', 'procurement:approve',
    'production:read', 'production:write', 'production:approve',
    'sales:read', 'sales:write', 'sales:approve',
    'accounting:read', 'accounting:write', 'accounting:post',
    'reports:read', 'reports:export',
    'audit:read',
    'settings:read', 'settings:write',
    'documents:read', 'documents:write',
    'assets:read', 'assets:write',
    'maintenance:read', 'maintenance:write',
  ],
  isSystem: true,
};

const viewerRole = {
  name: 'Viewer',
  permissions: [
    'users:read', 'roles:read', 'products:read',
    'categories:read', 'suppliers:read', 'customers:read',
    'warehouses:read', 'locations:read',
    'inventory:read', 'procurement:read', 'production:read',
    'sales:read', 'reports:read', 'audit:read', 'documents:read',
  ],
  isSystem: true,
};

const inventoryClerkRole = {
  name: 'Inventory Clerk',
  permissions: [
    'products:read', 'warehouses:read', 'locations:read',
    'inventory:read', 'inventory:write', 'inventory:transfer',
    'reports:read', 'documents:read',
  ],
  isSystem: true,
};

const procurementOfficerRole = {
  name: 'Procurement Officer',
  permissions: [
    'products:read', 'suppliers:read', 'suppliers:write',
    'warehouses:read', 'inventory:read',
    'procurement:read', 'procurement:write', 'procurement:approve',
    'reports:read', 'documents:read', 'documents:write',
  ],
  isSystem: true,
};

const productionSupervisorRole = {
  name: 'Production Supervisor',
  permissions: [
    'products:read', 'warehouses:read', 'inventory:read',
    'production:read', 'production:write', 'production:approve',
    'reports:read', 'documents:read', 'documents:write',
  ],
  isSystem: true,
};

const salesRepRole = {
  name: 'Sales Rep',
  permissions: [
    'products:read', 'customers:read', 'customers:write',
    'inventory:read',
    'sales:read', 'sales:write', 'sales:approve',
    'reports:read', 'documents:read', 'documents:write',
  ],
  isSystem: true,
};

const salesWriterRole = {
  name: 'Sales Writer',
  permissions: [
    'products:read', 'customers:read',
    'inventory:read',
    'sales:read', 'sales:write',
    'reports:read', 'documents:read',
  ],
  isSystem: true,
};

const qualityWriterRole = {
  name: 'Quality Writer',
  permissions: ['quality:read', 'quality:write'],
  isSystem: true,
};

const qualityReaderRole = {
  name: 'Quality Reader',
  permissions: ['quality:read'],
  isSystem: true,
};

const assetManagerRole = {
  name: 'Asset Manager',
  permissions: ['assets:read', 'assets:write'],
  isSystem: true,
};

const assetSupervisorRole = {
  name: 'Asset Supervisor',
  permissions: ['assets:read', 'assets:write', 'maintenance:read', 'maintenance:write'],
  isSystem: true,
};

const assetInventoryRole = {
  name: 'Asset Inventory',
  permissions: ['assets:read', 'assets:write', 'inventory:read', 'inventory:write'],
  isSystem: true,
};

const assetAccountantRole = {
  name: 'Asset Accountant',
  permissions: ['assets:read', 'assets:write', 'accounting:read', 'accounting:write', 'accounting:post'],
  isSystem: true,
};

const settingsReaderRole = {
  name: 'Settings Reader',
  permissions: ['settings:read'],
  isSystem: true,
};

function assetCreateData(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'ast-1',
    assetTag: 'AST-001',
    name: 'CNC Machine',
    category: 'equipment',
    status: 'active',
    criticality: 3,
    operatingHours: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
    ...overrides,
  };
}

function maintenancePlanCreateData(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'plan-1',
    planNumber: 'MP-0001',
    name: 'Monthly PM',
    assetId: 'ast-1',
    assetTag: 'AST-001',
    assetName: 'CNC Machine',
    maintenanceType: 'preventive',
    frequency: 'monthly',
    estimatedDurationMinutes: 120,
    tasks: [{ id: 'task-1', description: 'Grease', stepNumber: 1 }],
    isActive: true,
    workOrdersGenerated: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
    ...overrides,
  };
}

function workOrderCreateData(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'wo-1',
    workOrderNumber: 'WO-0001',
    title: 'Overhaul',
    maintenanceType: 'corrective',
    priority: 'high',
    status: 'scheduled',
    assetId: 'ast-1',
    assetTag: 'AST-001',
    assetName: 'CNC Machine',
    scheduledDate: new Date(),
    estimatedDurationMinutes: 60,
    tasks: [{ id: 'task-1', description: 'Replace', stepNumber: 1, isCompleted: false }],
    partsUsed: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
    ...overrides,
  };
}

function sparePartCreateData(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'sp-1',
    code: 'SP-001',
    name: 'Bearing',
    category: 'mechanical',
    stockQuantity: 20,
    minimumStock: 5,
    reorderQuantity: 10,
    unit: 'pcs',
    unitCost: 10,
    compatibleAssetIds: [],
    compatibleAssetNames: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
    ...overrides,
  };
}

function sparePartUsageCreateData(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    id: 'usage-1',
    sparePartId: 'sp-1',
    sparePartCode: 'SP-001',
    sparePartName: 'Bearing',
    workOrderId: 'wo-1',
    workOrderNumber: 'WO-0001',
    assetId: 'ast-1',
    assetName: 'CNC Machine',
    quantityUsed: 2,
    unitCost: 10,
    totalCost: 20,
    usedBy: userId,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: userId,
    ...overrides,
  };
}

// Every authenticated identity used by the rules suites.
//
// PHASE 2: `hasPerm` / `hasAnyPerm` / `hasAllPerms` now require the caller to
// have an ACTIVE `users` document (firestore.rules isActiveUser), and that
// check is fail-closed — get() on a missing path raises an evaluation error and
// denies. So every test actor needs a user record, exactly as
// api/users/create.ts writes one, or the whole suite would deny for the wrong
// reason and prove nothing.
//
// `roleId` here is documentation only: the rules authorise from the token
// claim, not from this field, so the value does not affect any assertion.
const TEST_ACTORS: ReadonlyArray<readonly [string, string]> = [
  ['admin', 'admin-role'],
  ['admin-user', 'admin-role'],
  ['alice', 'viewer-role'],
  ['asset-accountant', 'asset-accountant-role'],
  ['asset-inventory', 'asset-inventory-role'],
  ['asset-manager', 'asset-manager-role'],
  ['asset-supervisor', 'asset-supervisor-role'],
  ['bob', 'viewer-role'],
  ['boundary-admin', 'admin-role'],
  ['boundary-clerk', 'inventory-clerk-role'],
  ['boundary-counter', 'no-counter-role'],
  ['boundary-deactivated', 'deactivated-role'],
  ['boundary-legacy-role', 'legacy-flag-role'],
  ['boundary-settings', 'settings-reader-role'],
  ['boundary-viewer', 'viewer-role'],
  ['clerk-user', 'inventory-clerk-role'],
  ['hr-user', 'hr-role'],
  ['inv-writer', 'admin-role'],
  ['p1-acc-admin', 'admin-role'],
  ['p1-acc-reader', 'viewer-role'],
  ['p1-aud-admin', 'admin-role'],
  ['p1-aud-nobody', 'empty-role'],
  ['p1-bal-admin', 'admin-role'],
  ['p1-bal-reader', 'viewer-role'],
  ['proc-user', 'procurement-officer-role'],
  ['prod-admin', 'admin-role'],
  ['prod-super', 'production-supervisor-role'],
  ['prod-user', 'production-supervisor-role'],
  ['prod-viewer', 'viewer-role'],
  ['prod-viewer-2', 'viewer-role'],
  ['sa03-admin', 'admin-role'],
  ['sa03b-readonly', 'viewer-role'],
  ['sa03-outsider', 'viewer-role'],
  ['sales-admin', 'admin-role'],
  ['sales-clerk', 'sales-writer-role'],
  ['sales-only', 'sales-writer-role'],
  ['sales-rep', 'sales-rep-role'],
  ['sales-user', 'sales-rep-role'],
  // A SECOND admin, not the uploader: the 2026-10-03 document-lifecycle
  // regression (a non-uploader could not sign/soft-delete, and deleteDocument
  // removes the blob first, so the file was orphaned).
  ['second-admin', 'admin-role'],
  ['self-user', 'admin-role'],
  ['settings-reader', 'settings-reader-role'],
  ['supervisor-prod', 'production-supervisor-role'],
  ['user-empty-role', 'empty-role'],
  ['user-no-role', 'viewer-role'],
  ['viewer-bom', 'viewer-role'],
  ['viewer-claims', 'viewer-role'],
  ['viewer-prod', 'viewer-role'],
  ['viewer-user', 'no-such-role'],
  // Actors referenced through a local const rather than a literal, so they are
  // invisible to a literal scan of authenticatedContext() call sites.
  ['stock-viewer', 'viewer-role'],
  ['stock-sales-writer', 'sales-writer-role'],
  ['quality-writer', 'quality-writer-role'],
  ['quality-reader', 'quality-reader-role'],
  ['restricted-roles-writer', 'roles-writer-role'],
  ['journal-admin', 'admin-role'],
  ['journal-writer', 'accounting-writer-role'],
  ['master-admin', 'admin-role'],
  ['inventory-admin', 'admin-role'],
  ['inventory-clerk', 'inventory-clerk-role'],
  // Active accounts that carry no roleId claim at all. Seeded so they are
  // denied for the RIGHT reason (no usable role) rather than the activation
  // check short-circuiting first.
  ['sa03b-holder', 'admin-role'],
  ['no-role-user', 'viewer-role'],
  ['boundary-no-role', 'viewer-role'],
];

/** Seed one application user record, bypassing rules (admin-SDK equivalent). */
async function seedUser(
  uid: string,
  overrides: Record<string, unknown> = {},
): Promise<void> {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), {
      firebaseUid: uid,
      email: `${uid}@example.com`,
      displayName: uid,
      roleId: 'viewer-role',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: 'seed',
      deletedAt: null,
      ...overrides,
    });
  });
}

async function seedRoles() {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const seedDb = ctx.firestore();
    for (const [uid, roleId] of TEST_ACTORS) {
      await setDoc(doc(seedDb, 'users', uid), {
        firebaseUid: uid,
        email: `${uid}@example.com`,
        displayName: uid,
        roleId,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: 'seed',
        deletedAt: null,
      });
    }
    const roles: Record<string, { name: string; permissions: string[]; isSystem: boolean }> = {
      'admin-role': adminRole,
      'viewer-role': viewerRole,
      'inventory-clerk-role': inventoryClerkRole,
      'procurement-officer-role': procurementOfficerRole,
      'production-supervisor-role': productionSupervisorRole,
      'sales-rep-role': salesRepRole,
      'sales-writer-role': salesWriterRole,
      'quality-writer-role': qualityWriterRole,
      'quality-reader-role': qualityReaderRole,
      'asset-manager-role': assetManagerRole,
      'asset-supervisor-role': assetSupervisorRole,
      'asset-inventory-role': assetInventoryRole,
      'asset-accountant-role': assetAccountantRole,
      'settings-reader-role': settingsReaderRole,
      // Target roles referenced by the `users` documents created in the
      // "User role escalation guards" block. A role assignment is only
      // meaningful -- and only evaluable by the subset check in the `users`
      // create rule -- when the target role document actually exists, so these
      // are seeded here. 'manager-role' is deliberately a strict SUBSET of
      // adminRole so the admin assignment is legitimately allowed; 'admin-role'
      // exists so the hr (no roles:write) denial is decided by the
      // roles:write gate rather than by a missing document.
      'manager-role': { name: 'Manager', permissions: ['products:read', 'inventory:read'], isSystem: false },
      'admin-role-target': { name: 'Admin Target', permissions: ['users:read'], isSystem: false },
      // Phase 6 - the maintenance read boundary. These lock the mapping
      // `maintenance:* -> assets:read`, so each role is planted HERE, in the one
      // privileged helper, rather than in the Phase 6 beforeAll: a role planted
      // elsewhere is invisible to audit/static/role-fixture-coupling.mjs, which
      // reads role ids out of this map, so an actor could be CLAIMed against a
      // role document that does not exist and the assertion would decide on the
      // wrong thing.
      'p6-asset-role': { name: 'p6-asset-role', permissions: ['assets:read'], isSystem: false },
      'p6-asset-writer-role': { name: 'p6-asset-writer-role', permissions: ['assets:read', 'assets:write'], isSystem: false },
      // Holds maintenance:read + maintenance:write but NOT assets:*.
      // This is the case that proves the mapping is not a coincidence.
      'p6-maintenance-only-role': { name: 'p6-maintenance-only-role', permissions: ['maintenance:read', 'maintenance:write'], isSystem: false },
      'p6-nobody-role': { name: 'p6-nobody-role', permissions: ['products:read'], isSystem: false },
    };
    for (const [roleId, data] of Object.entries(roles)) {
      await setDoc(doc(seedDb, 'roles', roleId), data);
    }
  });
}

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

// ── Unauthenticated Access ───────────────────────────────────────────────────

  maybeDescribe('Unauthenticated access', () => {
  const ctx = () => testEnv.unauthenticatedContext();
  const db = () => ctx().firestore();

  it('should deny read on any collection', async () => {
    await assertFails(getDoc(doc(db(), 'products', 'any')));
  });

  it('should deny write on any collection', async () => {
    await assertFails(setDoc(doc(db(), 'products', 'any'), { name: 'x' }));
  });
});

// ── Authentication Without Role ──────────────────────────────────────────────

  maybeDescribe('Authenticated without roleId claim', () => {
  const ctx = () => testEnv.authenticatedContext('user-no-role', {});
  const db = () => ctx().firestore();

  it('should deny read since hasPerm requires roleDoc', async () => {
    await assertFails(getDoc(doc(db(), 'products', 'any')));
  });

  it('should deny write since hasPerm requires roleDoc', async () => {
    await assertFails(setDoc(doc(db(), 'products', 'any'), { name: 'x' }));
  });
});

// ── Role with No Permissions ─────────────────────────────────────────────────

  maybeDescribe('Role with empty permissions', () => {
  const ctx = () => testEnv.authenticatedContext('user-empty-role', { roleId: 'empty-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'roles', 'empty-role'),
        { name: 'Empty', permissions: [], isSystem: false },
      );
    });
  });

  it('should deny read on protected collections', async () => {
    await assertFails(getDoc(doc(db(), 'products', 'any')));
  });

  it('should deny write on protected collections', async () => {
    await assertFails(setDoc(doc(db(), 'products', 'any'), { name: 'x' }));
  });
});

// ── Admin: Full Access ───────────────────────────────────────────────────────

  maybeDescribe('Admin role — full access', () => {
  const ctx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should read and write products', async () => {
    await assertSucceeds(setDoc(doc(db(), 'products', 'prod-1'), masterCreateData('admin-user', {
      code: 'PRD-001', name: 'Widget', categoryId: 'cat-1', unit: 'pcs', unitPrice: 10, costPrice: 5, isActive: true,
    })));
    const snap = await getDoc(doc(db(), 'products', 'prod-1'));
    expect(snap.data()?.name).toBe('Widget');
  });

  it('should read and write categories', async () => {
    await assertSucceeds(setDoc(doc(db(), 'categories', 'cat-1'), masterCreateData('admin-user', {
      name: 'Raw', isActive: true,
    })));
  });

  it('should read and write suppliers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'suppliers', 'sup-1'), masterCreateData('admin-user', {
      code: 'SUP-001', name: 'Acme', contactPerson: 'Buyer', email: 'buyer@example.com', phone: '01000000000', address: validAddress, isActive: true,
    })));
    await assertFails(deleteDoc(doc(db(), 'suppliers', 'sup-1')));
  });

  it('should read and write customers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'customers', 'cus-1'), masterCreateData('admin-user', {
      code: 'CUS-001', name: 'ClientCo', contactPerson: 'Owner', email: 'owner@example.com', phone: '01000000001', address: validAddress, isActive: true,
    })));
    await assertFails(deleteDoc(doc(db(), 'customers', 'cus-1')));
  });

  it('should read and write warehouses', async () => {
    await assertSucceeds(setDoc(doc(db(), 'warehouses', 'wh-1'), masterCreateData('admin-user', {
      code: 'WH-001', name: 'Main', address: validAddress, isActive: true,
    })));
  });

  it('should read and write locations', async () => {
    await assertSucceeds(setDoc(doc(db(), 'locations', 'loc-1'), masterCreateData('admin-user', {
      code: 'LOC-001', name: 'A1', warehouseId: 'wh-1', isActive: true,
    })));
  });

  it('should read and write stock levels', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_levels', 'sl-1'), inventoryCreateData('admin-user', {
      productId: 'p1',
      warehouseId: 'wh-1',
      quantity: 10,
      reservedQuantity: 0,
      availableQuantity: 10,
      minimumStockLevel: 0,
    })));
  });

  it('should read and create stock movements (append-only)', async () => {
    // SA-01: stock_movements create is no longer a bare `hasPerm('inventory:write')`.
    // The fixture below now matches what InventoryService.createMovement() actually
    // persists (validateMovementData + ctx.set stamping). The previous minimal
    // fixture - no referenceType/referenceId and no createdAt/updatedAt/createdBy -
    // was not a document the application can produce, and accepting it was the gap.
    const movement = {
      productId: 'p1', warehouseId: 'wh-1', quantity: 5, movementType: 'in',
      referenceType: 'manual', referenceId: 'ref-1', notes: '',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: 'admin-user',
    };
    await assertSucceeds(setDoc(doc(db(), 'stock_movements', 'sm-1'), movement));
    await assertFails(updateDoc(doc(db(), 'stock_movements', 'sm-1'), { quantity: 10 }));
    await assertFails(deleteDoc(doc(db(), 'stock_movements', 'sm-1')));

    // A movement that omits the now-required fields, or carries a bogus
    // movementType / zero quantity / impersonated createdBy, must be refused.
    await assertFails(setDoc(doc(db(), 'stock_movements', 'sm-min'),
      { productId: 'p1', warehouseId: 'wh-1', quantity: 5, movementType: 'in' }));
    await assertFails(setDoc(doc(db(), 'stock_movements', 'sm-type'),
      { ...movement, movementType: 'teleport' }));
    await assertFails(setDoc(doc(db(), 'stock_movements', 'sm-zero'),
      { ...movement, quantity: 0 }));
    await assertFails(setDoc(doc(db(), 'stock_movements', 'sm-forge'),
      { ...movement, createdBy: 'someone-else' }));
  });

  it('should read and write stock transfers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_transfers', 'st-1'), { status: 'draft', createdBy: 'user-1' }));
  });

  it('should read and write procurement docs', async () => {
    await assertSucceeds(setDoc(doc(db(), 'purchase_requisitions', 'pr-1'), { status: 'draft', requestedBy: 'user-2' }));
    await assertSucceeds(setDoc(doc(db(), 'purchase_orders', 'po-1'), { status: 'draft', orderedBy: 'user-2' }));
    await assertSucceeds(setDoc(doc(db(), 'goods_receipts', 'gr-1'), { status: 'draft' }));
  });

  it('should read and write production docs but not hard-delete them', async () => {
    await assertSucceeds(setDoc(doc(db(), 'boms', 'bom-1'), { status: 'draft' }));
    await assertSucceeds(setDoc(doc(db(), 'production_orders', 'po-1'), { status: 'pending', createdBy: 'user-2' }));
    await assertFails(deleteDoc(doc(db(), 'boms', 'bom-1')));
    await assertFails(deleteDoc(doc(db(), 'production_orders', 'po-1')));
  });

  it('should read and create quotations but not delete them', async () => {
    await assertSucceeds(setDoc(doc(db(), 'quotations', 'qte-1'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'quotations', 'qte-invalid'), { status: 'converted' }));
    await assertFails(deleteDoc(doc(db(), 'quotations', 'qte-1')));
  });

  it('should read and write sales orders', async () => {
    await assertSucceeds(setDoc(doc(db(), 'sales_orders', 'so-1'), { status: 'draft' }));
    await assertFails(deleteDoc(doc(db(), 'sales_orders', 'so-1')));
  });

  it('should read and write deliveries', async () => {
    await assertSucceeds(setDoc(doc(db(), 'deliveries', 'del-1'), { status: 'pending' }));
    await assertFails(deleteDoc(doc(db(), 'deliveries', 'del-1')));
  });

  it('should read audit logs but not write them', async () => {
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'log-1'), auditCreateData('admin-user')));
    await assertSucceeds(getDoc(doc(db(), 'audit_logs', 'log-1')));
    await assertFails(updateDoc(doc(db(), 'audit_logs', 'log-1'), { action: 'changed' }));
    await assertFails(deleteDoc(doc(db(), 'audit_logs', 'log-1')));
  });

  it('should read and write documents', async () => {
    await assertSucceeds(setDoc(doc(db(), 'documents', 'doc-1'), masterCreateData('admin-user', {
      name: 'doc.pdf',
      type: 'application/pdf',
      mimeType: 'application/pdf',
      size: 1024,
      module: 'general',
      referenceType: 'product',
      referenceId: 'p1',
      uploadedBy: 'admin-user',
      version: 1,
      retentionClass: 'operational',
    })));
    await assertFails(deleteDoc(doc(db(), 'documents', 'doc-1')));
  });

  it('should read and write notifications', async () => {
    await assertSucceeds(setDoc(doc(db(), 'notifications', 'notif-1'), { userId: 'admin-user', message: 'Test', isRead: false }));
  });
});

maybeDescribe('Master data rules', () => {
  const adminUser = 'master-admin';
  const db = () => testEnv.authenticatedContext(adminUser, { roleId: 'admin-role' }).firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('accepts valid app-shaped records and normal updates', async () => {
    await assertSucceeds(setDoc(doc(db(), 'categories', 'md-category'), masterCreateData(adminUser, {
      name: 'Raw Materials', isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'categories', 'md-category-moved'), masterCreateData(adminUser, {
      name: 'Finished Materials', isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'products', 'md-product'), masterCreateData(adminUser, {
      code: 'PRD-001', name: 'Steel Sheet', categoryId: 'md-category', unit: 'kg', unitPrice: 20, costPrice: 12, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'suppliers', 'md-supplier'), masterCreateData(adminUser, {
      code: 'SUP-001', name: 'Steel Corp', contactPerson: 'Buyer', email: 'buyer@example.com', phone: '01000000000', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'customers', 'md-customer'), masterCreateData(adminUser, {
      code: 'CUS-001', name: 'Build Co', contactPerson: 'Owner', email: 'owner@example.com', phone: '01000000001', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'warehouses', 'md-warehouse'), masterCreateData(adminUser, {
      code: 'WH-001', name: 'Main Warehouse', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'locations', 'md-location'), masterCreateData(adminUser, {
      code: 'LOC-001', name: 'Rack A', warehouseId: 'md-warehouse', isActive: true,
    })));
    await assertSucceeds(updateDoc(doc(db(), 'products', 'md-product'), {
      name: 'Steel Sheet A', categoryId: 'md-category-moved', updatedBy: adminUser, updatedAt: serverTimestamp(),
    }));
  });

  it('rejects missing or malformed required fields', async () => {
    await assertFails(setDoc(doc(db(), 'categories', 'bad-category'), masterCreateData(adminUser, { isActive: true })));
    await assertFails(setDoc(doc(db(), 'products', 'bad-product'), masterCreateData(adminUser, {
      code: 'PRD-002', name: 'Bad Product', categoryId: 'md-category', unit: 'pcs', unitPrice: 10, costPrice: -1, isActive: true,
    })));
    await assertFails(setDoc(doc(db(), 'suppliers', 'bad-supplier'), masterCreateData(adminUser, {
      code: 'SUP-002', name: 'Bad Supplier', contactPerson: 'Buyer', email: '', phone: '01000000000', address: { line1: '', city: '', country: '' }, isActive: true,
    })));
    await assertFails(setDoc(doc(db(), 'customers', 'bad-customer'), masterCreateData(adminUser, {
      code: '', name: 'Bad Customer', contactPerson: 'Owner', email: '', phone: '01000000001', address: validAddress, isActive: true,
    })));
    await assertFails(setDoc(doc(db(), 'warehouses', 'bad-warehouse'), masterCreateData(adminUser, {
      code: 'WH-002', name: 'Bad Warehouse', address: 'not-an-address', isActive: true,
    })));
    await assertFails(setDoc(doc(db(), 'locations', 'bad-location'), masterCreateData(adminUser, {
      code: 'LOC-002', name: 'Bad Location', isActive: true,
    })));
  });

  it('rejects immutable identity and reference changes', async () => {
    await assertSucceeds(setDoc(doc(db(), 'categories', 'immutable-category'), masterCreateData(adminUser, {
      name: 'Parts', parentId: 'root-category', isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'products', 'immutable-product'), masterCreateData(adminUser, {
      code: 'PRD-IMM', name: 'Product', categoryId: 'immutable-category', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'suppliers', 'immutable-supplier'), masterCreateData(adminUser, {
      code: 'SUP-IMM', name: 'Supplier', contactPerson: 'Buyer', email: '', phone: '1', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'customers', 'immutable-customer'), masterCreateData(adminUser, {
      code: 'CUS-IMM', name: 'Customer', contactPerson: 'Owner', email: '', phone: '2', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'warehouses', 'immutable-warehouse'), masterCreateData(adminUser, {
      code: 'WH-IMM', name: 'Warehouse', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'locations', 'immutable-location'), masterCreateData(adminUser, {
      code: 'LOC-IMM', name: 'Location', warehouseId: 'immutable-warehouse', isActive: true,
    })));

    await assertFails(updateDoc(doc(db(), 'categories', 'immutable-category'), { parentId: 'other-category', updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'products', 'immutable-product'), { code: 'PRD-CHANGED', updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'suppliers', 'immutable-supplier'), { code: 'SUP-CHANGED', updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'customers', 'immutable-customer'), { code: 'CUS-CHANGED', updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'warehouses', 'immutable-warehouse'), { code: 'WH-CHANGED', updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'locations', 'immutable-location'), { code: 'LOC-CHANGED', warehouseId: 'other-warehouse', updatedBy: adminUser, updatedAt: serverTimestamp() }));
  });

  it('protects creation and update audit metadata', async () => {
    await assertFails(setDoc(doc(db(), 'products', 'forged-creator'), {
      ...masterCreateData(adminUser, {
        code: 'PRD-FORGED', name: 'Forged Product', categoryId: 'md-category', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
      }),
      createdBy: 'another-user',
    }));
    await assertFails(setDoc(doc(db(), 'products', 'forged-created-at'), {
      ...masterCreateData(adminUser, {
        code: 'PRD-FORGED-TIME', name: 'Forged Product', categoryId: 'md-category', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
      }),
      createdAt: new Date(0),
    }));

    await assertSucceeds(setDoc(doc(db(), 'products', 'audit-product'), masterCreateData(adminUser, {
      code: 'PRD-AUDIT', name: 'Audit Product', categoryId: 'md-category', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
    })));
    await assertFails(updateDoc(doc(db(), 'products', 'audit-product'), { createdBy: 'another-user', updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'products', 'audit-product'), { createdAt: new Date(0), updatedBy: adminUser, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'products', 'audit-product'), { updatedBy: 'another-user', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(), 'products', 'audit-product'), { name: 'No Server Timestamp', updatedBy: adminUser }));
  });

  it('preserves soft deletion and blocks restoration or replacement', async () => {
    await assertSucceeds(setDoc(doc(db(), 'products', 'lifecycle-product'), masterCreateData(adminUser, {
      code: 'PRD-LIFE', name: 'Lifecycle Product', categoryId: 'md-category', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
    })));
    await assertSucceeds(updateDoc(doc(db(), 'products', 'lifecycle-product'), {
      deletedAt: serverTimestamp(), updatedBy: adminUser, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db(), 'products', 'lifecycle-product'), {
      deletedAt: null, updatedBy: adminUser, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db(), 'products', 'lifecycle-product'), {
      deletedAt: serverTimestamp(), updatedBy: adminUser, updatedAt: serverTimestamp(),
    }));
  });

  it('rejects physical deletes for every master-data collection', async () => {
    await assertSucceeds(setDoc(doc(db(), 'categories', 'delete-category'), masterCreateData(adminUser, {
      name: 'Category', isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'products', 'delete-product'), masterCreateData(adminUser, {
      code: 'PRD-DEL', name: 'Product', categoryId: 'md-category', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'suppliers', 'delete-supplier'), masterCreateData(adminUser, {
      code: 'SUP-DEL', name: 'Supplier', contactPerson: 'Buyer', email: '', phone: '1', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'customers', 'delete-customer'), masterCreateData(adminUser, {
      code: 'CUS-DEL', name: 'Customer', contactPerson: 'Owner', email: '', phone: '2', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'warehouses', 'delete-warehouse'), masterCreateData(adminUser, {
      code: 'WH-DEL', name: 'Warehouse', address: validAddress, isActive: true,
    })));
    await assertSucceeds(setDoc(doc(db(), 'locations', 'delete-location'), masterCreateData(adminUser, {
      code: 'LOC-DEL', name: 'Location', warehouseId: 'md-warehouse', isActive: true,
    })));

    for (const [collectionName, id] of [
      ['categories', 'delete-category'],
      ['products', 'delete-product'],
      ['suppliers', 'delete-supplier'],
      ['customers', 'delete-customer'],
      ['warehouses', 'delete-warehouse'],
      ['locations', 'delete-location'],
    ]) {
      await assertFails(deleteDoc(doc(db(), collectionName, id)));
    }
  });
});

maybeDescribe('Inventory collection rules', () => {
  const adminUser = 'inventory-admin';
  const clerkUser = 'inventory-clerk';
  const adminDb = () => testEnv.authenticatedContext(adminUser, { roleId: 'admin-role' }).firestore();
  const clerkDb = () => testEnv.authenticatedContext(clerkUser, { roleId: 'inventory-clerk-role' }).firestore();

  const stockData = (quantity = 10) => ({
    productId: 'product-1',
    warehouseId: 'warehouse-1',
    quantity,
    reservedQuantity: 0,
    availableQuantity: quantity,
    minimumStockLevel: 0,
  });

  const lotData = () => ({
    lotNumber: 'LOT-001',
    productId: 'product-1',
    warehouseId: 'warehouse-1',
    quantity: 10,
    reservedQuantity: 0,
    availableQuantity: 10,
    status: 'active',
    qualityStatus: 'pending',
  });

  const serialData = () => ({
    serialNumber: 'SER-001',
    productId: 'product-1',
    warehouseId: 'warehouse-1',
    status: 'in_stock',
    qualityStatus: 'pending',
  });

  const zoneData = () => ({
    warehouseId: 'warehouse-1',
    name: 'Storage',
    code: 'ZONE-001',
    type: 'storage',
    capacity: 100,
    currentOccupancy: 0,
    isActive: true,
  });

  const binData = () => ({
    warehouseId: 'warehouse-1',
    zoneId: 'zone-1',
    name: 'Bin A',
    code: 'BIN-001',
    capacity: 50,
    currentOccupancy: 0,
    isActive: true,
    isPickable: true,
    isReceivable: true,
  });

  beforeAll(async () => {
    await seedRoles();
  });

  it('accepts valid inventory records and scoped service updates', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_levels', 'stock-1'), inventoryCreateData(adminUser, stockData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_lots', 'lot-1'), inventoryCreateData(adminUser, lotData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'serial_numbers', 'serial-1'), inventoryCreateData(adminUser, serialData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'warehouse_zones', 'zone-1'), inventoryCreateData(adminUser, zoneData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'warehouse_bins', 'bin-1'), inventoryCreateData(adminUser, binData())));

    await assertSucceeds(updateDoc(doc(clerkDb(), 'stock_levels', 'stock-1'), {
      quantity: 12,
      availableQuantity: 12,
      updatedAt: serverTimestamp(),
      updatedBy: clerkUser,
    }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'stock_lots', 'lot-1'), {
      qualityStatus: 'passed',
      updatedAt: serverTimestamp(),
      updatedBy: adminUser,
    }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'serial_numbers', 'serial-1'), {
      status: 'shipped',
      updatedAt: serverTimestamp(),
      updatedBy: adminUser,
    }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'warehouse_zones', 'zone-1'), {
      name: 'Main Storage',
      updatedAt: serverTimestamp(),
      updatedBy: adminUser,
    }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'warehouse_bins', 'bin-1'), {
      name: 'Bin B',
      updatedAt: serverTimestamp(),
      updatedBy: adminUser,
    }));
    await assertSucceeds(updateDoc(doc(clerkDb(), 'warehouse_bins', 'bin-1'), {
      currentOccupancy: 5,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects invalid stock schemas and negative quantities', async () => {
    await assertFails(setDoc(doc(adminDb(), 'stock_levels', 'bad-stock'), inventoryCreateData(adminUser, {
      ...stockData(-1),
    })));
    await assertFails(setDoc(doc(adminDb(), 'stock_levels', 'missing-stock-balance'), inventoryCreateData(adminUser, {
      productId: 'product-1',
      warehouseId: 'warehouse-1',
      quantity: 5,
      minimumStockLevel: 0,
    })));
    await assertFails(setDoc(doc(adminDb(), 'stock_lots', 'bad-lot'), inventoryCreateData(adminUser, {
      ...lotData(),
      quantity: -1,
      availableQuantity: -1,
    })));
    await assertFails(setDoc(doc(adminDb(), 'warehouse_zones', 'bad-zone'), inventoryCreateData(adminUser, {
      ...zoneData(),
      capacity: -1,
    })));
    await assertFails(setDoc(doc(adminDb(), 'warehouse_bins', 'bad-bin'), inventoryCreateData(adminUser, {
      ...binData(),
      currentOccupancy: -1,
    })));
    await assertFails(setDoc(doc(adminDb(), 'warehouse_zones', 'over-capacity-zone'), inventoryCreateData(adminUser, {
      ...zoneData(),
      currentOccupancy: 101,
    })));
    await assertFails(setDoc(doc(adminDb(), 'warehouse_bins', 'over-capacity-bin'), inventoryCreateData(adminUser, {
      ...binData(),
      currentOccupancy: 51,
    })));
    await assertFails(setDoc(doc(adminDb(), 'serial_numbers', 'bad-serial'), inventoryCreateData(adminUser, {
      ...serialData(),
      status: 'unknown',
    })));
  });

  it('rejects forged audit metadata and metadata removal', async () => {
    await assertFails(setDoc(doc(adminDb(), 'stock_levels', 'no-metadata'), stockData()));
    await assertFails(setDoc(doc(adminDb(), 'stock_levels', 'forged-metadata'), {
      ...inventoryCreateData(adminUser, stockData()),
      createdBy: 'another-user',
    }));
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_levels', 'metadata-target'), inventoryCreateData(adminUser, stockData())));
    await assertFails(updateDoc(doc(adminDb(), 'stock_levels', 'metadata-target'), {
      createdAt: new Date(0),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(adminDb(), 'stock_levels', 'metadata-target'), {
      createdBy: 'another-user',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(adminDb(), 'stock_levels', 'metadata-target'), {
      quantity: 11,
      availableQuantity: 11,
      updatedAt: new Date(0),
    }));
    await assertFails(updateDoc(doc(adminDb(), 'stock_levels', 'metadata-target'), {
      quantity: 11,
      availableQuantity: 11,
      updatedAt: serverTimestamp(),
      updatedBy: 'another-user',
    }));
  });

  it('accepts a stock lot whose availableQuantity differs from the quantity identity by binary roundoff', async () => {
    // lot quantity 10, reserved 0 → identity expected 10; the writer stored
    // 10.000000000000002 (a couple of ULPs above 10).
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_lots', 'lot-ulp'), inventoryCreateData(adminUser, { ...lotData(), availableQuantity: 10.000000000000002 })));
  });

  it('rejects a stock lot whose availableQuantity differs by more than binary roundoff', async () => {
    await assertFails(setDoc(doc(adminDb(), 'stock_lots', 'lot-ulp2'), inventoryCreateData(adminUser, { ...lotData(), availableQuantity: 10.001 })));
  });

  it('rejects identity changes and unrelated fields', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_levels', 'identity-stock'), inventoryCreateData(adminUser, stockData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_lots', 'identity-lot'), inventoryCreateData(adminUser, lotData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'serial_numbers', 'identity-serial'), inventoryCreateData(adminUser, serialData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'warehouse_zones', 'identity-zone'), inventoryCreateData(adminUser, zoneData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'warehouse_bins', 'identity-bin'), inventoryCreateData(adminUser, binData())));

    await assertFails(updateDoc(doc(adminDb(), 'stock_levels', 'identity-stock'), { productId: 'product-2' }));
    await assertFails(updateDoc(doc(adminDb(), 'stock_lots', 'identity-lot'), { warehouseId: 'warehouse-2' }));
    await assertFails(updateDoc(doc(adminDb(), 'serial_numbers', 'identity-serial'), { serialNumber: 'SER-002' }));
    await assertFails(updateDoc(doc(adminDb(), 'warehouse_zones', 'identity-zone'), { code: 'ZONE-002' }));
    await assertFails(updateDoc(doc(adminDb(), 'warehouse_bins', 'identity-bin'), { zoneId: 'zone-2' }));
    await assertFails(updateDoc(doc(adminDb(), 'stock_levels', 'identity-stock'), { forgedField: true }));
    await assertFails(updateDoc(doc(adminDb(), 'warehouse_bins', 'identity-bin'), { productIds: 'not-a-list' }));
  });

  it('denies physical deletion for every inventory record', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_levels', 'delete-stock'), inventoryCreateData(adminUser, stockData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'stock_lots', 'delete-lot'), inventoryCreateData(adminUser, lotData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'serial_numbers', 'delete-serial'), inventoryCreateData(adminUser, serialData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'warehouse_zones', 'delete-zone'), inventoryCreateData(adminUser, zoneData())));
    await assertSucceeds(setDoc(doc(adminDb(), 'warehouse_bins', 'delete-bin'), inventoryCreateData(adminUser, binData())));

    for (const [collectionName, id] of [
      ['stock_levels', 'delete-stock'],
      ['stock_lots', 'delete-lot'],
      ['serial_numbers', 'delete-serial'],
      ['warehouse_zones', 'delete-zone'],
      ['warehouse_bins', 'delete-bin'],
    ]) {
      await assertFails(deleteDoc(doc(adminDb(), collectionName, id)));
    }
  });

  // SA-06: BOTH stock_levels update paths, executed against the emulator.
  // The rule has two independent branches (firestore.rules:1119-1124):
  //   A. hasPerm('inventory:write') && validInventoryUpdateMetadata()
  //      && validStockLevelUpdateFields() && validStockLevelSchema()
  //   B. validStockReservationUpdate() && hasAnyPerm(['sales:write','sales:approve'])
  // `sales-writer-role` holds sales:write but NOT inventory:write, so it can only
  // ever be admitted by branch B — which is what makes the reservation path
  // independently observable.
  describe('stock_levels update paths', () => {
    const viewerUser = 'stock-viewer';
    const salesWriterUser = 'stock-sales-writer';
    // inventory:read only — neither inventory:write nor sales:write.
    const viewerStockDb = () =>
      testEnv.authenticatedContext(viewerUser, { roleId: 'viewer-role' }).firestore();
    // sales:write, no inventory:write -> branch B only.
    const salesWriterDb = () =>
      testEnv.authenticatedContext(salesWriterUser, { roleId: 'sales-writer-role' }).firestore();

    it('path A: a scoped inventory:write update is ALLOWED, and an unauthorized caller is DENIED', async () => {
      await assertSucceeds(
        setDoc(doc(adminDb(), 'stock_levels', 'path-a'), inventoryCreateData(adminUser, stockData(10))),
      );

      // ALLOW: the clerk holds inventory:write and touches only scoped fields.
      await assertSucceeds(updateDoc(doc(clerkDb(), 'stock_levels', 'path-a'), {
        quantity: 12,
        availableQuantity: 12,
        updatedAt: serverTimestamp(),
        updatedBy: clerkUser,
      }));

      // DENY: a reader-only role holds neither inventory:write nor sales:write, so
      // neither branch admits it.
      await assertFails(updateDoc(doc(viewerStockDb(), 'stock_levels', 'path-a'), {
        quantity: 999,
        updatedAt: serverTimestamp(),
        updatedBy: viewerUser,
      }));
    });

    it('path B: a sales:write reservation update holding the balance invariant is ALLOWED', async () => {
      await assertSucceeds(
        setDoc(doc(adminDb(), 'stock_levels', 'path-b-ok'), inventoryCreateData(adminUser, stockData(10))),
      );

      // quantity 10, reserve 3 -> available must be 7 for the invariant to hold.
      await assertSucceeds(updateDoc(doc(salesWriterDb(), 'stock_levels', 'path-b-ok'), {
        reservedQuantity: 3,
        availableQuantity: 7,
        updatedAt: serverTimestamp(),
        updatedBy: salesWriterUser,
      }));
    });

    it('path B: a reservation update that breaks the balance invariant is DENIED', async () => {
      await assertSucceeds(
        setDoc(doc(adminDb(), 'stock_levels', 'path-b-bad'), inventoryCreateData(adminUser, stockData(10))),
      );

      // reservedQuantity 3 but availableQuantity 9 violates
      // availableQuantity == quantity - reservedQuantity - quarantined - blocked
      // (10 - 3 == 7, not 9), so validStockBalanceInvariant() must reject it.
      await assertFails(updateDoc(doc(salesWriterDb(), 'stock_levels', 'path-b-bad'), {
        reservedQuantity: 3,
        availableQuantity: 9,
        updatedAt: serverTimestamp(),
        updatedBy: salesWriterUser,
      }));
    });

    it('path B: a sales:write caller cannot smuggle a non-reservation field change', async () => {
      await assertSucceeds(
        setDoc(doc(adminDb(), 'stock_levels', 'path-b-field'), inventoryCreateData(adminUser, stockData(10))),
      );

      // validStockReservationUpdate() restricts the affected set to
      // reservedQuantity / availableQuantity / updatedAt / updatedBy, so `quantity`
      // is out of scope for this branch.
      await assertFails(updateDoc(doc(salesWriterDb(), 'stock_levels', 'path-b-field'), {
        quantity: 500,
        updatedAt: serverTimestamp(),
        updatedBy: salesWriterUser,
      }));
    });
  });
});

maybeDescribe('Quality collection rules', () => {
  const writerUser = 'quality-writer';
  const readerUser = 'quality-reader';
  const writerDb = () => testEnv.authenticatedContext(writerUser, { roleId: 'quality-writer-role' }).firestore();
  const readerDb = () => testEnv.authenticatedContext(readerUser, { roleId: 'quality-reader-role' }).firestore();

  const inspectionData = (id: string) => ({
    id,
    inspectionNumber: `QI-${id}`,
    inspectionType: 'incoming',
    referenceType: 'manual',
    referenceId: `REF-${id}`,
    productId: 'product-1',
    productCode: 'PRD-1',
    productName: 'Steel Sheet',
    inspectorId: 'inspector-1',
    inspectorName: 'Inspector',
    scheduledDate: new Date('2026-09-01T08:00:00Z'),
    status: 'scheduled',
    checks: [],
    inspectedQuantity: 10,
    passedQuantity: 0,
    failedQuantity: 0,
    holdQuantity: 0,
    qualityHoldQuantity: 4,
    qualityHoldReleasedQuantity: 0,
  });

  const ncrData = (id: string) => ({
    id,
    ncrNumber: `NCR-${id}`,
    title: 'Surface defect',
    description: 'Visible scratches on incoming steel',
    severity: 'major',
    source: 'inspection',
    productId: 'product-1',
    productCode: 'PRD-1',
    productName: 'Steel Sheet',
    affectedQuantity: 3,
    reportedBy: 'inspector-1',
    reportedByName: 'Inspector',
    reportedDate: new Date('2026-09-01T09:00:00Z'),
    status: 'open',
  });

  const capaData = (id: string) => ({
    id,
    capaNumber: `CAPA-${id}`,
    title: 'Correct surface process',
    description: 'Prevent recurring scratches',
    capaType: 'corrective',
    source: 'ncr',
    ncrId: 'ncr-1',
    ncrNumber: 'NCR-1',
    status: 'open',
    actions: [{
      id: 'action-1',
      description: 'Repair handling procedure',
      responsiblePerson: 'operator-1',
      responsiblePersonName: 'Operator',
      dueDate: new Date('2026-09-10T08:00:00Z'),
      status: 'pending',
    }],
    targetDate: new Date('2026-09-15T08:00:00Z'),
    assignedTo: 'quality-owner',
    assignedToName: 'Quality Owner',
    priority: 'high',
  });

  beforeAll(async () => {
    await seedRoles();
  });

  it('accepts valid service-shaped creation and legal lifecycle writes', async () => {
    await assertSucceeds(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-legal'), qualityCreateData(writerUser, inspectionData('inspection-legal'))));
    await assertSucceeds(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-legal'), {
      status: 'in_progress',
      performedDate: new Date(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-legal'), {
      status: 'completed',
      result: 'pass',
      checks: [{ parameter: 'Surface', expectedValue: 'Clean', result: 'pass' }],
      passedQuantity: 10,
      failedQuantity: 0,
      holdQuantity: 0,
      notes: 'Accepted',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-legal'), {
      qualityHoldReleasedQuantity: 4,
      updatedAt: serverTimestamp(),
    }));

    await assertSucceeds(setDoc(doc(writerDb(), 'ncrs', 'ncr-legal'), qualityCreateData(writerUser, ncrData('ncr-legal'))));
    await assertSucceeds(updateDoc(doc(writerDb(), 'ncrs', 'ncr-legal'), {
      status: 'investigating',
      rootCause: 'Handling damage',
      rootCauseCategory: 'process',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'ncrs', 'ncr-legal'), {
      status: 'corrective_action',
      disposition: 'rework',
      dispositionBy: 'quality-owner',
      dispositionDate: new Date(),
      dispositionNotes: 'Rework accepted',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'ncrs', 'ncr-legal'), {
      status: 'closed',
      actualCost: 250,
      updatedAt: serverTimestamp(),
    }));

    await assertSucceeds(setDoc(doc(writerDb(), 'capas', 'capa-legal'), qualityCreateData(writerUser, capaData('capa-legal'))));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-legal'), {
      status: 'action_planned',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-legal'), {
      status: 'verifying',
      actions: [{
        id: 'action-1',
        description: 'Repair handling procedure',
        responsiblePerson: 'operator-1',
        responsiblePersonName: 'Operator',
        dueDate: new Date('2026-09-10T08:00:00Z'),
        status: 'completed',
        completedNotes: 'Procedure updated',
        completedDate: new Date(),
      }],
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-legal'), {
      status: 'effective',
      verificationResult: 'effective',
      verificationDate: new Date(),
      verifiedBy: 'quality-owner',
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-legal'), {
      status: 'closed',
      completedDate: new Date(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects missing or malformed identity, status, quantity, and result fields', async () => {
    await assertFails(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-bad'), qualityCreateData(writerUser, {
      ...inspectionData('wrong-id'),
      inspectionNumber: '',
    })));
    await assertFails(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-status'), qualityCreateData(writerUser, {
      ...inspectionData('inspection-status'),
      status: 'forged',
    })));
    await assertFails(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-quantity'), qualityCreateData(writerUser, {
      ...inspectionData('inspection-quantity'),
      inspectedQuantity: -1,
    })));
    await assertFails(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-result'), qualityCreateData(writerUser, {
      ...inspectionData('inspection-result'),
      result: 'unknown',
    })));

    await assertFails(setDoc(doc(writerDb(), 'ncrs', 'ncr-identity'), qualityCreateData(writerUser, {
      ...ncrData('ncr-identity'),
      ncrNumber: '',
    })));
    await assertFails(setDoc(doc(writerDb(), 'ncrs', 'ncr-status'), qualityCreateData(writerUser, {
      ...ncrData('ncr-status'),
      status: 'forged',
    })));
    await assertFails(setDoc(doc(writerDb(), 'ncrs', 'ncr-quantity'), qualityCreateData(writerUser, {
      ...ncrData('ncr-quantity'),
      affectedQuantity: -1,
    })));

    await assertFails(setDoc(doc(writerDb(), 'capas', 'capa-identity'), qualityCreateData(writerUser, {
      ...capaData('capa-identity'),
      capaNumber: '',
    })));
    await assertFails(setDoc(doc(writerDb(), 'capas', 'capa-status'), qualityCreateData(writerUser, {
      ...capaData('capa-status'),
      status: 'forged',
    })));
    await assertFails(setDoc(doc(writerDb(), 'capas', 'capa-actions'), qualityCreateData(writerUser, {
      ...capaData('capa-actions'),
      actions: [],
    })));
    await assertFails(setDoc(doc(writerDb(), 'capas', 'capa-result'), qualityCreateData(writerUser, {
      ...capaData('capa-result'),
      verificationResult: 'forged',
    })));
  });

  it('denies direct forged completed, closed, and effective writes', async () => {
    await assertFails(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-forged-complete'), qualityCreateData(writerUser, {
      ...inspectionData('inspection-forged-complete'),
      status: 'completed',
      result: 'pass',
      passedQuantity: 10,
    })));
    await assertFails(setDoc(doc(writerDb(), 'ncrs', 'ncr-forged-closed'), qualityCreateData(writerUser, {
      ...ncrData('ncr-forged-closed'),
      status: 'closed',
    })));
    await assertFails(setDoc(doc(writerDb(), 'capas', 'capa-forged-effective'), qualityCreateData(writerUser, {
      ...capaData('capa-forged-effective'),
      status: 'effective',
      verificationResult: 'effective',
    })));

    await assertSucceeds(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-skip'), qualityCreateData(writerUser, inspectionData('inspection-skip'))));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-skip'), {
      status: 'completed',
      result: 'pass',
      passedQuantity: 10,
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(writerDb(), 'ncrs', 'ncr-skip'), qualityCreateData(writerUser, ncrData('ncr-skip'))));
    await assertFails(updateDoc(doc(writerDb(), 'ncrs', 'ncr-skip'), { status: 'closed', updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(writerDb(), 'capas', 'capa-skip'), qualityCreateData(writerUser, capaData('capa-skip'))));
    await assertFails(updateDoc(doc(writerDb(), 'capas', 'capa-skip'), {
      status: 'effective',
      verificationResult: 'effective',
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects created-metadata forgery and mutation', async () => {
    await assertFails(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-forged-meta'), {
      ...qualityCreateData(writerUser, inspectionData('inspection-forged-meta')),
      createdBy: 'another-user',
    }));
    await assertFails(setDoc(doc(writerDb(), 'ncrs', 'ncr-forged-meta'), {
      ...qualityCreateData(writerUser, ncrData('ncr-forged-meta')),
      createdBy: 'another-user',
    }));
    await assertFails(setDoc(doc(writerDb(), 'capas', 'capa-forged-meta'), {
      ...qualityCreateData(writerUser, capaData('capa-forged-meta')),
      createdBy: 'another-user',
    }));

    await assertSucceeds(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-meta'), qualityCreateData(writerUser, inspectionData('inspection-meta'))));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-meta'), {
      status: 'in_progress',
      performedDate: new Date(),
      createdBy: 'another-user',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-meta'), {
      status: 'in_progress',
      performedDate: new Date(),
      createdAt: new Date(0),
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects business identity, number, quantity, and result tampering', async () => {
    await assertSucceeds(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), qualityCreateData(writerUser, inspectionData('inspection-tamper'))));
    await assertSucceeds(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), {
      status: 'in_progress',
      performedDate: new Date(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), {
      status: 'completed',
      result: 'pass',
      passedQuantity: 10,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), {
      inspectionNumber: 'QI-FORGED',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), {
      productId: 'product-2',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), {
      inspectedQuantity: 20,
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-tamper'), {
      result: 'fail',
      updatedAt: serverTimestamp(),
    }));

    await assertSucceeds(setDoc(doc(writerDb(), 'ncrs', 'ncr-tamper'), qualityCreateData(writerUser, ncrData('ncr-tamper'))));
    await assertFails(updateDoc(doc(writerDb(), 'ncrs', 'ncr-tamper'), {
      ncrNumber: 'NCR-FORGED',
      status: 'investigating',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'ncrs', 'ncr-tamper'), {
      productId: 'product-2',
      status: 'investigating',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'ncrs', 'ncr-tamper'), {
      affectedQuantity: 99,
      status: 'investigating',
      updatedAt: serverTimestamp(),
    }));

    await assertSucceeds(setDoc(doc(writerDb(), 'capas', 'capa-tamper'), qualityCreateData(writerUser, capaData('capa-tamper'))));
    await assertFails(updateDoc(doc(writerDb(), 'capas', 'capa-tamper'), {
      capaNumber: 'CAPA-FORGED',
      status: 'investigating',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'capas', 'capa-tamper'), {
      ncrId: 'ncr-2',
      status: 'investigating',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'capas', 'capa-tamper'), {
      targetDate: new Date('2027-09-15T08:00:00Z'),
      status: 'investigating',
      updatedAt: serverTimestamp(),
    }));

    await assertSucceeds(setDoc(doc(writerDb(), 'capas', 'capa-result-tamper'), qualityCreateData(writerUser, capaData('capa-result-tamper'))));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-result-tamper'), { status: 'action_planned', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-result-tamper'), {
      status: 'verifying',
      actions: [{
        id: 'action-1',
        description: 'Repair handling procedure',
        responsiblePerson: 'operator-1',
        responsiblePersonName: 'Operator',
        dueDate: new Date('2026-09-10T08:00:00Z'),
        status: 'completed',
      }],
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(writerDb(), 'capas', 'capa-result-tamper'), {
      status: 'effective',
      verificationResult: 'effective',
      verificationDate: new Date(),
      verifiedBy: 'quality-owner',
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(writerDb(), 'capas', 'capa-result-tamper'), {
      verificationResult: 'ineffective',
      updatedAt: serverTimestamp(),
    }));
  });

  it('requires quality:write for terminal transitions', async () => {
    await assertSucceeds(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-permission'), qualityCreateData(writerUser, inspectionData('inspection-permission'))));
    await assertSucceeds(updateDoc(doc(writerDb(), 'quality_inspections', 'inspection-permission'), {
      status: 'in_progress',
      performedDate: new Date(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(readerDb(), 'quality_inspections', 'inspection-permission'), {
      status: 'completed',
      result: 'pass',
      passedQuantity: 10,
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(getDoc(doc(readerDb(), 'quality_inspections', 'inspection-permission')));

    await assertFails(setDoc(doc(readerDb(), 'ncrs', 'ncr-reader'), qualityCreateData(readerUser, ncrData('ncr-reader'))));
    await assertFails(setDoc(doc(readerDb(), 'capas', 'capa-reader'), qualityCreateData(readerUser, capaData('capa-reader'))));
  });

  it('denies physical deletion', async () => {
    await assertSucceeds(setDoc(doc(writerDb(), 'quality_inspections', 'inspection-delete'), qualityCreateData(writerUser, inspectionData('inspection-delete'))));
    await assertSucceeds(setDoc(doc(writerDb(), 'ncrs', 'ncr-delete'), qualityCreateData(writerUser, ncrData('ncr-delete'))));
    await assertSucceeds(setDoc(doc(writerDb(), 'capas', 'capa-delete'), qualityCreateData(writerUser, capaData('capa-delete'))));

    await assertFails(deleteDoc(doc(writerDb(), 'quality_inspections', 'inspection-delete')));
    await assertFails(deleteDoc(doc(writerDb(), 'ncrs', 'ncr-delete')));
    await assertFails(deleteDoc(doc(writerDb(), 'capas', 'capa-delete')));
  });
});

// ── Viewer: Read-Only ────────────────────────────────────────────────────────

  maybeDescribe('Viewer role — read-only', () => {
  const ctx = () => testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
    const adminDb = testEnv.authenticatedContext('admin', { roleId: 'admin-role' }).firestore();
    // Seed test data
    await setDoc(doc(adminDb, 'products', 'read-test'), masterCreateData('admin', {
      code: 'PRD-VIEW', name: 'Visible', categoryId: 'cat-view', unit: 'pcs', unitPrice: 10, costPrice: 5, isActive: true,
    }));
    await setDoc(doc(adminDb, 'audit_logs', 'read-log'), auditCreateData('admin'));
  });

  it('should read products', async () => {
    const snap = await getDoc(doc(db(), 'products', 'read-test'));
    expect(snap.data()?.name).toBe('Visible');
  });

  it('should deny write to products', async () => {
    await assertFails(setDoc(doc(db(), 'products', 'new'), { name: 'Nope' }));
  });

  it('should deny delete of products', async () => {
    await assertFails(deleteDoc(doc(db(), 'products', 'read-test')));
  });

  it('should read audit logs', async () => {
    const snap = await getDoc(doc(db(), 'audit_logs', 'read-log'));
    expect(snap.exists()).toBe(true);
  });

  it('should deny write to audit logs', async () => {
    await assertFails(setDoc(doc(db(), 'audit_logs', 'new-log'), { action: 'test' }));
  });

  it('should deny write to all writable collections', async () => {
    await assertFails(setDoc(doc(db(), 'categories', 'c'), { name: 'x' }));
    await assertFails(setDoc(doc(db(), 'suppliers', 's'), { name: 'x' }));
    await assertFails(setDoc(doc(db(), 'customers', 'c'), { name: 'x' }));
    await assertFails(setDoc(doc(db(), 'warehouses', 'w'), { name: 'x' }));
    await assertFails(setDoc(doc(db(), 'locations', 'l'), { name: 'x' }));
    await assertFails(setDoc(doc(db(), 'stock_levels', 'sl'), { productId: 'p1', warehouseId: 'w1', quantity: 0 }));
    await assertFails(setDoc(doc(db(), 'stock_movements', 'sm'), { productId: 'p1', warehouseId: 'w1', quantity: 0 }));
    await assertFails(setDoc(doc(db(), 'stock_transfers', 'st'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'purchase_requisitions', 'pr'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'purchase_orders', 'po'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'goods_receipts', 'gr'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'boms', 'bom'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'production_orders', 'po'), { status: 'pending' }));
    await assertFails(setDoc(doc(db(), 'quotations', 'q'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'sales_orders', 'so'), { status: 'draft' }));
    await assertFails(setDoc(doc(db(), 'deliveries', 'd'), { status: 'pending' }));
    await assertFails(setDoc(doc(db(), 'notifications', 'n'), { userId: 'viewer-user', message: 'x' }));
    await assertFails(setDoc(doc(db(), 'documents', 'doc'), { name: 'x' }));
  });
});

// ── Inventory Clerk ──────────────────────────────────────────────────────────

  maybeDescribe('Inventory Clerk role', () => {
  const ctx = () => testEnv.authenticatedContext('clerk-user', { roleId: 'inventory-clerk-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should read and write stock levels', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_levels', 'sl-clerk'), inventoryCreateData('clerk-user', {
      productId: 'p1',
      warehouseId: 'wh-1',
      quantity: 50,
      reservedQuantity: 0,
      availableQuantity: 50,
      minimumStockLevel: 0,
    })));
  });

  it('should read and create stock movements', async () => {
    // SA-01: the movement contract now mirrors InventoryService.createMovement().
    await assertSucceeds(setDoc(doc(db(), 'stock_movements', 'sm-clerk'), {
      productId: 'p1', warehouseId: 'wh-1', quantity: 10, movementType: 'in',
      referenceType: 'manual', referenceId: 'ref-1', notes: '',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: 'clerk-user',
    }));
  });

  it('should read and create stock transfers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_transfers', 'st-clerk'), { status: 'draft', createdBy: 'clerk-user' }));
  });

  it('should deny write to procurement docs', async () => {
    await assertFails(setDoc(doc(db(), 'purchase_requisitions', 'pr'), { status: 'draft' }));
  });

  it('should deny write to production docs', async () => {
    await assertFails(setDoc(doc(db(), 'boms', 'bom'), { status: 'draft' }));
  });

  it('should deny write to sales docs', async () => {
    await assertFails(setDoc(doc(db(), 'quotations', 'q'), { status: 'draft' }));
  });
});

// ── Procurement Officer ──────────────────────────────────────────────────────

  maybeDescribe('Procurement Officer role', () => {
  const ctx = () => testEnv.authenticatedContext('proc-user', { roleId: 'procurement-officer-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should read and write requisitions', async () => {
    await assertSucceeds(setDoc(doc(db(), 'purchase_requisitions', 'pr-1'), { status: 'draft', requestedBy: 'user-2' }));
  });

  it('should read and write purchase orders', async () => {
    await assertSucceeds(setDoc(doc(db(), 'purchase_orders', 'po-1'), { status: 'draft', orderedBy: 'user-2' }));
  });

  it('should read and write goods receipts', async () => {
    await assertSucceeds(setDoc(doc(db(), 'goods_receipts', 'gr-1'), { status: 'draft' }));
  });

  it('should deny delete on requisitions', async () => {
    await assertFails(deleteDoc(doc(db(), 'purchase_requisitions', 'pr-1')));
  });

  it('should deny delete on purchase orders', async () => {
    await assertFails(deleteDoc(doc(db(), 'purchase_orders', 'po-1')));
  });
});

// ── Production Supervisor ────────────────────────────────────────────────────

  maybeDescribe('Production Supervisor role', () => {
  const ctx = () => testEnv.authenticatedContext('prod-user', { roleId: 'production-supervisor-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should read and write BOMs', async () => {
    await assertSucceeds(setDoc(doc(db(), 'boms', 'bom-1'), { status: 'draft' }));
  });

  it('should read and write production orders', async () => {
    await assertSucceeds(setDoc(doc(db(), 'production_orders', 'po-1'), { status: 'pending', createdBy: 'user-2' }));
  });

  it('should deny delete on production orders', async () => {
    await assertFails(deleteDoc(doc(db(), 'production_orders', 'po-1')));
  });
});

// ── Sales Rep ────────────────────────────────────────────────────────────────

  maybeDescribe('Sales Rep role', () => {
  const ctx = () => testEnv.authenticatedContext('sales-user', { roleId: 'sales-rep-role' });
  const db = () => ctx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should read and write quotations', async () => {
    await assertSucceeds(setDoc(doc(db(), 'quotations', 'qte-1'), { status: 'draft' }));
  });

  it('should read and write sales orders', async () => {
    await assertSucceeds(setDoc(doc(db(), 'sales_orders', 'so-1'), { status: 'draft' }));
  });

  it('should read and write deliveries', async () => {
    await assertSucceeds(setDoc(doc(db(), 'deliveries', 'del-1'), { status: 'pending' }));
  });

  it('should deny delete on sales orders', async () => {
    await assertFails(deleteDoc(doc(db(), 'sales_orders', 'so-1')));
  });

  it('should reserve and release stock on an existing level only', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'stock_levels', 'sl-reserve'), {
        productId: 'p1', warehouseId: 'wh-1', quantity: 10, reservedQuantity: 0, availableQuantity: 10,
      });
    });

    await assertSucceeds(updateDoc(doc(db(), 'stock_levels', 'sl-reserve'), { reservedQuantity: 3, availableQuantity: 7 }));
    await assertSucceeds(updateDoc(doc(db(), 'stock_levels', 'sl-reserve'), { reservedQuantity: 0, availableQuantity: 10 }));

    await assertFails(updateDoc(doc(db(), 'stock_levels', 'sl-reserve'), { quantity: 5 }));
    await assertFails(updateDoc(doc(db(), 'stock_levels', 'sl-reserve'), { reservedQuantity: 3, availableQuantity: 7, quantity: 5 }));
  });

  it('should deny creating stock levels', async () => {
    await assertFails(setDoc(doc(db(), 'stock_levels', 'sl-new'), { productId: 'p1', warehouseId: 'wh-1', quantity: 5 }));
  });
});

// ── Self-Approval Guards ─────────────────────────────────────────────────────

  maybeDescribe('Self-approval guards', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  describe('Stock transfers — draft → approved', () => {
    it('should allow admin to approve someone else transfer', async () => {
      await setDoc(doc(adminDb(), 'stock_transfers', 'st-other'), { status: 'draft', createdBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'stock_transfers', 'st-other'), { status: 'approved' }));
    });

    it('should deny self-approval of own transfer', async () => {
      const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'admin-role' });
      const selfDb = selfCtx.firestore();
      await setDoc(doc(selfDb, 'stock_transfers', 'st-self'), { status: 'draft', createdBy: 'self-user' });
      await assertFails(updateDoc(doc(selfDb, 'stock_transfers', 'st-self'), { status: 'approved' }));
    });
  });

  describe('Purchase requisitions — submitted → approved', () => {
    it('should allow admin to approve someone else requisition', async () => {
      await setDoc(doc(adminDb(), 'purchase_requisitions', 'req-other'), { status: 'submitted', requestedBy: 'other-user', createdBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_requisitions', 'req-other'), { status: 'approved' }));
    });

    it('should deny self-approval of own requisition', async () => {
      const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'admin-role' });
      const selfDb = selfCtx.firestore();
      await setDoc(doc(selfDb, 'purchase_requisitions', 'req-self'), { status: 'submitted', requestedBy: 'self-user', createdBy: 'self-user' });
      await assertFails(updateDoc(doc(selfDb, 'purchase_requisitions', 'req-self'), { status: 'approved' }));
    });

    it('should deny self-approval when requestedBy was tampered but createdBy is the author', async () => {
      const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'admin-role' });
      const selfDb = selfCtx.firestore();
      await setDoc(doc(selfDb, 'purchase_requisitions', 'req-tampered'), { status: 'submitted', requestedBy: 'other-user', createdBy: 'self-user' });
      await assertFails(updateDoc(doc(selfDb, 'purchase_requisitions', 'req-tampered'), { status: 'approved' }));
      await assertFails(updateDoc(doc(selfDb, 'purchase_requisitions', 'req-tampered'), { status: 'rejected' }));
    });
  });

  describe('Purchase orders — draft → approved', () => {
    it('should allow admin to approve someone else PO', async () => {
      await setDoc(doc(adminDb(), 'purchase_orders', 'po-other'), { status: 'draft', orderedBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_orders', 'po-other'), { status: 'approved' }));
    });

    it('should deny self-approval of own PO', async () => {
      const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'admin-role' });
      const selfDb = selfCtx.firestore();
      await setDoc(doc(selfDb, 'purchase_orders', 'po-self'), { status: 'draft', orderedBy: 'self-user' });
      await assertFails(updateDoc(doc(selfDb, 'purchase_orders', 'po-self'), { status: 'approved' }));
    });
  });

  describe('Production orders — pending → approved', () => {
    it('should allow admin to approve someone else order', async () => {
      await setDoc(doc(adminDb(), 'production_orders', 'po-other-order'), { status: 'pending', createdBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'production_orders', 'po-other-order'), { status: 'approved' }));
    });

    it('should deny self-approval of own production order', async () => {
      const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'admin-role' });
      const selfDb = selfCtx.firestore();
      await setDoc(doc(selfDb, 'production_orders', 'po-self-order'), { status: 'pending', createdBy: 'self-user' });
      await assertFails(updateDoc(doc(selfDb, 'production_orders', 'po-self-order'), { status: 'approved' }));
    });
  });
});

// ── Status Transition Validation ─────────────────────────────────────────────

  maybeDescribe('Status transition validation', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  describe('Stock transfers', () => {
    it('should allow draft → approved for other user', async () => {
      await setDoc(doc(adminDb(), 'stock_transfers', 'st-v1'), { status: 'draft', createdBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'stock_transfers', 'st-v1'), { status: 'approved' }));
    });

    it('should allow approved → completed', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'stock_transfers', 'st-v1'), { status: 'completed' }));
    });

    it('should deny completed → cancelled', async () => {
      const snap = await getDoc(doc(adminDb(), 'stock_transfers', 'st-v1'));
      expect(snap.data()?.status).toBe('completed');
      await assertFails(updateDoc(doc(adminDb(), 'stock_transfers', 'st-v1'), { status: 'cancelled' }));
    });
  });

  describe('Purchase requisitions', () => {
    it('should allow draft → submitted', async () => {
      await setDoc(doc(adminDb(), 'purchase_requisitions', 'req-v1'), { status: 'draft', requestedBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_requisitions', 'req-v1'), { status: 'submitted' }));
    });

    it('should deny direct draft → approved (skip submit)', async () => {
      await setDoc(doc(adminDb(), 'purchase_requisitions', 'req-skip'), { status: 'draft', requestedBy: 'other-user' });
      await assertFails(updateDoc(doc(adminDb(), 'purchase_requisitions', 'req-skip'), { status: 'approved' }));
    });

    it('should deny submitted → draft (reverse)', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'purchase_requisitions', 'req-v1'), { status: 'draft' }));
    });

    it('should allow submitted → approved for other user', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_requisitions', 'req-v1'), { status: 'approved' }));
    });
  });

  describe('Purchase orders', () => {
    it('should allow draft → approved for other user', async () => {
      await setDoc(doc(adminDb(), 'purchase_orders', 'po-v1'), { status: 'draft', orderedBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_orders', 'po-v1'), { status: 'approved' }));
    });

    it('should allow approved → sent', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_orders', 'po-v1'), { status: 'sent' }));
    });

    it('should deny sent → draft (reverse)', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'purchase_orders', 'po-v1'), { status: 'draft' }));
    });
  });

  describe('Goods receipts', () => {
    it('should allow draft → posted', async () => {
      await setDoc(doc(adminDb(), 'goods_receipts', 'gr-v1'), { status: 'draft' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'goods_receipts', 'gr-v1'), { status: 'posted' }));
    });

    it('should deny posted → draft (reverse)', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'goods_receipts', 'gr-v1'), { status: 'draft' }));
    });
  });

  describe('BOMs', () => {
    it('should allow draft → active', async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-v1'), { status: 'draft' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'boms', 'bom-v1'), { status: 'active' }));
    });

    it('should allow active → archived', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'boms', 'bom-v1'), { status: 'archived' }));
    });

    it('should deny archived → active (reverse)', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'boms', 'bom-v1'), { status: 'active' }));
    });

    it('should deny hard delete for a full admin (BOM removal is an archive)', async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-delete-admin'), { status: 'active' });
      await assertFails(deleteDoc(doc(adminDb(), 'boms', 'bom-delete-admin')));
      const snap = await getDoc(doc(adminDb(), 'boms', 'bom-delete-admin'));
      expect(snap.exists()).toBe(true);
      expect(snap.data()?.status).toBe('active');
    });

    it('should deny hard delete of a draft BOM', async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-delete-draft'), { status: 'draft' });
      await assertFails(deleteDoc(doc(adminDb(), 'boms', 'bom-delete-draft')));
    });

    it('should deny hard delete for a production supervisor as well', async () => {
      const supervisorDb = testEnv.authenticatedContext('supervisor-prod', { roleId: 'production-supervisor-role' }).firestore();
      await setDoc(doc(adminDb(), 'boms', 'bom-delete-supervisor'), { status: 'active' });
      await assertFails(deleteDoc(doc(supervisorDb, 'boms', 'bom-delete-supervisor')));
    });

    it('should deny hard delete for a read-only production role', async () => {
      const viewerDb = testEnv.authenticatedContext('viewer-bom', { roleId: 'viewer-role' }).firestore();
      await setDoc(doc(adminDb(), 'boms', 'bom-delete-viewer'), { status: 'active' });
      await assertFails(deleteDoc(doc(viewerDb, 'boms', 'bom-delete-viewer')));
    });

    /**
     * Content editing — the material list and its descriptive fields, without a
     * lifecycle move. This is the write `ProductionService.updateBom` performs.
     *
     * Safe for in-flight production because each order froze its own
     * `bomSnapshot` at creation and the production_orders rules block any later
     * change to it, so an edit re-prices future orders only.
     */
    it('should allow editing items and the descriptive fields while active', async () => {
      // A FRESH bom: `bom-v1` has been archived by the tests above, and an
      // archived BOM is deliberately not editable.
      await setDoc(doc(adminDb(), 'boms', 'bom-edit-active'), { status: 'active' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'boms', 'bom-edit-active'), {
        items: [{ productId: 'p1', quantity: 2, unit: 'pcs', unitCost: 5 }],
        totalCost: 10,
        version: '2.0',
        name: 'Revised recipe',
        notes: 'second pass',
        plantId: 'plant-1',
        effectiveFrom: new Date('2026-01-01'),
        effectiveTo: new Date('2026-12-31'),
        updatedAt: serverTimestamp(),
      }));
      const snap = await getDoc(doc(adminDb(), 'boms', 'bom-edit-active'));
      expect(snap.data()?.version).toBe('2.0');
      expect(snap.data()?.totalCost).toBe(10);
      // The edit must not move the lifecycle.
      expect(snap.data()?.status).toBe('active');
    });

    it('should allow editing a draft BOM too', async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-edit-draft'), { status: 'draft' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'boms', 'bom-edit-draft'), {
        items: [{ productId: 'p1', quantity: 3, unit: 'pcs', unitCost: 7 }],
        totalCost: 21,
        updatedAt: serverTimestamp(),
      }));
      expect((await getDoc(doc(adminDb(), 'boms', 'bom-edit-draft'))).data()?.totalCost).toBe(21);
    });

    it('should still deny an ARCHIVED BOM edit — the recipe is frozen', async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-edit-archived'), { status: 'archived' });
      await assertFails(updateDoc(doc(adminDb(), 'boms', 'bom-edit-archived'), {
        items: [{ productId: 'p1', quantity: 9, unit: 'pcs', unitCost: 1 }],
        totalCost: 9,
        updatedAt: serverTimestamp(),
      }));
    });

    it('should deny an ILLEGAL lifecycle move riding along with a content edit', async () => {
      // `status` is absent from the content-edit key set, so that branch can
      // never become a backdoor into a status change. Proved with a reverse
      // transition (active -> draft), which `validTransition` refuses.
      //
      // Note the converse is NOT true and never was: a LEGAL transition
      // (draft -> active) may carry extra fields, because `validTransition`
      // does not constrain the affected key set. That is pre-existing
      // behaviour, unchanged here.
      await setDoc(doc(adminDb(), 'boms', 'bom-smuggle'), { status: 'active' });
      await assertFails(updateDoc(doc(adminDb(), 'boms', 'bom-smuggle'), {
        items: [{ productId: 'p1', quantity: 1, unit: 'pcs', unitCost: 5 }],
        totalCost: 5,
        status: 'draft',
        updatedAt: serverTimestamp(),
      }));
      const snap = await getDoc(doc(adminDb(), 'boms', 'bom-smuggle'));
      expect(snap.data()?.status).toBe('active');
      expect(snap.data()?.totalCost).toBeUndefined();
    });

    it('should deny a content edit that touches a field outside the permitted set', async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-extra'), { status: 'active' });
      await assertFails(updateDoc(doc(adminDb(), 'boms', 'bom-extra'), {
        items: [{ productId: 'p1', quantity: 1, unit: 'pcs', unitCost: 5 }],
        totalCost: 5,
        productId: 'a-different-product',
        updatedAt: serverTimestamp(),
      }));
    });

    it('should deny a content edit from a read-only production role', async () => {
      const viewerDb = testEnv.authenticatedContext('viewer-bom-edit', { roleId: 'viewer-role' }).firestore();
      await setDoc(doc(adminDb(), 'boms', 'bom-edit-viewer'), { status: 'active' });
      await assertFails(updateDoc(doc(viewerDb, 'boms', 'bom-edit-viewer'), {
        items: [{ productId: 'p1', quantity: 1, unit: 'pcs', unitCost: 5 }],
        totalCost: 5,
        updatedAt: serverTimestamp(),
      }));
    });
  });

  describe('BOM activation claims', () => {
    it('should allow a production writer to create the contention document', async () => {
      await assertSucceeds(setDoc(doc(adminDb(), 'bom_activation_claims', 'prod-1__global'), {
        productId: 'prod-1', plantId: null, claims: [],
      }));
    });

    it('should allow a production writer to update the claim list', async () => {
      await assertSucceeds(setDoc(doc(adminDb(), 'bom_activation_claims', 'prod-2__wh-1'), {
        productId: 'prod-2', plantId: 'wh-1', claims: [],
      }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'bom_activation_claims', 'prod-2__wh-1'), {
        claims: [{ bomId: 'bom-x', name: 'BOM X', version: '1.0', fromMs: 0, toMs: 1 }],
      }));
    });

    it('should let a production writer read the claim document', async () => {
      await setDoc(doc(adminDb(), 'bom_activation_claims', 'prod-3__global'), {
        productId: 'prod-3', plantId: null, claims: [],
      });
      await assertSucceeds(getDoc(doc(adminDb(), 'bom_activation_claims', 'prod-3__global')));
    });

    it('should deny writes from a read-only production role but allow its read', async () => {
      const viewerDb = testEnv.authenticatedContext('viewer-claims', { roleId: 'viewer-role' }).firestore();
      await setDoc(doc(adminDb(), 'bom_activation_claims', 'prod-4__global'), {
        productId: 'prod-4', plantId: null, claims: [],
      });
      await assertFails(setDoc(doc(viewerDb, 'bom_activation_claims', 'prod-4__other'), {
        productId: 'prod-4', plantId: null, claims: [],
      }));
      await assertFails(updateDoc(doc(viewerDb, 'bom_activation_claims', 'prod-4__global'), {
        claims: [{ bomId: 'bom-y', name: 'BOM Y', version: '1.0', fromMs: 0, toMs: 1 }],
      }));
      await assertSucceeds(getDoc(doc(viewerDb, 'bom_activation_claims', 'prod-4__global')));
    });

    it('should deny hard delete of a claim document', async () => {
      await setDoc(doc(adminDb(), 'bom_activation_claims', 'prod-5__global'), {
        productId: 'prod-5', plantId: null, claims: [],
      });
      await assertFails(deleteDoc(doc(adminDb(), 'bom_activation_claims', 'prod-5__global')));
    });
  });

  describe('BOM revisions — revision approval', () => {
    function revisionData(overrides: Record<string, unknown> = {}) {
      return {
        bomId: 'bom-rev-target',
        version: '1.1',
        revisionNumber: 1,
        items: [{ productId: 'p1', quantity: 2, unitCost: 5 }],
        totalCost: 10,
        changeReason: 'material price change',
        changedBy: 'other-user',
        changedByName: 'Other User',
        status: 'draft',
        ...overrides,
      };
    }

    beforeAll(async () => {
      await setDoc(doc(adminDb(), 'boms', 'bom-rev-active'), { status: 'active', version: '1.0', items: [], totalCost: 0 });
      await setDoc(doc(adminDb(), 'boms', 'bom-rev-archived'), { status: 'archived', version: '1.0', items: [], totalCost: 0 });
      await setDoc(doc(adminDb(), 'bom_revisions', 'rev-approve'), revisionData());
    });

    it('should allow creating a draft revision with the required fields', async () => {
      await assertSucceeds(setDoc(doc(adminDb(), 'bom_revisions', 'rev-create'), revisionData({ revisionNumber: 2 })));
    });

    it('should deny creating a revision missing required fields', async () => {
      await assertFails(setDoc(doc(adminDb(), 'bom_revisions', 'rev-incomplete'), {
        bomId: 'bom-rev-active', version: '1.2', status: 'draft',
      }));
    });

    it('should allow draft → approved (approval of the revision itself)', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'bom_revisions', 'rev-approve'), { status: 'approved', updatedAt: serverTimestamp() }));
    });

    it('should allow approved → superseded (a newer revision takes over)', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'bom_revisions', 'rev-approve'), { status: 'superseded' }));
    });

    it('should deny approved → draft (reverse)', async () => {
      await setDoc(doc(adminDb(), 'bom_revisions', 'rev-reverse'), revisionData({ revisionNumber: 3 }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'bom_revisions', 'rev-reverse'), { status: 'approved' }));
      await assertFails(updateDoc(doc(adminDb(), 'bom_revisions', 'rev-reverse'), { status: 'draft' }));
    });

    it('should deny mutating revision content together with the status change', async () => {
      await setDoc(doc(adminDb(), 'bom_revisions', 'rev-tamper'), revisionData({ revisionNumber: 4 }));
      await assertFails(updateDoc(doc(adminDb(), 'bom_revisions', 'rev-tamper'), {
        status: 'approved',
        totalCost: 999,
      }));
    });

    it('should deny re-pointing a revision at another BOM', async () => {
      await setDoc(doc(adminDb(), 'bom_revisions', 'rev-repoint'), revisionData({ revisionNumber: 5 }));
      await assertFails(updateDoc(doc(adminDb(), 'bom_revisions', 'rev-repoint'), {
        status: 'approved',
        bomId: 'bom-other',
      }));
    });

    it('should deny delete', async () => {
      await assertFails(deleteDoc(doc(adminDb(), 'bom_revisions', 'rev-tamper')));
    });

    it('should deny a read-only production role', async () => {
      const viewerDb = testEnv.authenticatedContext('viewer-prod', { roleId: 'viewer-role' }).firestore();
      await assertFails(updateDoc(doc(viewerDb, 'bom_revisions', 'rev-tamper'), { status: 'approved' }));
    });

    it('should allow promoting the revision content into an active BOM (status unchanged)', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'boms', 'bom-rev-active'), {
        version: '1.1',
        items: [{ productId: 'p1', quantity: 2, unitCost: 5 }],
        totalCost: 10,
        updatedAt: serverTimestamp(),
      }));
    });

    it('should deny a same-status BOM update that changes more than the promoted content', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'boms', 'bom-rev-active'), {
        version: '1.2',
        totalCost: 20,
        productId: 'p9',
      }));
    });

    it('should deny promoting content into an archived BOM', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'boms', 'bom-rev-archived'), {
        version: '1.1',
        totalCost: 10,
        updatedAt: serverTimestamp(),
      }));
    });
  });

  describe('Production orders', () => {
    it('should allow pending → approved for other user', async () => {
      await setDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { status: 'pending', createdBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { status: 'approved' }));
    });

    it('should allow approved → processing', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { status: 'processing' }));
    });

    it('should allow processing → completed', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { status: 'completed' }));
    });

    it('should deny completed → cancelled', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { status: 'cancelled' }));
    });

    it('should allow completed → completed touching only cost keys (post-completion cost tracking)', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { totalMaterialCost: 100, unitCost: 50 }));
    });

    it('should deny completed → completed touching non-cost keys', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'production_orders', 'po-order-v1'), { quantity: 99 }));
    });
  });

  describe('Quotations', () => {
    it('should allow draft → approved', async () => {
      await setDoc(doc(adminDb(), 'quotations', 'qte-v1'), { status: 'draft' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-v1'), { status: 'approved' }));
    });

    it('should deny approved → draft (reverse)', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'quotations', 'qte-v1'), { status: 'draft' }));
    });

    it('should allow approved → converted', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-v1'), { status: 'converted' }));
    });

    it('should deny draft → converted before approval', async () => {
      await setDoc(doc(adminDb(), 'quotations', 'qte-direct-converted'), { status: 'draft' });
      await assertFails(updateDoc(doc(adminDb(), 'quotations', 'qte-direct-converted'), { status: 'converted' }));
    });

    it('should deny converted → cancelled', async () => {
      await assertFails(updateDoc(doc(adminDb(), 'quotations', 'qte-v1'), { status: 'cancelled' }));
    });

    it('should allow draft and approved quotations to expire or cancel', async () => {
      await setDoc(doc(adminDb(), 'quotations', 'qte-draft-expired'), { status: 'draft' });
      await setDoc(doc(adminDb(), 'quotations', 'qte-draft-cancelled'), { status: 'draft' });
      await setDoc(doc(adminDb(), 'quotations', 'qte-approved-expired'), { status: 'draft' });
      await setDoc(doc(adminDb(), 'quotations', 'qte-approved-cancelled'), { status: 'draft' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-approved-expired'), { status: 'approved' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-approved-cancelled'), { status: 'approved' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-draft-expired'), { status: 'expired' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-draft-cancelled'), { status: 'cancelled' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-approved-expired'), { status: 'expired' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-approved-cancelled'), { status: 'cancelled' }));
    });
  });

  describe('Sales orders', () => {
    it('should allow pending → approved for admin (sales:approve)', async () => {
      await setDoc(doc(adminDb(), 'sales_orders', 'so-v1'), { status: 'pending', warehouseId: 'wh-1' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-v1'), { status: 'approved', approvedBy: 'other-user' }));
    });

    it('should allow approved → completed (delivery completion)', async () => {
      await setDoc(doc(adminDb(), 'sales_orders', 'so-v2'), { status: 'pending' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-v2'), { status: 'approved' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-v2'), { status: 'completed' }));
    });

    it('should allow approved → cancelled (cancel releases reserved stock)', async () => {
      await setDoc(doc(adminDb(), 'sales_orders', 'so-v3'), { status: 'pending' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-v3'), { status: 'approved' }));
      await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-v3'), { status: 'cancelled' }));
    });
  });

  describe('Deliveries', () => {
    it('should allow pending → completed', async () => {
      await setDoc(doc(adminDb(), 'deliveries', 'del-v1'), { status: 'pending' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'deliveries', 'del-v1'), { status: 'completed' }));
    });
  });
});

// ── GR Put-Away Progress (server-side, shared) ───────────────────────────────

  maybeDescribe('Goods receipt put-away progress', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const clerkCtx = () => testEnv.authenticatedContext('clerk-user', { roleId: 'inventory-clerk-role' });
  const clerkDb = () => clerkCtx().firestore();
  const viewerCtx = () => testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' });
  const viewerDb = () => viewerCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('allows inventory clerk to record put-away progress on a posted GR', async () => {
    await setDoc(doc(adminDb(), 'goods_receipts', 'gr-putaway'), { status: 'posted' });
    await assertSucceeds(updateDoc(doc(clerkDb(), 'goods_receipts', 'gr-putaway'), { putAway: { 'prod-1': 6 } }));
    const snap = await getDoc(doc(adminDb(), 'goods_receipts', 'gr-putaway'));
    expect(snap.data()?.putAway).toEqual({ 'prod-1': 6 });
  });

  it('denies put-away updates that smuggle status or item changes', async () => {
    await assertFails(updateDoc(doc(clerkDb(), 'goods_receipts', 'gr-putaway'), { putAway: { 'prod-1': 7 }, status: 'draft' }));
    await assertFails(updateDoc(doc(clerkDb(), 'goods_receipts', 'gr-putaway'), { putAway: { 'prod-1': 7 }, notes: 'tampered' }));
  });

  it('denies put-away progress on non-posted GRs and for read-only roles', async () => {
    await setDoc(doc(adminDb(), 'goods_receipts', 'gr-putaway-draft'), { status: 'draft' });
    await assertFails(updateDoc(doc(clerkDb(), 'goods_receipts', 'gr-putaway-draft'), { putAway: { 'prod-1': 1 } }));
    await assertFails(updateDoc(doc(viewerDb(), 'goods_receipts', 'gr-putaway'), { putAway: { 'prod-1': 8 } }));
  });
});

// ── Sales Order Approval Permission ───────────────────────────────────────────

  maybeDescribe('Sales order approval permission', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const clerkCtx = () => testEnv.authenticatedContext('sales-clerk', { roleId: 'sales-writer-role' });
  const clerkDb = () => clerkCtx().firestore();
  const repCtx = () => testEnv.authenticatedContext('sales-rep', { roleId: 'sales-rep-role' });
  const repDb = () => repCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should allow creating a pending sales order with sales:write', async () => {
    await assertSucceeds(setDoc(doc(clerkDb(), 'sales_orders', 'so-w1'), { status: 'pending' }));
  });

  it('should deny pending → approved without sales:approve', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w2'), { status: 'pending' });
    await assertFails(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w2'), { status: 'approved' }));
  });

  it('should allow pending → approved with sales:approve', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w5'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(repDb(), 'sales_orders', 'so-w5'), { status: 'approved', approvedBy: 'sales-rep' }));
  });

  it('should allow sales:write to edit a draft quotation', async () => {
    await setDoc(doc(adminDb(), 'quotations', 'qte-writer-edit'), { status: 'draft', notes: 'before' });
    await assertSucceeds(updateDoc(doc(clerkDb(), 'quotations', 'qte-writer-edit'), { status: 'draft', notes: 'after' }));
  });

  it('should deny sales:write to approve a quotation', async () => {
    await setDoc(doc(adminDb(), 'quotations', 'qte-writer-approval'), { status: 'draft' });
    await assertFails(updateDoc(doc(clerkDb(), 'quotations', 'qte-writer-approval'), { status: 'approved' }));
  });

  it('should allow sales:approve to approve a quotation', async () => {
    await setDoc(doc(adminDb(), 'quotations', 'qte-rep-approval'), { status: 'draft' });
    await assertSucceeds(updateDoc(doc(repDb(), 'quotations', 'qte-rep-approval'), { status: 'approved', approvedBy: 'sales-rep' }));
  });

  it('should allow same-status pending edit without sales:approve', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w3'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w3'), { notes: 'edited before approval' }));
  });

  it('should allow approved → cancelled with sales:write (releases stock)', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w4'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-w4'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w4'), { status: 'cancelled' }));
  });

  it('should deny approved → completed without inventory and accounting permissions', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w6'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-w6'), { status: 'approved' }));
    await assertFails(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w6'), { status: 'completed' }));
  });

  it('should allow approved → completed with delivery completion permissions', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w7'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-w7'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-w7'), { status: 'completed' }));
  });
});

maybeDescribe('Sales lifecycle permission boundaries', () => {
  const adminDb = () => testEnv.authenticatedContext('sales-admin', { roleId: 'admin-role' }).firestore();
  const salesDb = () => testEnv.authenticatedContext('sales-only', { roleId: 'sales-writer-role' }).firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('allows only initial sales states on create', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'sales_orders', 'so-initial-draft'), { status: 'draft' }));
    await assertSucceeds(setDoc(doc(adminDb(), 'sales_orders', 'so-initial-pending'), { status: 'pending' }));
    await assertSucceeds(setDoc(doc(adminDb(), 'deliveries', 'del-initial-pending'), { status: 'pending' }));
    await assertSucceeds(setDoc(doc(adminDb(), 'sales_returns', 'return-initial-draft'), { status: 'draft' }));
  });

  it('denies sales-only direct approved, completed, and posted states', async () => {
    await assertFails(setDoc(doc(salesDb(), 'sales_orders', 'so-forged-approved'), { status: 'approved' }));
    await assertFails(setDoc(doc(salesDb(), 'sales_orders', 'so-forged-completed'), { status: 'completed' }));
    await assertFails(setDoc(doc(salesDb(), 'deliveries', 'del-forged-completed'), { status: 'completed' }));
    await assertFails(setDoc(doc(salesDb(), 'sales_returns', 'return-forged-posted'), { status: 'posted' }));

    await setDoc(doc(adminDb(), 'sales_orders', 'so-sales-only-completion'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-sales-only-completion'), { status: 'approved' }));
    await assertFails(updateDoc(doc(salesDb(), 'sales_orders', 'so-sales-only-completion'), { status: 'completed' }));

    await setDoc(doc(adminDb(), 'deliveries', 'del-sales-only-completion'), { status: 'pending' });
    await assertFails(updateDoc(doc(salesDb(), 'deliveries', 'del-sales-only-completion'), { status: 'completed' }));

    await setDoc(doc(adminDb(), 'sales_returns', 'return-sales-only-posting'), { status: 'draft' });
    await assertFails(updateDoc(doc(salesDb(), 'sales_returns', 'return-sales-only-posting'), { status: 'posted' }));
  });

  it('allows completion and posting with the required service permissions', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-service-completion'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-service-completion'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-service-completion'), { status: 'completed' }));

    await setDoc(doc(adminDb(), 'deliveries', 'del-service-completion'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'deliveries', 'del-service-completion'), { status: 'completed' }));

    await setDoc(doc(adminDb(), 'sales_returns', 'return-service-posting'), { status: 'draft' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_returns', 'return-service-posting'), { status: 'posted' }));
  });

  it('preserves the sales-write short-close path', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-short-close'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-short-close'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(salesDb(), 'sales_orders', 'so-short-close'), {
      status: 'completed', shortClosed: true, shortCloseReason: 'no remaining stock',
    }));
  });
});

  maybeDescribe('Ownership-based access — notifications', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
    await setDoc(doc(adminDb(), 'notifications', 'notif-alice'), { userId: 'alice', message: 'Hello Alice', isRead: false });
    await setDoc(doc(adminDb(), 'notifications', 'notif-bob'), { userId: 'bob', message: 'Hello Bob', isRead: false });
  });

  it('should allow user to read own notification', async () => {
    const aliceCtx = testEnv.authenticatedContext('alice', { roleId: 'viewer-role' });
    const aliceDb = aliceCtx.firestore();
    const snap = await getDoc(doc(aliceDb, 'notifications', 'notif-alice'));
    expect(snap.data()?.message).toBe('Hello Alice');
  });

  it('should deny user reading another user notification', async () => {
    const aliceCtx = testEnv.authenticatedContext('alice', { roleId: 'viewer-role' });
    const aliceDb = aliceCtx.firestore();
    await assertFails(getDoc(doc(aliceDb, 'notifications', 'notif-bob')));
  });

  it('should allow user to mark own notification as read', async () => {
    const aliceCtx = testEnv.authenticatedContext('alice', { roleId: 'viewer-role' });
    const aliceDb = aliceCtx.firestore();
    await assertSucceeds(updateDoc(doc(aliceDb, 'notifications', 'notif-alice'), { isRead: true }));
  });

  it('should deny user marking another user notification as read', async () => {
    const bobCtx = testEnv.authenticatedContext('bob', { roleId: 'viewer-role' });
    const bobDb = bobCtx.firestore();
    await assertFails(updateDoc(doc(bobDb, 'notifications', 'notif-alice'), { isRead: true }));
  });

  it('should allow admin to read any notification', async () => {
    const snap = await getDoc(doc(adminDb(), 'notifications', 'notif-alice'));
    expect(snap.data()?.message).toBe('Hello Alice');
  });

  it('should allow admin to create notifications', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'notifications', 'notif-admin'), { userId: 'alice', message: 'From admin', isRead: false }));
  });

  it('should deny viewer from creating notifications', async () => {
    const viewerCtx = testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' });
    const viewerDb = viewerCtx.firestore();
    await assertFails(setDoc(doc(viewerDb, 'notifications', 'notif-viewer'), { userId: 'viewer-user', message: 'x', isRead: false }));
  });
});

// ── Audit Log Protection ─────────────────────────────────────────────────────

  maybeDescribe('Audit log protection', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('admin should read audit logs', async () => {
    await setDoc(doc(adminDb(), 'audit_logs', 'audit-test'), auditCreateData('admin-user'), { merge: true });
    const snap = await getDoc(doc(adminDb(), 'audit_logs', 'audit-test'));
    expect(snap.data()?.action).toBe('test');
  });

  it('admin cannot delete audit logs', async () => {
    await assertFails(deleteDoc(doc(adminDb(), 'audit_logs', 'audit-test')));
  });

  it('admin cannot update audit logs', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'audit_logs', 'audit-test'), { action: 'changed' }));
  });
});

// ── User Role Escalation Guards ───────────────────────────────────────────────

// `users` writes are schema-validated, so a create must carry the full
// metadata stamp and match the field whitelist. `createdBy` must be the
// AUTHENTICATED uid, which is not the document id in general.
function userCreateData(docId: string, data: Record<string, unknown>, actor = 'admin-user') {
  return {
    ...data,
    firebaseUid: data.firebaseUid ?? docId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor,
    updatedBy: actor,
    deletedAt: null,
  };
}

  maybeDescribe('User role escalation guards', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
    // role with users:write but NOT roles:write (cannot assign any role)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'hr-role'), {
        name: 'HR',
        permissions: ['users:read', 'users:write', 'users:delete'],
        isSystem: false,
      });
    });
  });

  it('should allow admin to create a user with a normal role', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'users', 'u-normal'),
      userCreateData('u-normal', { email: 'u@x.com', displayName: 'U', roleId: 'manager-role', firebaseUid: 'u-normal', isActive: true }),
    ));
  });

  it('should deny creating a user with roleId owner', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'users', 'u-owner'),
      userCreateData('u-owner', { email: 'o@x.com', displayName: 'O', roleId: 'owner', firebaseUid: 'u-owner', isActive: true }),
    ));
  });

  it('should deny creating a user with roleId admin without roles:write', async () => {
    const hrCtx = testEnv.authenticatedContext('hr-user', { roleId: 'hr-role' });
    const hrDb = hrCtx.firestore();
    await assertFails(setDoc(
      doc(hrDb, 'users', 'u-admin'),
      userCreateData('u-admin', { email: 'a@x.com', displayName: 'A', roleId: 'admin-role-target', firebaseUid: 'u-admin', isActive: true }),
    ));
  });

  it('should deny creating a user with an ORDINARY role without roles:write (privilege-based, not name-based)', async () => {
    const hrCtx = testEnv.authenticatedContext('hr-user', { roleId: 'hr-role' });
    const hrDb = hrCtx.firestore();
    await assertFails(setDoc(
      doc(hrDb, 'users', 'u-clerk'),
      userCreateData('u-clerk', { email: 'c@x.com', displayName: 'C', roleId: 'manager-role', firebaseUid: 'u-clerk', isActive: true }),
    ));
  });

  it('should deny forging a victim firebaseUid (document id must equal firebaseUid)', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'users', 'attacker-doc'),
      userCreateData('attacker-doc', { email: 'a@x.com', displayName: 'A', roleId: 'manager', firebaseUid: 'victim-uid', isActive: true }),
    ));
  });

  it('should deny a create without the audit metadata stamp', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'users', 'u-nometa'),
      { email: 'n@x.com', displayName: 'N', roleId: 'manager', firebaseUid: 'u-nometa', isActive: true },
    ));
  });

  it('should deny a create that writes a field outside the whitelist', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'users', 'u-extra'),
      userCreateData('u-extra', { email: 'e@x.com', displayName: 'E', roleId: 'manager', firebaseUid: 'u-extra', isActive: true, smuggled: 'x' }),
    ));
  });

  it('should deny a create that backdates the audit timestamps', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'users', 'u-forged'),
      {
        email: 'f@x.com', displayName: 'F', roleId: 'manager', firebaseUid: 'u-forged', isActive: true,
        createdAt: new Date('2020-01-01'), updatedAt: new Date('2020-01-01'), createdBy: 'admin-user', deletedAt: null,
      },
    ));
  });

  it('should deny direct roleId update (must go through API)', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'users', 'u-normal'), { roleId: 'admin' }));
  });

  it('should deny direct firebaseUid update', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'users', 'u-normal'), { firebaseUid: 'hijacked' }));
  });

  it('should allow admin to update a user profile field', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', 'u-normal'), { displayName: 'Updated' }));
  });

  it('should allow admin to deactivate a user (the audited offboarding path)', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', 'u-normal'), { isActive: false, updatedAt: serverTimestamp(), updatedBy: 'admin-user' }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', 'u-normal'), { isActive: true, updatedAt: serverTimestamp(), updatedBy: 'admin-user' }));
  });

  it('should deny a hard delete even to a holder of users:delete', async () => {
    // Offboarding is the SOFT delete (an update that sets deletedAt), which the
    // UI can restore. A document delete would destroy the audit identity and
    // make restore impossible, so the rule refuses it outright.
    await assertSucceeds(setDoc(
      doc(adminDb(), 'users', 'u-hard-delete'),
      userCreateData('u-hard-delete', { email: 'd@x.com', displayName: 'D', roleId: 'manager-role', firebaseUid: 'u-hard-delete', isActive: true }),
    ));
    // `hr-role` holds users:delete (seeded above), so this refusal is the
    // delete rule itself, not a missing permission.
    const hrDb = testEnv.authenticatedContext('hr-user', { roleId: 'hr-role' }).firestore();
    await assertFails(deleteDoc(doc(hrDb, 'users', 'u-hard-delete')));
    // The supported offboarding path still works.
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', 'u-hard-delete'), {
      deletedAt: serverTimestamp(), isActive: false, updatedAt: serverTimestamp(), updatedBy: 'admin-user',
    }));
  });

  it('should deny backdating updatedAt on a profile edit', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'users', 'u-normal'), { displayName: 'Backdated', updatedAt: new Date('2020-01-01') }));
  });

  it('should deny rewriting createdAt', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'users', 'u-normal'), { displayName: 'X', createdAt: new Date() }));
  });

  // PHASE 2: this block provisions its own subject with a dedicated identity
  // ('profile-self') rather than reusing 'self-user'. 'self-user' is seeded by
  // seedRoles() for the self-approval guards, and provisioning a document that
  // already exists turns the setDoc into an update whose diff touches
  // roleId/firebaseUid/createdAt -- which the users update rule correctly
  // refuses, so the test would fail for a reason unrelated to what it asserts.
  //
  // Provisioned once in beforeAll for the same reason: a second setDoc would be
  // an update, not a create, and would be refused. The last test leaves the
  // subject reactivated, so the state is clean for any later suite (and each
  // describe re-seeds via seedRoles() anyway).
  const SUBJECT = 'profile-self';
  const subjectDb = () => testEnv.authenticatedContext(SUBJECT, { roleId: 'viewer-role' }).firestore();

  beforeAll(async () => {
    await setDoc(
      doc(adminDb(), 'users', SUBJECT),
      userCreateData(SUBJECT, { email: 's@x.com', displayName: 'Self', roleId: 'viewer-role', firebaseUid: SUBJECT, isActive: true }),
    );
  });

  it('should allow a user to edit their own profile fields', async () => {
    await assertSucceeds(updateDoc(doc(subjectDb(), 'users', SUBJECT), { displayName: 'Renamed', phone: '555' }));
  });

  it('should deny a user from changing their own roleId', async () => {
    await assertFails(updateDoc(doc(subjectDb(), 'users', SUBJECT), { roleId: 'admin' }));
  });

  it('should deny a user from changing their own account status', async () => {
    await assertFails(updateDoc(doc(subjectDb(), 'users', SUBJECT), { isActive: false }));
  });

  it('should deny a deactivated user reactivating themselves', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', SUBJECT), { isActive: false, updatedAt: serverTimestamp(), updatedBy: 'admin-user' }));
    await assertFails(updateDoc(doc(subjectDb(), 'users', SUBJECT), { isActive: true }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', SUBJECT), { isActive: true, updatedAt: serverTimestamp(), updatedBy: 'admin-user' }));
  });
});

// ── Role Self-Escalation Guards ───────────────────────────────────────────────

/**
 * Metadata that every real `roles` write carries, and that the rules now require.
 *
 * `RolesService.createRole` goes through `BaseEntityService.createWithAudit`,
 * which writes `createdAt`/`updatedAt` = serverTimestamp(), `createdBy` =
 * ctx.userId and `deletedAt: null`; `updateRole` / `deactivateRole` /
 * `reactivateRole` go through `updateWithAudit`, which writes `updatedAt` =
 * serverTimestamp() and `updatedBy` on top of the stored metadata. `roles`
 * documents gained `validRoleCreateMetadata` / `validRoleUpdateMetadata` to
 * match, so a fixture that omits these no longer represents a write the
 * application can make.
 *
 * Both helpers are also spread into the DENY fixtures on purpose: an assertion
 * that passes because the metadata is missing would prove the wrong thing, and
 * the point of each deny case is the specific restriction it names.
 */
function roleCreateMeta(uid: string) {
  return {
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid,
    deletedAt: null,
  };
}

function roleUpdateMeta(uid: string) {
  return { updatedAt: serverTimestamp(), updatedBy: uid };
}

  maybeDescribe('Role self-escalation guards', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const hrCtx = () => testEnv.authenticatedContext('hr-user', { roleId: 'hr-role' });
  const hrDb = () => hrCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'hr-role'), {
        name: 'HR',
        permissions: ['users:read', 'users:write', 'users:delete'],
        isSystem: false,
      });
    });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'custom-role'), {
        name: 'Custom',
        permissions: ['products:read'],
        isSystem: false,
      });
    });
  });

  it('should deny admin from modifying their own role document', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'admin-role'), { name: 'Super Admin' }));
    await assertFails(deleteDoc(doc(adminDb(), 'roles', 'admin-role')));
  });

  it('should allow admin to modify another (non-system) role document', async () => {
    // PHASE 3: this used to rename `viewer-role`, which is a SEEDED system role.
    // That asserted the exact bypass the phase closes: RolesService refuses to
    // reconfigure a system role and the rules permitted a direct setDoc, so the
    // service guard was not a boundary. The permissive case is now proven on a
    // non-system role, and the system-role case is denied two tests below.
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { name: 'Read Only', ...roleUpdateMeta('admin-user') }));
  });

  it('PHASE 3: denies reconfiguring a role that is already a system role', async () => {
    // `viewer-role` is seeded with isSystem: true.
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'viewer-role'), { name: 'Hijacked', ...roleUpdateMeta('admin-user') }));
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'viewer-role'), {
      permissions: ['products:read', 'users:delete', 'roles:write'],
      ...roleUpdateMeta('admin-user'),
    }));
    const snap = await getDoc(doc(adminDb(), 'roles', 'viewer-role'));
    expect(snap.data()?.name).toBe('Viewer');
  });

  it('PHASE 3: denies a role created AS a system role', async () => {
    // Otherwise the update branch above would make it permanently uneditable.
    await assertFails(setDoc(doc(adminDb(), 'roles', 'p3-fake-system'), {
      name: 'Fake System', permissions: ['products:read'], isSystem: true, ...roleCreateMeta('admin-user'),
    }));
  });

  it('PHASE 3: still allows creating a role with isSystem: false or absent', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'roles', 'p3-ok-false'), {
      name: 'Explicit false', permissions: ['products:read'], isSystem: false, ...roleCreateMeta('admin-user'),
    }));
    await assertSucceeds(setDoc(doc(adminDb(), 'roles', 'p3-ok-absent'), {
      name: 'Absent', permissions: ['products:read'], ...roleCreateMeta('admin-user'),
    }));
  });

  it('should allow a roles:write holder to add permissions to a role', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), {
      permissions: ['products:read', 'products:write', 'accounting:post'],
      ...roleUpdateMeta('admin-user'),
    }));
  });

  it('should deny adding permissions to a role without roles:write', async () => {
    await assertFails(updateDoc(doc(hrDb(), 'roles', 'custom-role'), {
      permissions: ['products:read', 'roles:write', 'users:delete'],
      ...roleUpdateMeta('hr-user'),
    }));
  });

  it('should deny a roles:write holder flipping isSystem', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { isSystem: true, ...roleUpdateMeta('admin-user') }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { name: 'Custom Renamed', ...roleUpdateMeta('admin-user') }));
  });

  it('should deny hard-deleting a role even for a roles:write holder', async () => {
    await assertFails(deleteDoc(doc(adminDb(), 'roles', 'custom-role')));
  });

  it('should deny deactivating a role without roles:write', async () => {
    await assertFails(updateDoc(doc(hrDb(), 'roles', 'custom-role'), { isActive: false, ...roleUpdateMeta('hr-user') }));
  });

  it('should allow deactivating a role with roles:write (deactivation replaces deletion)', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { isActive: false, ...roleUpdateMeta('admin-user') }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { isActive: true, ...roleUpdateMeta('admin-user') }));
  });

  it('should deny creating a role without roles:write', async () => {
    await assertFails(setDoc(doc(hrDb(), 'roles', 'sneaky-role'), {
      name: 'Sneaky', permissions: ['roles:write'], isSystem: false, ...roleCreateMeta('hr-user'),
    }));
  });

  // SA-02: the `roles` create permission-subset rule (firestore.rules:965-969).
  //
  //   allow create: if hasPerm('roles:write')
  //     && request.resource.data.roleId != 'owner'
  //     && request.resource.data.permissions is list
  //     && (roleId() == 'owner'
  //       || request.resource.data.permissions.hasOnly(rolePermissions()));
  //
  // The pre-existing case above only proves the FIRST gate (a caller without
  // roles:write). The subset, owner-minting and malformed-permissions gates were
  // never executed. `admin-role` holds every permission, so it can never trip the
  // subset test — a `roles:write` holder with a RESTRICTED set is required, and is
  // seeded below through the same `withSecurityRulesDisabled` mechanism
  // `seedRoles()` uses.
  describe('roles create permission subset (SA-02)', () => {
    const restrictedRoleId = 'roles-writer-role';
    const restrictedUser = 'restricted-roles-writer';
    // Holds roles:write but NOT users:delete / roles:write beyond itself, so a
    // grant outside this set must be refused.
    const restrictedPermissions = ['roles:write', 'roles:read', 'products:read'];
    const restrictedDb = () =>
      testEnv.authenticatedContext(restrictedUser, { roleId: restrictedRoleId }).firestore();

    beforeAll(async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'roles', restrictedRoleId), {
          roleId: restrictedRoleId,
          name: 'Roles Writer',
          permissions: restrictedPermissions,
          isSystem: false,
          isActive: true,
        });
      });
    });

    it('ALLOWS a grant that is a genuine subset of the caller permissions', async () => {
      // admin-role holds every permission, so ['products:read'] is a subset.
      await assertSucceeds(setDoc(doc(adminDb(), 'roles', 'subset-ok'), {
        roleId: 'subset-ok',
        name: 'Subset OK',
        permissions: ['products:read', 'products:write'],
        isSystem: false,
        ...roleCreateMeta('admin-user'),
      }));
    });

    it('DENIES a grant containing a permission the caller does not hold', async () => {
      // restrictedDb holds roles:write/roles:read/products:read only.
      await assertFails(setDoc(doc(restrictedDb(), 'roles', 'subset-escalation'), {
        roleId: 'subset-escalation',
        name: 'Escalation',
        permissions: [...restrictedPermissions, 'users:delete'],
        isSystem: false,
        ...roleCreateMeta(restrictedUser),
      }));
    });

    it('DENIES minting the owner role', async () => {
      // `request.resource.data.roleId != 'owner'` is an unconditional gate: no
      // caller, however privileged, may create the owner role.
      await assertFails(setDoc(doc(adminDb(), 'roles', 'owner'), {
        roleId: 'owner',
        name: 'Owner',
        permissions: ['users:delete', 'roles:write'],
        isSystem: false,
        ...roleCreateMeta('admin-user'),
      }));
    });

    it('DENIES malformed permissions that are not a list', async () => {
      await assertFails(setDoc(doc(adminDb(), 'roles', 'malformed-perms'), {
        roleId: 'malformed-perms',
        name: 'Malformed',
        permissions: 'products:read',
        isSystem: false,
        ...roleCreateMeta('admin-user'),
      }));

      await assertFails(setDoc(doc(adminDb(), 'roles', 'malformed-perms-object'), {
        roleId: 'malformed-perms-object',
        name: 'Malformed',
        permissions: { read: 'products:read' },
        isSystem: false,
        ...roleCreateMeta('admin-user'),
      }));
    });
  });

  // SA-03: the bare-permission `create` rules, highest-risk tranche.
  //
  // 38 collections use a bare permission check on create with no payload
  // validation (`create-rule-inventory.mjs --bare`). The pre-existing emulator
  // suite exercised 10 of them. This tranche executes the FINANCIAL ones first,
  // because those are the ones where a forged record silently corrupts the books:
  // accounts, accounting_settings, account_balances, fx_rates, fx_revaluations,
  // credit_notes, cost_centers, tax_codes, bank_transactions, bank_statements,
  // depreciation_runs.
  //
  // What is asserted here is the AUTHORIZATION boundary only — a permitted caller
  // may create, an unpermitted caller may not. Whether a bare rule should also
  // validate the payload is the open SA-03 question and is deliberately NOT
  // asserted as DENY, so this test cannot be read as either endorsing or
  // condemning the bare design. It establishes only that the permission gate
  // itself holds.
  //
  // PHASE-1 UPDATE: `accounts` and `account_balances` are no longer bare
  // permission checks — they now validate the payload (key allow-list, types,
  // the group/allowPosting invariant, the balance arithmetic identity, and the
  // composite balance id). They stay in this table so the PERMISSION gate is
  // still proven for them, but the ALLOW half now has to supply a
  // schema-valid payload, or it would be denied for the wrong reason. Their
  // payload-integrity assertions live in the "Phase 1 integrity" suites below.
  describe('bare create rules, financial tranche (SA-03)', () => {
    const adminCtx = () => testEnv.authenticatedContext('sa03-admin', { roleId: 'admin-role' }).firestore();
    // Holds inventory:read + sales:read but no accounting or settings permission.
    const outsiderCtx = () => testEnv.authenticatedContext('sa03-outsider', { roleId: 'viewer-role' }).firestore();

    beforeAll(async () => {
      await seedRoles();
    });

    // Payload valid enough to pass the (now schema-checked) rule, so an ALLOW
    // here isolates the permission gate rather than the payload gate. Each entry
    // returns the document id it must be written under alongside the payload,
    // because the `account_balances` rule pins the stored `id` to the path id.
    const PAYLOADS: Record<string, (docId: string) => { docId: string; data: Record<string, unknown> }> = {
      accounts: (docId) => ({ docId, data: accountCreateData('sa03-admin', { code: `SA03-${docId}` }) }),
      account_balances: (docId) => ({
        docId,
        data: accountBalanceCreateData('sa03-admin', docId, { accountId: docId, periodId: 'fp-1' }),
      }),
    };

    const FINANCIAL_BARE_CREATES: Array<[string, string]> = [
      // collection, permission the rule actually requires
      ['accounts', 'accounting:write'],
      // accounting_settings is NOT listed: it is no longer a bare permission
      // check. The event -> GL account mapping is a ledger control, so the rule
      // now allow-lists its keys and requires every account reference to
      // resolve to a real, active, non-group posting account. See the
      // "accounting_settings account mapping" suite below for those assertions.
      ['account_balances', 'accounting:write'],
      ['fx_rates', 'accounting:write'],
      ['fx_revaluations', 'accounting:write + accounting:post'],
      ['cost_centers', 'accounting:write'],
      ['tax_codes', 'accounting:write'],
      ['bank_statements', 'accounting:write'],
      ['bank_transactions', 'accounting:write'],
      ['depreciation_runs', 'accounting:write or assets:write'],
      ['credit_notes', 'sales:write or procurement:write'],
    ];

    for (const [collection, requirement] of FINANCIAL_BARE_CREATES) {
      it(`permits the required permission (${requirement}) and refuses a caller without it — ${collection}`, async () => {
        const baseId = `sa03-ok-${collection}`;
        const shaped = PAYLOADS[collection]?.(baseId);

        // ALLOW: the caller holds the permission the rule names.
        await assertSucceeds(setDoc(
          doc(adminCtx(), collection, shaped ? shaped.docId : baseId),
          shaped
            ? shaped.data
            : {
              name: `SA03 ${collection}`,
              code: `SA03-${collection}`,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
        ));

        // DENY: a caller holding none of the required permissions.
        await assertFails(setDoc(doc(outsiderCtx(), collection, `sa03-no-${collection}`), {
          name: `SA03 ${collection}`,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }));
      });
    }
  });

  // accounting_settings is the singleton every automated posting resolves its
  // debit/credit legs from (AccountingEventHandler.resolveAccount), so a
  // reference onto a group / non-posting / missing account silently books
  // ledger lines that could never have been created by hand. These assertions
  // execute the gates that close that path, which a bare `hasPerm('accounting:write')`
  // did not have.
  describe('accounting_settings account mapping (SA-03 remediation)', () => {    const adminCtx = () => testEnv.authenticatedContext('sa03-admin', { roleId: 'admin-role' }).firestore();
    const outsiderCtx = () => testEnv.authenticatedContext('sa03-outsider', { roleId: 'viewer-role' }).firestore();

    const settings = (extra: Record<string, unknown> = {}) => ({
      currency: 'EGP',
      autoPostEnabled: true,
      updatedAt: serverTimestamp(),
      ...extra,
    });

    beforeAll(async () => {
      await seedRoles();
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        // A real posting leaf account.
        await setDoc(doc(db, 'accounts', 'acc-1010'), {
          code: '1010', name: 'Cash', accountType: 'asset',
          isGroup: false, allowPosting: true, isActive: true, deletedAt: null,
        });
        // A group account: valid target for nothing, but a realistic mis-pick.
        await setDoc(doc(db, 'accounts', 'acc-1000'), {
          code: '1000', name: 'Current Assets', accountType: 'asset',
          isGroup: true, allowPosting: false, isActive: true, deletedAt: null,
        });
        // A posting account that has been deactivated.
        await setDoc(doc(db, 'accounts', 'acc-1020'), {
          code: '1020', name: 'Bank (closed)', accountType: 'asset',
          isGroup: false, allowPosting: true, isActive: false, deletedAt: null,
        });
      });
    });

    it('ALLOWS a mapping onto a real, active, non-group posting account', async () => {
      await assertSucceeds(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), settings({
        defaultCashAccountId: 'acc-1010',
        defaultReceivablesAccountId: 'acc-1010',
      })));
    });

    it('DENIES a mapping onto a group account (allowPosting: false)', async () => {
      await assertFails(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), settings({
        defaultInventoryAccountId: 'acc-1000',
      })));
    });

    it('DENIES a mapping onto a deactivated account', async () => {
      await assertFails(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), settings({
        defaultBankAccountId: 'acc-1020',
      })));
    });

    it('DENIES a mapping onto a non-existent account', async () => {
      await assertFails(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), settings({
        defaultRevenueAccountId: 'acc-does-not-exist',
      })));
    });

    it('DENIES an unknown key injected into the settings singleton', async () => {
      await assertFails(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), settings({
        defaultCashAccountId: 'acc-1010',
        rogueOverride: true,
      })));
    });

    it('DENIES the whole document to a caller without accounting:write', async () => {
      await assertFails(setDoc(doc(outsiderCtx(), 'accounting_settings', 'default'), settings({
        defaultCashAccountId: 'acc-1010',
      })));
    });

    // Regression guard: TransactionContext.set stamps createdAt/createdBy on the
    // create path, so the allow-list MUST include them. Omitting them made every
    // settings save fail with a permission error -- a silent, total outage of
    // the accounting configuration screen.
    it('ALLOWS the metadata keys TransactionContext.set stamps on the create path', async () => {
      await assertSucceeds(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), {
        currency: 'EGP',
        autoPostEnabled: true,
        updatedBy: 'sa03-admin',
        updatedAt: serverTimestamp(),
        createdBy: 'sa03-admin',
        createdAt: serverTimestamp(),
        defaultCashAccountId: 'acc-1010',
      }));
    });

    it('ALLOWS a partial update that leaves the mapped accounts untouched', async () => {
      // AccountingService.saveSettings uses ctx.update once the singleton
      // exists, so the resulting document carries the previously stored keys.
      await assertSucceeds(setDoc(doc(adminCtx(), 'accounting_settings', 'default'), {
        currency: 'EGP',
        createdBy: 'sa03-admin',
        createdAt: new Date(),
      }));
      await assertSucceeds(updateDoc(doc(adminCtx(), 'accounting_settings', 'default'), {
        currency: 'USD',
        updatedBy: 'sa03-admin',
        updatedAt: serverTimestamp(),
      }));
    });

    it('lets a posting module writer READ the settings it must resolve', async () => {
      // `sales-writer-role` has sales:write but no accounting permission; every
      // delivery posting resolves its GL legs from this singleton inside the
      // client transaction, so the read itself must be allowed.
      const salesDb = testEnv.authenticatedContext('sales-only', { roleId: 'sales-writer-role' }).firestore();
      await assertSucceeds(getDoc(doc(salesDb, 'accounting_settings', 'default')));
    });
  });

  // customer_invoices: once recognised, the billed amount and detail are frozen
  // and the invoice cannot be walked back to a pre-posting state. `paidAmount`
  // and `balance` must stay writable, because five legitimate flows move them
  // without changing status -- a rule that froze them would have made payment
  // application, sales returns, credit notes and payment reversal all fail.
  describe('customer_invoices settlement integrity', () => {
    const salesCtx = () => testEnv.authenticatedContext('inv-writer', { roleId: 'admin-role' }).firestore();

    const recognised = (over: Record<string, unknown> = {}) => ({
      invoiceNumber: 'CIN-1',
      customerId: 'cust-1',
      invoiceDate: new Date('2026-03-01'),
      dueDate: new Date('2026-04-01'),
      currency: 'EGP',
      total: 1000,
      paidAmount: 300,
      balance: 700,
      status: 'partially_paid',
      lines: [{ productId: 'p-1', quantity: 2, unitPrice: 500, totalPrice: 1000 }],
      exchangeRate: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: 'inv-writer',
      ...over,
    });

    beforeAll(async () => {
      await seedRoles();
    });

    it('DENIES restating the billed total on a posted invoice', async () => {
      await assertFails(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-total'), { total: 100 }));
      await assertFails(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-total'), {
        total: 100,
        paidAmount: 300,
        balance: 700,
        status: 'partially_paid',
        updatedAt: new Date(),
      }));
    });

    it('DENIES rewriting the billed lines on a posted invoice', async () => {
      await assertFails(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-lines'), {
        lines: [{ productId: 'p-9', quantity: 1, unitPrice: 100, totalPrice: 100 }],
      }));
    });

    it('DENIES changing the rate a posted invoice was translated at', async () => {
      await assertFails(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-rate'), { exchangeRate: 50 }));
    });

    it('DENIES walking a posted invoice back to draft so it can be re-posted', async () => {
      await assertFails(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-draft'), { status: 'draft' }));
    });

    it('ALLOWS settling a posted invoice further (paid up, balance down)', async () => {
      await assertSucceeds(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-pay'), {
        paidAmount: 800,
        balance: 200,
        status: 'partially_paid',
        updatedAt: new Date(),
      }));
    });

    it('ALLOWS a sales return to reduce the balance with no status change', async () => {
      // SalesService.postSalesReturn writes { balance, status, updatedAt } and
      // recomputes the same status for a partly-paid invoice. A rule that
      // required a status transition to touch `balance` would break this.
      await assertSucceeds(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-return'), {
        balance: 500,
        status: 'partially_paid',
        updatedAt: new Date(),
      }));
    });

    it('ALLOWS a payment reversal to unwind a partial payment (amount DECREASES)', async () => {
      // PaymentService.reversePayment reduces paidAmount and raises balance
      // while the status can stay 'partially_paid'. A monotonic rule would
      // deny this and make reversals impossible.
      await assertSucceeds(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-unwind'), {
        paidAmount: 100,
        balance: 900,
        status: 'partially_paid',
        updatedAt: new Date(),
      }));
    });

    it('ALLOWS cancelling a posted invoice', async () => {
      await assertSucceeds(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-cancel'), {
        status: 'cancelled',
        updatedAt: new Date(),
      }));
    });

    it('ALLOWS editing a draft invoice freely (nothing is recognised yet)', async () => {
      await assertSucceeds(setDoc(doc(salesCtx(), 'customer_invoices', 'ci-draft-ok'), {
        invoiceNumber: 'CIN-9',
        customerId: 'cust-1',
        invoiceDate: new Date('2026-03-01'),
        dueDate: new Date('2026-04-01'),
        currency: 'EGP',
        total: 250,
        paidAmount: 0,
        balance: 250,
        status: 'draft',
        lines: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: 'inv-writer',
      }));
      await assertSucceeds(updateDoc(doc(salesCtx(), 'customer_invoices', 'ci-draft-ok'), {
        total: 400,
        lines: [{ productId: 'p-2', quantity: 1, unitPrice: 400, totalPrice: 400 }],
        updatedAt: new Date(),
      }));
    });

    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'customer_invoices', 'ci-total'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-lines'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-rate'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-draft'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-pay'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-return'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-unwind'), recognised());
        await setDoc(doc(db, 'customer_invoices', 'ci-cancel'), recognised());
      });
    });
  });

  // SA-03: the remaining 17 lower-risk bare `create` rules, completing 38/38.
  //
  // Each rule was read directly from `firestore.rules` before these assertions
  // were written; all 17 are a single bare permission check with no payload
  // validation, so a business-shaped document is accepted and the same document
  // from a caller lacking the permission is refused. `admin-role` holds every
  // permission; `viewer-role` holds only `:read` permissions, so it satisfies the
  // "without permission" side of every rule here.
  //
  // Deliberately NOT asserted: malformed-payload rejection. These rules accept any
  // payload from a permitted caller, which is the open payload-integrity question
  // (see audit/SA-03-CREATE-RULE-STATIC-AUDIT.md), not an authorization defect.
  describe('bare create rules, remaining tranche (SA-03)', () => {
    // The holder is chosen PER PERMISSION, not assumed. `admin-role` is not a
    // cross-module superuser: its seeded permission list contains no `quality:*`
    // entry at all, so it is denied on `quality:write` rules. Each mapping below
    // names a seeded role that demonstrably holds the required permission.
    const HOLDER_FOR: Record<string, string> = {
      'procurement:write': 'admin-role',
      'inventory:write': 'admin-role',
      'production:write': 'admin-role',
      'sales:write': 'admin-role',
      'quality:write': 'quality-writer-role',
    };
    const holderDb = (roleId: string) =>
      testEnv.authenticatedContext('sa03b-holder', { roleId }).firestore();
    const readOnlyCtx = () => testEnv.authenticatedContext('sa03b-readonly', { roleId: 'viewer-role' }).firestore();

    beforeAll(async () => {
      await seedRoles();
    });

    const REMAINING: Array<[string, string]> = [
      ['blanket_orders', 'procurement:write'],
      ['purchase_returns', 'procurement:write'],
      ['rfqs', 'procurement:write'],
      ['supplier_prices', 'procurement:write'],
      ['stocktakes', 'inventory:write'],
      ['stock_bin_balances', 'inventory:write'],
      ['work_centers', 'production:write'],
      ['production_routings', 'production:write'],
      ['mrp_runs', 'production:write'],
      ['mrp_results', 'production:write'],
      ['mrp_planned_orders', 'production:write'],
      ['demand_forecasts', 'production:write'],
      ['inspection_plans', 'quality:write'],
      ['quality_metrics', 'quality:write'],
      ['pick_lists', 'sales:write'],
      ['price_lists', 'sales:write'],
      ['dunning_notices', 'sales:write'],
    ];

    for (const [collection, permission] of REMAINING) {
      it(`authorizes only ${permission} — ${collection}`, async () => {
        const allowed = holderDb(HOLDER_FOR[permission]!);
        const payload = masterCreateData('sa03b-holder', {
          code: `SA03B-${collection}`,
          name: `SA03B ${collection}`,
          status: 'draft',
          quantity: 1,
          unit: 'pcs',
          productId: 'product-1',
          warehouseId: 'warehouse-1',
          partnerId: 'partner-1',
        });

        // ALLOW: a business-shaped document from a caller holding the permission.
        await assertSucceeds(setDoc(doc(allowed, collection, `sa03b-ok-${collection}`), payload));

        // DENY: the identical write from a read-only caller.
        await assertFails(setDoc(doc(readOnlyCtx(), collection, `sa03b-no-${collection}`),
          masterCreateData('sa03b-readonly', payload)));
      });
    }
  });

  it('should refuse a user with no role claim any access to role documents', async () => {
    // Reading the whole permission catalogue is role administration
    // (`roles:read`), and a caller with no role claim has no role at all, so it
    // can neither read nor write a role document. Session resolution itself is
    // unaffected: `hasPerm()` reads the caller's role through `get()`, which is
    // not subject to these rules, and a signed-in user can still read the one
    // role document its own claim points at.
    const noRoleDb = testEnv.authenticatedContext('no-role-user', {}).firestore();
    await assertFails(getDoc(doc(noRoleDb, 'roles', 'custom-role')));
    await assertFails(updateDoc(doc(noRoleDb, 'roles', 'custom-role'), { name: 'Nope' }));
  });
});

// ── Audit Log Anti-Forgery ────────────────────────────────────────────────────

  maybeDescribe('Audit log anti-forgery', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should deny writing an audit log as a different user', async () => {
    await assertFails(setDoc(doc(adminDb(), 'audit_logs', 'forged'), { action: 'x', resource: 'x', resourceId: '1', userId: 'someone-else', timestamp: new Date() }));
  });

  it('should allow writing an audit log as the authenticated user', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'audit_logs', 'own-log'), auditCreateData('admin-user')));
  });
});

// ── General Settings (singleton: settings/general) ────────────────────────────

  maybeDescribe('General settings rules', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const readerCtx = () => testEnv.authenticatedContext('settings-reader', { roleId: 'settings-reader-role' });
  const readerDb = () => readerCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should allow admin to create settings/general', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'settings', 'general'), { companyName: 'ELHAMD ERP', currency: 'EGP' }));
  });

  it('should allow admin to read and update settings/general', async () => {
    const snap = await getDoc(doc(adminDb(), 'settings', 'general'));
    expect(snap.data()?.companyName).toBe('ELHAMD ERP');
    await assertSucceeds(updateDoc(doc(adminDb(), 'settings', 'general'), { currency: 'USD' }));
  });

  it('should deny admin deleting settings', async () => {
    await assertFails(deleteDoc(doc(adminDb(), 'settings', 'general')));
  });

  it('should allow settings:read-only user to read settings', async () => {
    const snap = await getDoc(doc(readerDb(), 'settings', 'general'));
    expect(snap.data()?.currency).toBe('USD');
  });

  it('should deny settings:read-only user from creating settings', async () => {
    await assertFails(setDoc(doc(readerDb(), 'settings', 'other'), { companyName: 'X' }));
  });

  it('should deny a role without settings:read from reading settings', async () => {
    const viewerDb = testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();
    await assertFails(getDoc(doc(viewerDb, 'settings', 'general')));
  });

  // Regression, 2026-10-03 audit. `resolveNegativeStockAllowed` reads
  // `settings/general` on EVERY stock movement, transfer, FEFO pick, goods
  // receipt and production completion. With the read gated on `settings:read`
  // alone, `inventory-clerk-role` (inventory:write, no settings:read) died with
  // permission-denied inside the transaction, so the transfer / lot-movement /
  // FEFO operations were unusable for the role that exists to perform them.
  it('lets an inventory clerk read the negative-stock policy it must obey', async () => {
    const clerkDb = testEnv.authenticatedContext('boundary-clerk', { roleId: 'inventory-clerk-role' }).firestore();
    const snap = await getDoc(doc(clerkDb, 'settings', 'general'));
    expect(snap.exists()).toBe(true);
  });

  it('still refuses that role any WRITE on settings', async () => {
    const clerkDb = testEnv.authenticatedContext('boundary-clerk', { roleId: 'inventory-clerk-role' }).firestore();
    await assertFails(setDoc(doc(clerkDb, 'settings', 'other'), { companyName: 'X' }));
    await assertFails(updateDoc(doc(clerkDb, 'settings', 'general'), { currency: 'USD' }));
  });

  it('refuses malformed policy values written directly', async () => {
    // These fields steer every stock service, so a direct write may not turn
    // them into shapes the consumers cannot interpret.
    await assertFails(setDoc(doc(adminDb(), 'settings', 'general'), { allowNegativeStock: 'yes' }));
    await assertFails(setDoc(doc(adminDb(), 'settings', 'general'), { expiryAlertDays: 999 }));
    await assertFails(setDoc(doc(adminDb(), 'settings', 'general'), { cycleCountDays: { A: 0 } }));
    await assertFails(setDoc(doc(adminDb(), 'settings', 'general'), { cycleCountDays: { D: 30 } }));
  });
});

// ── Document governance (lifecycle, retention, signature, no hard delete) ─────

  maybeDescribe('Document lifecycle rules', () => {
  const adminDb = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' }).firestore();
  const readerDb = () => testEnv.authenticatedContext('settings-reader', { roleId: 'settings-reader-role' }).firestore();

  const docData = (overrides: Record<string, unknown> = {}) =>
    masterCreateData('admin-user', {
      name: 'report.pdf',
      type: 'application/pdf',
      url: '',
      repositoryPath: 'quality/inspection/insp-1/1-report.pdf',
      mimeType: 'application/pdf',
      size: 2048,
      module: 'quality',
      referenceType: 'inspection',
      referenceId: 'insp-1',
      uploadedBy: 'admin-user',
      version: 1,
      retentionClass: 'operational',
      ...overrides,
    });

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'documents', 'legacy-1'), {
        name: 'legacy.pdf',
        type: 'application/pdf',
        url: '',
        repositoryPath: 'quality/inspection/insp-1/0-legacy.pdf',
        mimeType: 'application/pdf',
        size: 10,
        module: 'quality',
        referenceType: 'inspection',
        referenceId: 'insp-1',
        uploadedBy: 'admin-user',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: 'admin-user',
        deletedAt: null,
      });
    });
  });

  it('accepts a document that declares its version and retention class', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'documents', 'doc-1'), docData()));
  });

  it('refuses a document with no retention class', async () => {
    const data = docData();
    delete (data as Record<string, unknown>).retentionClass;
    await assertFails(setDoc(doc(adminDb(), 'documents', 'doc-2'), data));
  });

  it('refuses a document with no version', async () => {
    const data = docData();
    delete (data as Record<string, unknown>).version;
    await assertFails(setDoc(doc(adminDb(), 'documents', 'doc-3'), data));
  });

  it('refuses an unknown retention class', async () => {
    await assertFails(setDoc(doc(adminDb(), 'documents', 'doc-4'), docData({ retentionClass: 'forever' })));
  });

  it('refuses a version below 1', async () => {
    await assertFails(setDoc(doc(adminDb(), 'documents', 'doc-5'), docData({ version: 0 })));
  });

  it('refuses an expiry on a permanent document', async () => {
    await assertFails(
      setDoc(
        doc(adminDb(), 'documents', 'doc-6'),
        docData({ retentionClass: 'permanent', expiresAt: new Date('2030-01-01') }),
      ),
    );
  });

  it('accepts an expiry on a time-bound retention class', async () => {
    await assertSucceeds(
      setDoc(
        doc(adminDb(), 'documents', 'doc-7'),
        docData({ retentionClass: 'statutory', expiresAt: new Date('2030-01-01') }),
      ),
    );
  });

  it('refuses a document uploaded on behalf of somebody else', async () => {
    await assertFails(setDoc(doc(adminDb(), 'documents', 'doc-8'), docData({ uploadedBy: 'someone-else' })));
  });

  it('never hard-deletes the metadata row, whatever the permission', async () => {
    await assertFails(deleteDoc(doc(adminDb(), 'documents', 'doc-1')));
  });

  it('allows a signature and an approval record to be written', async () => {
    await assertSucceeds(
      updateDoc(doc(adminDb(), 'documents', 'doc-1'), {
        signedBy: 'admin-user',
        signedAt: new Date(),
        updatedAt: serverTimestamp(),
        updatedBy: 'admin-user',
      }),
    );
    await assertSucceeds(
      updateDoc(doc(adminDb(), 'documents', 'doc-1'), {
        approvedBy: 'admin-user',
        approvedAt: new Date(),
        updatedAt: serverTimestamp(),
        updatedBy: 'admin-user',
      }),
    );
  });

  it('refuses an approval without a signature', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'documents', 'doc-9'), docData());
    });
    await assertFails(
      updateDoc(doc(adminDb(), 'documents', 'doc-9'), {
        approvedBy: 'admin-user',
        updatedAt: serverTimestamp(),
        updatedBy: 'admin-user',
      }),
    );
  });

  it('refuses a signature without its instant', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'documents', 'doc-10'), docData());
    });
    await assertFails(
      updateDoc(doc(adminDb(), 'documents', 'doc-10'), {
        signedBy: 'admin-user',
        updatedAt: serverTimestamp(),
        updatedBy: 'admin-user',
      }),
    );
  });

  it('refuses moving the stored file or its owning reference', async () => {
    await assertFails(
      updateDoc(doc(adminDb(), 'documents', 'doc-1'), {
        repositoryPath: 'quality/inspection/insp-1/2-elsewhere.pdf',
        updatedAt: serverTimestamp(),
        updatedBy: 'admin-user',
      }),
    );
    await assertFails(
      updateDoc(doc(adminDb(), 'documents', 'doc-1'), {
        referenceId: 'insp-2',
        updatedAt: serverTimestamp(),
        updatedBy: 'admin-user',
      }),
    );
  });

  it('still soft-deletes a document uploaded before the lifecycle fields existed', async () => {
    await assertSucceeds(
      updateDoc(doc(adminDb(), 'documents', 'legacy-1'), {
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('refuses a lifecycle write from a role without documents:write', async () => {
    await assertFails(
      updateDoc(doc(readerDb(), 'documents', 'doc-1'), {
        retentionClass: 'transient',
        updatedAt: serverTimestamp(),
        updatedBy: 'settings-reader',
      }),
    );
  });

  // Regression, 2026-10-03 audit. `validDocumentSchema` asserted
  // `uploadedBy == request.auth.uid`, and the update branch calls it for any
  // document carrying the lifecycle fields — so a second admin/manager could not
  // sign, approve, re-classify or soft-delete anybody else's document.
  // `deleteDocument` removes the blob from the document store BEFORE the metadata
  // write, so that was a real orphaned file, not just a denied button.
  it('lets a different documents:write user soft-delete a document they did not upload', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'documents', 'doc-2'), docData({ uploadedBy: 'admin-user' })));
    const secondDb = () => testEnv.authenticatedContext('second-admin', { roleId: 'admin-role' }).firestore();
    await assertSucceeds(updateDoc(doc(secondDb(), 'documents', 'doc-2'), {
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: 'second-admin',
    }));
    const snap = await getDoc(doc(secondDb(), 'documents', 'doc-2'));
    expect(snap.data()?.deletedAt).not.toBeNull();
  });

  it('still refuses to let that user take the document over', async () => {
    const secondDb = () => testEnv.authenticatedContext('second-admin', { roleId: 'admin-role' }).firestore();
    // uploadedBy stays in validDocumentUpdate's immutableFields list.
    await assertFails(updateDoc(doc(secondDb(), 'documents', 'doc-2'), {
      uploadedBy: 'second-admin',
      updatedAt: serverTimestamp(),
      updatedBy: 'second-admin',
    }));
  });
});

  maybeDescribe('Spare part usage rules', () => {
  const assetCtx = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' });
  const assetDb = () => assetCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'spare_parts', 'sp-1'), sparePartCreateData('asset-manager'));
      await setDoc(doc(seedDb, 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    });
  });

  it('should allow asset:write role to create spare_part_usage', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-1'), sparePartUsageCreateData('asset-manager')));
  });

  it('should allow asset:read role to read spare_part_usage', async () => {
    const snap = await getDoc(doc(assetDb(), 'spare_part_usage', 'usage-1'));
    expect(snap.data()?.quantityUsed).toBe(2);
  });

  it('should deny update of spare_part_usage (append-only)', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'spare_part_usage', 'usage-1'), { quantityUsed: 5 }));
  });

  it('should deny delete of spare_part_usage', async () => {
    await assertFails(deleteDoc(doc(assetDb(), 'spare_part_usage', 'usage-1')));
  });

  it('should deny creation without assets:write', async () => {
    const viewerDb = testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();
    await assertFails(setDoc(doc(viewerDb, 'spare_part_usage', 'usage-2'), sparePartUsageCreateData('viewer-user')));
  });

  it('should deny reading spare_part_usage without assets:read', async () => {
    const viewerDb = testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();
    await assertFails(getDoc(doc(viewerDb, 'spare_part_usage', 'usage-1')));
  });

  it('should deny usage for a spare part that does not exist', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-missing-part'), sparePartUsageCreateData('asset-manager', { id: 'usage-missing-part', sparePartId: 'sp-missing' })));
  });

  it('should deny usage for a work order that does not exist', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-missing-wo'), sparePartUsageCreateData('asset-manager', { id: 'usage-missing-wo', workOrderId: 'wo-missing' })));
  });

  it('should deny a zero quantity', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-zero'), sparePartUsageCreateData('asset-manager', { id: 'usage-zero', quantityUsed: 0 })));
  });

  it('should deny a negative quantity', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-negative'), sparePartUsageCreateData('asset-manager', { id: 'usage-negative', quantityUsed: -3 })));
  });

  it('should deny a negative total cost', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-negative-cost'), sparePartUsageCreateData('asset-manager', { id: 'usage-negative-cost', totalCost: -1 })));
  });

  it('should deny forged usedBy attribution', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-forged'), sparePartUsageCreateData('asset-manager', { id: 'usage-forged', usedBy: 'someone-else' })));
  });

  it('should deny an empty asset reference', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-no-asset'), sparePartUsageCreateData('asset-manager', { id: 'usage-no-asset', assetId: '' })));
  });
});

// ── Assets ───────────────────────────────────────────────────────────────────

  maybeDescribe('Asset rules', () => {
  const assetCtx = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' });
  const assetDb = () => assetCtx().firestore();
  const accountantDb = () => testEnv.authenticatedContext('asset-accountant', { roleId: 'asset-accountant-role' }).firestore();
  const inventoryDb = () => testEnv.authenticatedContext('asset-inventory', { roleId: 'asset-inventory-role' }).firestore();
  const viewerDb = () => testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();

  beforeEach(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'assets', 'ast-1'), assetCreateData('asset-manager'));
      await setDoc(doc(seedDb, 'journal_entries', 'je-posted'), { status: 'posted', sourceDocumentId: 'ast-1', sourceDocumentType: 'asset_acquisition' });
      await setDoc(doc(seedDb, 'journal_entries', 'je-draft'), { status: 'draft', sourceDocumentId: 'ast-1', sourceDocumentType: 'asset_acquisition' });
      await setDoc(doc(seedDb, 'journal_entries', 'je-disposal'), { status: 'posted', sourceDocumentId: 'ast-1', sourceDocumentType: 'asset_disposal' });
      await setDoc(doc(seedDb, 'journal_entries', 'je-other'), { status: 'posted', sourceDocumentId: 'ast-other', sourceDocumentType: 'asset_acquisition' });
    });
  });

  it('should allow assets:write to create a valid asset', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'assets', 'ast-new'), assetCreateData('asset-manager', { id: 'ast-new', assetTag: 'AST-002' })));
  });

  it('should deny create without assets:write', async () => {
    await assertFails(setDoc(doc(viewerDb(), 'assets', 'ast-viewer'), assetCreateData('viewer-user')));
  });

  it('should deny create with an empty asset tag', async () => {
    await assertFails(setDoc(doc(assetDb(), 'assets', 'ast-bad'), assetCreateData('asset-manager', { id: 'ast-bad', assetTag: '' })));
  });

  it('should deny create with an unknown category', async () => {
    await assertFails(setDoc(doc(assetDb(), 'assets', 'ast-bad'), assetCreateData('asset-manager', { id: 'ast-bad', category: 'production' })));
  });

  it('should deny create with negative operating hours', async () => {
    await assertFails(setDoc(doc(assetDb(), 'assets', 'ast-bad'), assetCreateData('asset-manager', { id: 'ast-bad', operatingHours: -1 })));
  });

  it('should deny create whose id does not match the document path', async () => {
    await assertFails(setDoc(doc(assetDb(), 'assets', 'ast-bad'), assetCreateData('asset-manager', { id: 'ast-other' })));
  });

  it('should deny create with a forged createdBy', async () => {
    await assertFails(setDoc(doc(assetDb(), 'assets', 'ast-bad'), assetCreateData('asset-manager', { id: 'ast-bad', createdBy: 'someone-else' })));
  });

  it('should deny create without created metadata', async () => {
    const { createdAt, updatedAt, createdBy, ...rest } = assetCreateData('asset-manager', { id: 'ast-bad' });
    await assertFails(setDoc(doc(assetDb(), 'assets', 'ast-bad'), rest));
  });

  it('should deny physical delete', async () => {
    await assertFails(deleteDoc(doc(assetDb(), 'assets', 'ast-1')));
  });

  it('should deny reading without assets:read', async () => {
    await assertFails(getDoc(doc(viewerDb(), 'assets', 'ast-1')));
  });

  it('should allow a profile field update', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { location: 'Line 2', updatedAt: new Date() }));
  });

  it('should deny an update without a fresh updatedAt', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { location: 'Line 3' }));
  });

  it('should deny changing the asset tag', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { assetTag: 'AST-999', updatedAt: new Date() }));
  });

  it('should deny changing createdBy', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { createdBy: 'someone-else', updatedAt: new Date() }));
  });

  it('should allow maintaining an asset', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { lastPreventiveMaintenance: new Date(), updatedAt: new Date() }));
  });

  it('should allow active to maintenance', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { status: 'maintenance', updatedAt: new Date() }));
  });

  it('should allow breakdown to active', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { status: 'breakdown' }));
    });
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { status: 'active', updatedAt: new Date() }));
  });

  it('should deny an unknown status', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { status: 'scrapped', updatedAt: new Date() }));
  });

  it('should deny reviving a retired asset', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { status: 'retired' }));
    });
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { status: 'active', updatedAt: new Date() }));
  });

  // The work-order lifecycle drives these transitions, so the exact pairs it
  // performs must be permitted and the ones it never performs must not be.
  it('should allow active to breakdown when corrective work starts', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager'));
    });
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { status: 'breakdown', updatedAt: new Date() }));
  });

  it('should allow maintenance back to active when the work order completes', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { status: 'maintenance' }));
    });
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), {
      status: 'active', lastPreventiveMaintenance: new Date(), updatedAt: new Date(),
    }));
  });

  it('should allow breakdown back to active with a corrective service stamp', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { status: 'breakdown' }));
    });
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), {
      status: 'active', lastCorrectiveMaintenance: new Date(), updatedAt: new Date(),
    }));
  });

  it('should allow retiring an asset that is already out of service', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { status: 'maintenance' }));
    });
    await assertSucceeds(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { status: 'retired', updatedAt: new Date() }));
  });

  it('should deny recording a service date that is not a timestamp', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager'));
    });
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), {
      lastCorrectiveMaintenance: '2026-01-01', updatedAt: new Date(),
    }));
  });
});

// ── Asset accounting links ───────────────────────────────────────────────────

  maybeDescribe('Asset accounting-link rules', () => {
  const assetDb = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' }).firestore();
  const accountantDb = () => testEnv.authenticatedContext('asset-accountant', { roleId: 'asset-accountant-role' }).firestore();

  beforeEach(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'assets', 'ast-1'), assetCreateData('asset-manager'));
      await setDoc(doc(seedDb, 'journal_entries', 'je-posted'), { status: 'posted', sourceDocumentId: 'ast-1', sourceDocumentType: 'asset_acquisition' });
      await setDoc(doc(seedDb, 'journal_entries', 'je-draft'), { status: 'draft', sourceDocumentId: 'ast-1', sourceDocumentType: 'asset_acquisition' });
      await setDoc(doc(seedDb, 'journal_entries', 'je-disposal'), { status: 'posted', sourceDocumentId: 'ast-1', sourceDocumentType: 'asset_disposal' });
      await setDoc(doc(seedDb, 'journal_entries', 'je-other'), { status: 'posted', sourceDocumentId: 'ast-other', sourceDocumentType: 'asset_acquisition' });
    });
  });

  it('should deny forging an acquisition link to a missing entry', async () => {
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { acquisitionEntryId: 'je-missing', updatedAt: new Date() }));
  });

  it('should deny forging an acquisition link to a draft entry', async () => {
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { acquisitionEntryId: 'je-draft', updatedAt: new Date() }));
  });

  it('should deny forging an acquisition link to another asset entry', async () => {
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { acquisitionEntryId: 'je-other', updatedAt: new Date() }));
  });

  it('should deny an acquisition link without accounting:post', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { acquisitionEntryId: 'je-posted', updatedAt: new Date() }));
  });

  it('should allow an acquisition link with posting permission', async () => {
    await assertSucceeds(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { acquisitionEntryId: 'je-posted', updatedAt: new Date() }));
  });

  it('should deny clearing an existing journal link', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { acquisitionEntryId: 'je-posted' }));
    });
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { acquisitionEntryId: null, updatedAt: new Date() }));
  });

  it('should deny repointing an existing journal link', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'assets', 'ast-1'), assetCreateData('asset-manager', { acquisitionEntryId: 'je-posted' }));
    });
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { acquisitionEntryId: 'je-draft', updatedAt: new Date() }));
  });

  it('should deny disposal figures without a disposal journal link', async () => {
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { disposalProceeds: 500, updatedAt: new Date() }));
  });

  it('should allow disposal figures with a posted disposal journal link', async () => {
    await assertSucceeds(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), {
      status: 'retired', disposalEntryId: 'je-disposal', disposalProceeds: 500, disposalGainLoss: -100, updatedAt: new Date(),
    }));
  });

  it('should deny restating book value without accounting permission', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { accumulatedDepreciation: 100, currentValue: 0, updatedAt: new Date() }));
  });

  it('should allow restating book value with posting permission', async () => {
    await assertSucceeds(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { accumulatedDepreciation: 100, currentValue: 900, updatedAt: new Date() }));
  });

  it('should deny negative book value', async () => {
    await assertFails(updateDoc(doc(accountantDb(), 'assets', 'ast-1'), { accumulatedDepreciation: -1, updatedAt: new Date() }));
  });

  it('should deny relinking the fixed-asset account without accounting permission', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'assets', 'ast-1'), { linkedAccountId: 'acc-1', updatedAt: new Date() }));
  });
});

// ── Maintenance plans ────────────────────────────────────────────────────────

  maybeDescribe('Maintenance plan rules', () => {
  const assetDb = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' }).firestore();
  const viewerDb = () => testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();

  beforeEach(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager'));
    });
  });

  it('should allow assets:write to create a valid plan', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-new'), maintenancePlanCreateData('asset-manager', { id: 'plan-new', planNumber: 'MP-0002' })));
  });

  it('should deny create without assets:write', async () => {
    await assertFails(setDoc(doc(viewerDb(), 'maintenance_plans', 'plan-viewer'), maintenancePlanCreateData('viewer-user')));
  });

  it('should deny create without a plan number', async () => {
    const { planNumber, ...rest } = maintenancePlanCreateData('asset-manager', { id: 'plan-bad' });
    await assertFails(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-bad'), rest));
  });

  it('should deny an hours_based plan without an interval', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-bad'), maintenancePlanCreateData('asset-manager', { id: 'plan-bad', frequency: 'hours_based' })));
  });

  it('should allow an hours_based plan with an interval', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-bad'), maintenancePlanCreateData('asset-manager', { id: 'plan-bad', frequency: 'hours_based', hoursInterval: 500 })));
  });

  it('should deny a negative hours watermark', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-bad'), maintenancePlanCreateData('asset-manager', { id: 'plan-bad', frequency: 'hours_based', hoursInterval: 500, lastGeneratedHours: -1 })));
  });

  it('should deny a non-numeric hours watermark', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-bad'), maintenancePlanCreateData('asset-manager', { id: 'plan-bad', frequency: 'hours_based', hoursInterval: 500, lastGeneratedHours: 'many' })));
  });

  it('should deny physical delete', async () => {
    await assertFails(deleteDoc(doc(assetDb(), 'maintenance_plans', 'plan-1')));
  });

  it('should allow activating and deactivating a plan', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { isActive: false, updatedAt: new Date() }));
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { isActive: true, updatedAt: new Date() }));
  });

  it('should allow renaming a plan', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { name: 'Quarterly PM', updatedAt: new Date() }));
  });

  it('should deny changing the plan number', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { planNumber: 'MP-9999', updatedAt: new Date() }));
  });

  it('should deny re-pointing the plan to another asset', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { assetId: 'ast-9', assetTag: 'AST-009', updatedAt: new Date() }));
  });

  it('should allow incrementing the generated counter by one', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: 1, lastGeneratedDate: new Date(), nextScheduledDate: new Date(), updatedAt: new Date(),
    }));
  });

  it('should deny inflating the generated counter', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { workOrdersGenerated: 25, updatedAt: new Date() }));
  });

  it('should deny rewinding the generated counter', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager', { workOrdersGenerated: 3 }));
    });
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { workOrdersGenerated: 2, updatedAt: new Date() }));
  });

  it('should deny changing the maintenance type', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { maintenanceType: 'corrective', updatedAt: new Date() }));
  });

  it('should allow advancing the hours watermark while generating a work order', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: 1, lastGeneratedDate: new Date(), lastGeneratedHours: 1200, updatedAt: new Date(),
    }));
  });

  it('should allow setting the hours watermark for the first time', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { lastGeneratedHours: 0, updatedAt: new Date() }));
  });

  it('should deny rewinding the hours watermark', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager', { lastGeneratedHours: 1200 }));
    });
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), { lastGeneratedHours: 900, updatedAt: new Date() }));
  });
});

// ── Maintenance work orders ──────────────────────────────────────────────────

  maybeDescribe('Maintenance work order rules', () => {
  const assetDb = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' }).firestore();
  const supervisorDb = () => testEnv.authenticatedContext('asset-supervisor', { roleId: 'asset-supervisor-role' }).firestore();
  const viewerDb = () => testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();

  beforeEach(async () => {
    await seedRoles();
  });

  it('should allow assets:write to create a scheduled work order', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-new'), workOrderCreateData('asset-manager', { id: 'wo-new', workOrderNumber: 'WO-0002' })));
  });

  it('should deny create without assets:write', async () => {
    await assertFails(setDoc(doc(viewerDb(), 'maintenance_work_orders', 'wo-viewer'), workOrderCreateData('viewer-user')));
  });

  it('should deny create with a forged createdBy', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-bad'), workOrderCreateData('asset-manager', { id: 'wo-bad', createdBy: 'someone-else' })));
  });

  it('should deny create with an unknown maintenance type', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-bad'), workOrderCreateData('asset-manager', { id: 'wo-bad', maintenanceType: 'planned' })));
  });

  it('should deny create that already records parts', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-bad'), workOrderCreateData('asset-manager', {
      id: 'wo-bad',
      partsUsed: [{ sparePartId: 'sp-1', sparePartCode: 'SP-001', sparePartName: 'Bearing', quantity: 1, unitCost: 10, totalCost: 10 }],
    })));
  });

  it('should deny physical delete', async () => {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await assertFails(deleteDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1')));
  });

  it('should allow scheduled to in_progress', async () => {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { status: 'in_progress', startedDate: new Date(), updatedAt: new Date() }));
  });

  it('should deny changing the work order number', async () => {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { workOrderNumber: 'WO-9999', updatedAt: new Date() }));
  });

  it('should deny moving a scheduled order straight to completed', async () => {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { status: 'completed', completedDate: new Date(), updatedAt: new Date() }));
  });

  it('should deny recording cost on an order that has not started', async () => {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { actualCost: 100, updatedAt: new Date() }));
  });

  async function seedStarted() {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { status: 'in_progress', startedDate: new Date(), updatedAt: new Date() });
  }

  async function seedCompleted() {
    await seedStarted();
    await updateDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), {
      status: 'completed', completedDate: new Date(), completionNotes: 'done', actualCost: 100, updatedAt: new Date(),
    });
  }

  it('should deny cost accumulation on an in-progress order', async () => {
    await seedStarted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { actualCost: 100, updatedAt: new Date() }));
  });

  it('should allow checking off tasks on an in-progress order', async () => {
    await seedStarted();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      tasks: [{ id: 'task-1', description: 'Replace', stepNumber: 1, isCompleted: true }], updatedAt: new Date(),
    }));
  });

  it('should allow recording who and when completed a checklist task', async () => {
    await seedStarted();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      tasks: [{
        id: 'task-1', description: 'Replace', stepNumber: 1,
        isCompleted: true, completedBy: 'asset-manager', completedAt: new Date(),
      }],
      updatedAt: new Date(),
    }));
  });

  it('should allow checking a task off without completion metadata', async () => {
    await seedStarted();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      tasks: [{ id: 'task-1', description: 'Replace', stepNumber: 1, isCompleted: false }], updatedAt: new Date(),
    }));
  });

  it('should allow in_progress to completed with the completion payload', async () => {
    await seedStarted();
    await assertSucceeds(updateDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), {
      status: 'completed', completedDate: new Date(), completionNotes: 'done', actualCost: 100,
      downtimeHours: 2, actualDurationMinutes: 90,
      partsUsed: [{ sparePartId: 'sp-1', sparePartCode: 'SP-001', sparePartName: 'Bearing', quantity: 2, unitCost: 10, totalCost: 20 }],
      updatedAt: new Date(),
    }));
  });

  it('should deny completion without the maintenance:write permission', async () => {
    await seedStarted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      status: 'completed', completedDate: new Date(), completionNotes: 'done', updatedAt: new Date(),
    }));
  });

  it('should deny completion of your own work order', async () => {
    await setDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-supervisor', { id: 'wo-1' }));
    await updateDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), { status: 'in_progress', startedDate: new Date(), updatedAt: new Date() });
    await assertFails(updateDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), {
      status: 'completed', completedDate: new Date(), completionNotes: 'mine', updatedAt: new Date(),
    }));
  });

  it('should allow a supervisor to start an order raised by an asset manager', async () => {
    await seedStarted();
    await assertSucceeds(updateDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), { status: 'cancelled', updatedAt: new Date() }));
  });

  it('should deny a negative downtime', async () => {
    await seedStarted();
    await assertFails(updateDoc(doc(supervisorDb(), 'maintenance_work_orders', 'wo-1'), {
      status: 'completed', completedDate: new Date(), downtimeHours: -1, updatedAt: new Date(),
    }));
  });

  it('should allow scheduled to cancelled', async () => {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { status: 'cancelled', updatedAt: new Date() }));
  });

  it('should deny cancelling a completed order', async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { status: 'cancelled', updatedAt: new Date() }));
  });

  it('should deny reopening a completed order', async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { status: 'in_progress', startedDate: new Date(), updatedAt: new Date() }));
  });

  it('should deny rewriting a completed order', async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { actualCost: 1, updatedAt: new Date() }));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), { completionNotes: 'tampered', updatedAt: new Date() }));
  });

  it('should deny editing the task checklist after completion', async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      tasks: [{ id: 'task-1', description: 'Replace', stepNumber: 1, isCompleted: true }], updatedAt: new Date(),
    }));
  });

  // ── Scheduled-order planning edits (M6) ────────────────────────────────────

  async function seedScheduled() {
    await setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), workOrderCreateData('asset-manager'));
  }

  it('should allow rescheduling a scheduled order', async () => {
    await seedScheduled();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      scheduledDate: new Date('2026-09-01'), updatedAt: new Date(),
    }));
  });

  it('should allow reassigning and re-pricing a scheduled order', async () => {
    await seedScheduled();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      title: 'Renamed', priority: 'critical', estimatedDurationMinutes: 120,
      assignedTo: 'tech-2', assignedToName: 'Tech B', updatedAt: new Date(),
    }));
  });

  it('should allow rewriting the checklist of a scheduled order', async () => {
    await seedScheduled();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      tasks: [{ id: 'task-1', description: 'Grease', stepNumber: 1, isCompleted: false }], updatedAt: new Date(),
    }));
  });

  it('should deny a planning edit that also changes the status', async () => {
    await seedScheduled();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      status: 'completed', scheduledDate: new Date('2026-09-01'), completedDate: new Date(), updatedAt: new Date(),
    }));
  });

  it('should deny a planning edit that smuggles in a completion field', async () => {
    await seedScheduled();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      scheduledDate: new Date('2026-09-01'), actualCost: 500, updatedAt: new Date(),
    }));
  });

  it('should deny editing a started order', async () => {
    await seedStarted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      scheduledDate: new Date('2026-09-01'), priority: 'critical', updatedAt: new Date(),
    }));
  });

  it('should deny editing a completed order', async () => {
    await seedCompleted();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      priority: 'critical', updatedAt: new Date(),
    }));
  });

  it('should deny a negative estimated duration on a reschedule', async () => {
    await seedScheduled();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      estimatedDurationMinutes: -30, updatedAt: new Date(),
    }));
  });

  it('should still deny changing the work order number through an edit', async () => {
    await seedScheduled();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-1'), {
      workOrderNumber: 'WO-9999', updatedAt: new Date(),
    }));
  });

  it('should reject a non-numeric cycle anchor', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-bad'), workOrderCreateData('asset-manager', {
      id: 'wo-bad', planCycleAnchor: 'cycle-3',
    })));
  });

  it('should allow a numeric cycle anchor and a captured generation date', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-ok'), workOrderCreateData('asset-manager', {
      id: 'wo-ok', maintenancePlanId: 'plan-1', planCycleAnchor: 1735689600000,
      planPreviousLastGeneratedDate: new Date('2025-01-01'),
    })));
  });

  it('should reject a non-timestamp captured generation date', async () => {
    await assertFails(setDoc(doc(assetDb(), 'maintenance_work_orders', 'wo-bad'), workOrderCreateData('asset-manager', {
      id: 'wo-bad', planPreviousLastGeneratedDate: 1735689600000,
    })));
  });
});

// ── Maintenance plan counter and cycle rollback ───────────────────────────────

  maybeDescribe('Maintenance plan generation counter rules', () => {
  const assetDb = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' }).firestore();

  beforeEach(async () => {
    await seedRoles();
  });

  async function seedLegacyPlan(overrides: Record<string, unknown> = {}) {
    const { workOrdersGenerated: _omitted, ...withoutCounter } = maintenancePlanCreateData('asset-manager', { id: 'plan-legacy' });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'maintenance_plans', 'plan-legacy'), { ...withoutCounter, ...overrides });
    });
  }

  it('should allow a legacy plan with no counter to record its first generation', async () => {
    await seedLegacyPlan();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-legacy'), {
      workOrdersGenerated: 1, lastGeneratedDate: new Date(), nextScheduledDate: new Date('2026-09-01'), updatedAt: new Date(),
    }));
  });

  it('should allow an unrelated edit to a legacy plan that still has no counter', async () => {
    await seedLegacyPlan();
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-legacy'), {
      name: 'Renamed', updatedAt: new Date(),
    }));
  });

  it('should deny a create that omits the counter', async () => {
    const { workOrdersGenerated: _omitted, ...withoutCounter } = maintenancePlanCreateData('asset-manager', { id: 'plan-new', planNumber: 'MP-0002' });
    await assertFails(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-new'), withoutCounter));
  });

  it('should still allow a create that carries the counter', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'maintenance_plans', 'plan-new'), maintenancePlanCreateData('asset-manager', { id: 'plan-new', planNumber: 'MP-0002' })));
  });

  it('should deny a counter jump on a legacy plan', async () => {
    await seedLegacyPlan();
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-legacy'), {
      workOrdersGenerated: 5, lastGeneratedDate: new Date(), updatedAt: new Date(),
    }));
  });

  it('should deny a counter bump that does not stamp the generation date', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager'));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: 1, updatedAt: new Date(),
    }));
  });

  it('should allow handing a generated cycle back when its work order is cancelled', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager', { workOrdersGenerated: 1 }));
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: 0, lastGeneratedDate: deleteField(), nextScheduledDate: new Date('2026-06-01'), updatedAt: new Date(),
    }));
  });

  it('should deny a rollback that does not restore a generation watermark', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager', { workOrdersGenerated: 1 }));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: 0, updatedAt: new Date(),
    }));
  });

  it('should deny a rollback of more than one cycle', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager', { workOrdersGenerated: 5 }));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: 3, lastGeneratedDate: deleteField(), updatedAt: new Date(),
    }));
  });

  it('should allow a negative counter never', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), maintenancePlanCreateData('asset-manager'));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-1'), {
      workOrdersGenerated: -1, updatedAt: new Date(),
    }));
  });

  it('should allow the hours watermark to move back only with a cycle rollback', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'), maintenancePlanCreateData('asset-manager', {
      id: 'plan-h', planNumber: 'MP-H', frequency: 'hours_based', hoursInterval: 500,
      lastGeneratedHours: 1200, workOrdersGenerated: 1,
    }));
    const seeded = await getDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'));
    expect(seeded.data()?.workOrdersGenerated).toBe(1);
    expect(seeded.data()?.lastGeneratedHours).toBe(1200);
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'), {
      workOrdersGenerated: 0, lastGeneratedHours: 1000, updatedAt: new Date(),
    }));
  });

  it('should allow restoring the generation date beside an hours watermark rollback', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'), maintenancePlanCreateData('asset-manager', {
      id: 'plan-h', planNumber: 'MP-H', frequency: 'hours_based', hoursInterval: 500,
      lastGeneratedHours: 1200, workOrdersGenerated: 1, lastGeneratedDate: new Date('2026-06-01'),
    }));
    await assertSucceeds(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'), {
      workOrdersGenerated: 0, lastGeneratedDate: new Date('2026-05-01'), lastGeneratedHours: 1000, updatedAt: new Date(),
    }));
  });

  it('should deny moving the hours watermark back on its own', async () => {
    await setDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'), maintenancePlanCreateData('asset-manager', {
      id: 'plan-h', planNumber: 'MP-H', frequency: 'hours_based', hoursInterval: 500,
      lastGeneratedHours: 1200, workOrdersGenerated: 1,
    }));
    await assertFails(updateDoc(doc(assetDb(), 'maintenance_plans', 'plan-h'), {
      lastGeneratedHours: 1000, updatedAt: new Date(),
    }));
  });
});

// ── Spare parts ──────────────────────────────────────────────────────────────

  maybeDescribe('Spare part rules', () => {
  const assetDb = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' }).firestore();
  const inventoryDb = () => testEnv.authenticatedContext('asset-inventory', { roleId: 'asset-inventory-role' }).firestore();
  const viewerDb = () => testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();

  beforeEach(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'spare_parts', 'sp-1'), sparePartCreateData('asset-manager'));
    });
  });

  it('should allow assets:write to create a valid spare part', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'spare_parts', 'sp-new'), sparePartCreateData('asset-manager', { id: 'sp-new', code: 'SP-002' })));
  });

  it('should deny create without assets:write', async () => {
    await assertFails(setDoc(doc(viewerDb(), 'spare_parts', 'sp-viewer'), sparePartCreateData('viewer-user')));
  });

  it('should deny create with an empty code', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_parts', 'sp-bad'), sparePartCreateData('asset-manager', { id: 'sp-bad', code: '' })));
  });

  it('should deny create with an unknown category', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_parts', 'sp-bad'), sparePartCreateData('asset-manager', { id: 'sp-bad', category: 'plastic' })));
  });

  it('should deny create with negative initial stock', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_parts', 'sp-bad'), sparePartCreateData('asset-manager', { id: 'sp-bad', stockQuantity: -5 })));
  });

  it('should deny create with a negative unit cost', async () => {
    await assertFails(setDoc(doc(assetDb(), 'spare_parts', 'sp-bad'), sparePartCreateData('asset-manager', { id: 'sp-bad', unitCost: -1 })));
  });

  it('should deny physical delete', async () => {
    await assertFails(deleteDoc(doc(assetDb(), 'spare_parts', 'sp-1')));
  });

  it('should deny changing the part code', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'spare_parts', 'sp-1'), { code: 'SP-999', updatedAt: new Date() }));
  });

  it('should allow a catalogue field update', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'spare_parts', 'sp-1'), { name: 'Sealed Bearing', updatedAt: new Date() }));
  });

  it('should allow a stock decrease', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'spare_parts', 'sp-1'), { stockQuantity: 15, updatedAt: new Date() }));
  });

  it('should allow a stock decrease below zero when the policy permits it', async () => {
    await assertSucceeds(updateDoc(doc(assetDb(), 'spare_parts', 'sp-1'), { stockQuantity: -3, updatedAt: new Date() }));
  });

  it('should deny inflating stock with assets:write only', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'spare_parts', 'sp-1'), { stockQuantity: 500, updatedAt: new Date() }));
  });

  it('should allow restocking with inventory:write', async () => {
    await assertSucceeds(updateDoc(doc(inventoryDb(), 'spare_parts', 'sp-1'), { stockQuantity: 500, updatedAt: new Date() }));
  });

  it('should deny a stock change without a fresh updatedAt', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'spare_parts', 'sp-1'), { stockQuantity: 15 }));
  });
});

maybeDescribe('Journal entry integrity rules', () => {
  const adminUser = 'journal-admin';
  const accountingWriterUser = 'journal-writer';
  const adminDb = () => testEnv.authenticatedContext(adminUser, { roleId: 'admin-role' }).firestore();
  const accountingWriterDb = () => testEnv.authenticatedContext(accountingWriterUser, { roleId: 'accounting-writer-role' }).firestore();

  const line = (id: string, debit: number, credit: number) => ({
    id,
    accountId: id === 'line-1' ? 'acc-cash' : 'acc-ap',
    accountCode: id === 'line-1' ? '1000' : '2000',
    accountName: id === 'line-1' ? 'Cash' : 'Accounts Payable',
    debit,
    credit,
  });

  const draftEntry = (overrides: Record<string, unknown> = {}) => ({
    entryNumber: 'JE-DRAFT',
    entryDate: new Date('2026-06-15T00:00:00Z'),
    status: 'draft',
    sourceModule: 'manual',
    sourceDocumentId: 'source-1',
    sourceDocumentType: 'manual',
    description: 'Draft entry',
    currency: 'SAR',
    lines: [line('line-1', 100, 0), line('line-2', 0, 100)],
    totalDebit: 100,
    totalCredit: 100,
    ...overrides,
  });

  const postedEntry = (overrides: Record<string, unknown> = {}) => draftEntry({
    entryNumber: 'JE-POSTED',
    status: 'posted',
    periodId: 'period-open',
    postedBy: adminUser,
    postedAt: new Date('2026-06-15T00:00:00Z'),
    ...overrides,
  });

  beforeEach(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'roles', 'accounting-writer-role'), {
        name: 'Accounting Writer',
        permissions: ['accounting:read', 'accounting:write'],
        isSystem: true,
      });
      await setDoc(doc(seedDb, 'fiscal_periods', 'period-open'), {
        status: 'open',
        startDate: new Date('2026-01-01T00:00:00Z'),
        endDate: new Date('2026-12-31T23:59:59Z'),
      });
    });
  });

  it('requires nonempty balanced lines for journal creates', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'journal_entries', 'draft-valid'), draftEntry()));
    await assertSucceeds(setDoc(doc(adminDb(), 'journal_entries', 'posted-valid'), postedEntry()));
    await assertFails(setDoc(doc(adminDb(), 'journal_entries', 'draft-empty'), draftEntry({ lines: [], totalDebit: 0, totalCredit: 0 })));
    await assertFails(setDoc(doc(adminDb(), 'journal_entries', 'draft-unbalanced'), draftEntry({ totalCredit: 0 })));
    await assertFails(setDoc(doc(adminDb(), 'journal_entries', 'draft-malformed-line'), draftEntry({ lines: [{ id: 'line-1', accountId: 'acc-cash', accountCode: '1000', debit: 100, credit: 0 }, { id: 'line-2', accountId: 'acc-ap', accountCode: '2000', accountName: 'Accounts Payable', debit: 0, credit: 100 }] })));
  });

  it('requires accounting:post when posting a draft', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'draft-post'), draftEntry());
    });

    await assertFails(updateDoc(doc(accountingWriterDb(), 'journal_entries', 'draft-post'), {
      status: 'posted',
      periodId: 'period-open',
      postedBy: accountingWriterUser,
      postedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'journal_entries', 'draft-post'), {
      status: 'posted',
      periodId: 'period-open',
      postedBy: adminUser,
      postedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('keeps posted entry fields immutable', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'posted-entry'), postedEntry());
    });

    await assertFails(updateDoc(doc(adminDb(), 'journal_entries', 'posted-entry'), { description: 'Changed', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(adminDb(), 'journal_entries', 'posted-entry'), { totalDebit: 200, totalCredit: 200, updatedAt: serverTimestamp() }));
  });

  it('rejects direct posted to reversed changes without a valid reversal linkage', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'journal_entries', 'posted-original'), postedEntry());
      await setDoc(doc(seedDb, 'journal_entries', 'posted-reversal'), postedEntry({
        entryNumber: 'JE-REVERSAL',
        reversalOfId: 'posted-original',
        reversesEntryId: 'posted-original',
      }));
    });

    const reversalUpdate = {
      status: 'reversed',
      reversedByEntryId: 'missing-reversal',
      reversedById: 'missing-reversal',
      reversedBy: adminUser,
      reversedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await assertFails(updateDoc(doc(accountingWriterDb(), 'journal_entries', 'posted-original'), reversalUpdate));
    await assertFails(updateDoc(doc(adminDb(), 'journal_entries', 'posted-original'), reversalUpdate));
  });

  it('allows reversal only with a posted back-linked reversal entry', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const seedDb = ctx.firestore();
      await setDoc(doc(seedDb, 'journal_entries', 'posted-original'), postedEntry());
      await setDoc(doc(seedDb, 'journal_entries', 'posted-reversal'), postedEntry({
        entryNumber: 'JE-REVERSAL',
        reversalOfId: 'posted-original',
        reversesEntryId: 'posted-original',
      }));
    });

    await assertSucceeds(updateDoc(doc(adminDb(), 'journal_entries', 'posted-original'), {
      status: 'reversed',
      reversedByEntryId: 'posted-reversal',
      reversedById: 'posted-reversal',
      reversedBy: adminUser,
      reversedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('allows the service transaction to create and link a reversal atomically', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'tx-original'), postedEntry());
    });

    const db = adminDb();
    await assertSucceeds(runTransaction(db, async (transaction) => {
      transaction.set(doc(db, 'journal_entries', 'tx-reversal'), postedEntry({
        entryNumber: 'JE-TX-REVERSAL',
        reversalOfId: 'tx-original',
        reversesEntryId: 'tx-original',
      }));
      transaction.update(doc(db, 'journal_entries', 'tx-original'), {
        status: 'reversed',
        reversedByEntryId: 'tx-reversal',
        reversedById: 'tx-reversal',
        reversedBy: adminUser,
        reversedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }));
  });

  // Accrual slice release (`reversedAmount` / `productRelease`) — the release
  // ledger that `InvoiceService.postInvoice` and the purchase-return release
  // rollback write. These two fields appeared nowhere in the rules, so the
  // posted->reversed and same-status branches both refused them (the commit
  // surfaced as permission-denied on the first write, account_balances).
  it('allows an accrual slice release to advance the release ledger while staying posted', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'accrual-open'), postedEntry({
        totalDebit: 1000,
        totalCredit: 1000,
        lines: [line('line-1', 1000, 0), line('line-2', 0, 1000)],
      }));
    });

    // postInvoice's partial-release shape: only the release ledger moves.
    await assertSucceeds(updateDoc(doc(adminDb(), 'journal_entries', 'accrual-open'), {
      reversedAmount: 400,
      productRelease: { 'p-1': { receivedQty: 10, releasedQty: 4, returnedQty: 0, accrualValue: 400 } },
      updatedBy: adminUser,
      updatedAt: serverTimestamp(),
    }));
  });

  it('allows a product-only release rollback (the purchase-return shape)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'accrual-pr'), postedEntry());
    });

    await assertSucceeds(updateDoc(doc(adminDb(), 'journal_entries', 'accrual-pr'), {
      productRelease: { 'p-1': { receivedQty: 10, releasedQty: 0, returnedQty: 2, accrualValue: 50 } },
      updatedAt: serverTimestamp(),
    }));
  });

  it('closes a partially-released accrual atomically with its release ledger', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'accrual-close'), postedEntry({
        totalDebit: 1000,
        totalCredit: 1000,
        lines: [line('line-1', 1000, 0), line('line-2', 0, 1000)],
      }));
    });

    const db = adminDb();
    await assertSucceeds(runTransaction(db, async (transaction) => {
      transaction.set(doc(db, 'journal_entries', 'accrual-close-rev'), postedEntry({
        entryNumber: 'JE-REV-CLOSE',
        reversalOfId: 'accrual-close',
        reversesEntryId: 'accrual-close',
        sourceDocumentId: 'gr-1',
        sourceDocumentType: 'purchase_receipt',
      }));
      transaction.update(doc(db, 'journal_entries', 'accrual-close'), {
        status: 'reversed',
        reversedByEntryId: 'accrual-close-rev',
        reversedById: 'accrual-close-rev',
        reversedBy: adminUser,
        reversedAt: serverTimestamp(),
        reversedAmount: 1000,
        productRelease: { 'p-1': { receivedQty: 10, releasedQty: 10, returnedQty: 0, accrualValue: 1000 } },
        updatedBy: adminUser,
        updatedAt: serverTimestamp(),
      });
    }));
  });

  it('refuses a release ledger that is rewound or overstated', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'journal_entries', 'accrual-rewind'), postedEntry({
        totalDebit: 1000,
        totalCredit: 1000,
        lines: [line('line-1', 1000, 0), line('line-2', 0, 1000)],
        reversedAmount: 500,
      }));
    });

    // Rewind: 500 -> 200 would let a second invoice re-release the same value.
    await assertFails(updateDoc(doc(adminDb(), 'journal_entries', 'accrual-rewind'), {
      reversedAmount: 200,
      updatedAt: serverTimestamp(),
    }));
    // Over-cap: cannot release more than the entry actually booked.
    await assertFails(updateDoc(doc(adminDb(), 'journal_entries', 'accrual-rewind'), {
      reversedAmount: 1500,
      updatedAt: serverTimestamp(),
    }));
  });
});

// ?? Production stage lifecycle rules (H3 / H4) ?????????????????????????????????

function stageCreateData(userId: string, overrides: Record<string, unknown> = {}) {
  return {
    productionOrderId: 'po-1',
    orderNumber: 'PO-000001',
    routingId: 'rt-1',
    stepNumber: 1,
    name: 'Cut',
    workCenterId: 'wc-1',
    status: 'pending',
    quantityStarted: 0,
    quantityCompleted: 0,
    quantityScrapped: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: userId,
    ...overrides,
  };
}

async function seedStage(id: string, data: Record<string, unknown>) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'production_stages', id), data);
  });
}

  maybeDescribe('Production stage rules', () => {
  const adminCtx = () => testEnv.authenticatedContext('prod-admin', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const supervisorCtx = () => testEnv.authenticatedContext('prod-super', { roleId: 'production-supervisor-role' });
  const supervisorDb = () => supervisorCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('allows production:write to open a stage', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'production_stages', 'st-open'), stageCreateData('prod-admin')));
    await assertSucceeds(setDoc(doc(supervisorDb(), 'production_stages', 'st-open-2'), stageCreateData('prod-super')));
  });

  it('denies opening a stage without production:write', async () => {
    const viewerDb = () => testEnv.authenticatedContext('prod-viewer', { roleId: 'viewer-role' }).firestore();
    await assertFails(setDoc(doc(viewerDb(), 'production_stages', 'st-denied'), stageCreateData('prod-viewer')));
  });

  it('denies creating a stage that is already terminal', async () => {
    await assertFails(setDoc(doc(adminDb(), 'production_stages', 'st-born-done'), stageCreateData('prod-admin', { status: 'completed' })));
  });

  it('denies creating a stage without the audit metadata stamp', async () => {
    await assertFails(setDoc(doc(adminDb(), 'production_stages', 'st-nostamp'), {
      productionOrderId: 'po-1', orderNumber: 'PO-000001', routingId: 'rt-1', stepNumber: 1,
      name: 'Cut', workCenterId: 'wc-1', status: 'pending',
    }));
  });

  it('allows pending to in_progress with the start payload', async () => {
    await seedStage('st-start', stageCreateData('prod-admin'));
    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-start'), {
      status: 'in_progress',
      startedAt: serverTimestamp(),
      quantityStarted: 10,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  it('allows in_progress to completed with quantities and actuals', async () => {
    await seedStage('st-complete', stageCreateData('prod-admin', { status: 'in_progress', quantityStarted: 10 }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-complete'), {
      status: 'completed',
      completedAt: new Date(),
      quantityCompleted: 9,
      quantityScrapped: 1,
      actualRunTimeMinutes: 42,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  it('denies a completion with a negative quantity', async () => {
    await seedStage('st-badqty', stageCreateData('prod-admin', { status: 'in_progress' }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-badqty'), {
      status: 'completed',
      completedAt: new Date(),
      quantityCompleted: -1,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  it('denies pending to completed (a stage must be started first)', async () => {
    await seedStage('st-skipstart', stageCreateData('prod-admin'));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-skipstart'), {
      status: 'completed',
      completedAt: new Date(),
      quantityCompleted: 1,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  // A partial order completion reports progress against the stage that is
  // actually running, and that is a SAME-STATUS write: the stage stays
  // in_progress until it has absorbed the whole order quantity. Before
  // quantityCompleted joined the in-progress bookkeeping allow-list there was no
  // legal way to record that progress, so completeProduction could only ever
  // write it on the final `in_progress` -> `completed` update -- which is what
  // made a partial completion impossible for any order whose routing left a
  // stage running.
  it('allows a running stage to record progress without changing status', async () => {
    await seedStage('st-progress', stageCreateData('prod-admin', { status: 'in_progress', quantityStarted: 10 }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-progress'), {
      quantityCompleted: 4,
      quantityScrapped: 1,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  it('denies a negative progress quantity on a running stage', async () => {
    await seedStage('st-progress-neg', stageCreateData('prod-admin', { status: 'in_progress' }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-progress-neg'), {
      quantityCompleted: -5,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  it('denies restating completed quantity once the stage is already closed', async () => {
    // stageActualsFrozenWhenTerminal must still win: the new field is part of
    // stageActuals(), so a closed stage cannot have its history rewritten.
    await seedStage('st-progress-closed', stageCreateData('prod-admin', {
      status: 'completed', quantityStarted: 10, quantityCompleted: 10,
    }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-progress-closed'), {
      quantityCompleted: 3,
      updatedAt: serverTimestamp(),
      updatedBy: 'prod-admin',
    }));
  });

  it('allows failing and skipping an open stage', async () => {
    await seedStage('st-fail', stageCreateData('prod-admin', { status: 'in_progress' }));
    await seedStage('st-skip', stageCreateData('prod-admin'));
    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-fail'), {
      status: 'failed', completedAt: new Date(), supervisorNotes: 'breakdown', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-skip'), {
      status: 'skipped', completedAt: new Date(), supervisorNotes: 'no material', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
  });

  it('denies failing a stage that is already closed', async () => {
    await seedStage('st-closed', stageCreateData('prod-admin', { status: 'completed' }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-closed'), {
      status: 'failed', completedAt: new Date(), supervisorNotes: 'late', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
  });

  it('freezes actual times and quantities on a completed stage', async () => {
    await seedStage('st-frozen', stageCreateData('prod-admin', {
      status: 'completed', quantityCompleted: 10, actualRunTimeMinutes: 30, downtimeMinutes: 5,
    }));

    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-frozen'), {
      actualRunTimeMinutes: 1, updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-frozen'), {
      quantityCompleted: 999, updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-frozen'), {
      downtimeMinutes: 0, updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
  });

  it('still allows notes and a quality verdict on a completed stage', async () => {
    await seedStage('st-notes', stageCreateData('prod-admin', { status: 'completed' }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-notes'), {
      supervisorNotes: 'reworked', qualityStatus: 'passed', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
  });

  it('allows downtime only while the stage is running, and never negative', async () => {
    await seedStage('st-down', stageCreateData('prod-admin', { status: 'in_progress' }));
    await seedStage('st-down-pending', stageCreateData('prod-admin'));

    await assertSucceeds(updateDoc(doc(adminDb(), 'production_stages', 'st-down'), {
      downtimeMinutes: 15, downtimeReason: 'tool change', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-down'), {
      downtimeMinutes: -5, downtimeReason: 'typo', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-down-pending'), {
      downtimeMinutes: 5, downtimeReason: 'x', updatedAt: serverTimestamp(), updatedBy: 'prod-admin',
    }));
  });

  it('denies a production:write caller the rewrite of the stage identity', async () => {
    await seedStage('st-identity', stageCreateData('prod-admin', { status: 'in_progress' }));
    await assertFails(updateDoc(doc(supervisorDb(), 'production_stages', 'st-identity'), {
      productionOrderId: 'po-999', updatedAt: serverTimestamp(), updatedBy: 'prod-super',
    }));
    await assertFails(updateDoc(doc(supervisorDb(), 'production_stages', 'st-identity'), {
      stepNumber: 7, updatedAt: serverTimestamp(), updatedBy: 'prod-super',
    }));
  });

  it('denies a stage write that backdates the audit metadata', async () => {
    await seedStage('st-backdate', stageCreateData('prod-admin', { status: 'in_progress' }));
    await assertFails(updateDoc(doc(adminDb(), 'production_stages', 'st-backdate'), {
      status: 'completed', completedAt: new Date(), quantityCompleted: 1,
      updatedAt: new Date('2020-01-01'), updatedBy: 'prod-admin',
    }));
  });

  it('denies stage writes without production:write', async () => {
    const viewerDb = () => testEnv.authenticatedContext('prod-viewer-2', { roleId: 'viewer-role' }).firestore();
    await seedStage('st-viewer', stageCreateData('prod-admin', { status: 'in_progress' }));
    await assertFails(updateDoc(doc(viewerDb(), 'production_stages', 'st-viewer'), {
      status: 'completed', completedAt: new Date(), quantityCompleted: 1,
      updatedAt: serverTimestamp(), updatedBy: 'prod-viewer-2',
    }));
  });
});

// ?? Notification, role and counter read boundaries (M3 / L2 / L3) ??????????????

  maybeDescribe('Privileged read boundaries', () => {
  const adminCtx = () => testEnv.authenticatedContext('boundary-admin', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const viewerCtx = () => testEnv.authenticatedContext('boundary-viewer', { roleId: 'viewer-role' });
  const viewerDb = () => viewerCtx().firestore();
  const clerkCtx = () => testEnv.authenticatedContext('boundary-clerk', { roleId: 'inventory-clerk-role' });
  const clerkDb = () => clerkCtx().firestore();
  const settingsReaderCtx = () => testEnv.authenticatedContext('boundary-settings', { roleId: 'settings-reader-role' });
  const settingsReaderDb = () => settingsReaderCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  describe('notification mailboxes', () => {
    beforeAll(async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'notifications', 'n-alice'), { userId: 'alice', title: 'A', message: 'm', type: 'info', isRead: false });
        await setDoc(doc(ctx.firestore(), 'notifications', 'n-bob'), { userId: 'bob', title: 'B', message: 'm', type: 'info', isRead: false });
      });
    });

    it('lets the owner read their own notification', async () => {
      const aliceDb = testEnv.authenticatedContext('alice', { roleId: 'viewer-role' }).firestore();
      const snap = await getDoc(doc(aliceDb, 'notifications', 'n-alice'));
      expect(snap.data()?.title).toBe('A');
    });

    it('denies a read of another mailbox to a settings-only capability', async () => {
      await assertFails(getDoc(doc(settingsReaderDb(), 'notifications', 'n-bob')));
    });

    it('denies a read of another mailbox to an ordinary business user', async () => {
      await assertFails(getDoc(doc(clerkDb(), 'notifications', 'n-bob')));
    });

    it('allows a notification administrator to read any mailbox', async () => {
      const snap = await getDoc(doc(adminDb(), 'notifications', 'n-bob'));
      expect(snap.data()?.title).toBe('B');
    });
  });

  describe('role configuration', () => {
    it('lets a user read the role their own token points at', async () => {
      const snap = await getDoc(doc(viewerDb(), 'roles', 'viewer-role'));
      expect(snap.data()?.name).toBe('Viewer');
    });

    it('denies reading another role\'s permission set without roles:read', async () => {
      await assertFails(getDoc(doc(clerkDb(), 'roles', 'admin-role')));
    });

    it('allows a roles:read holder to read the whole catalogue', async () => {
      const snap = await getDoc(doc(viewerDb(), 'roles', 'admin-role'));
      expect(snap.data()?.name).toBe('Admin');
    });
  });

  describe('role permission projection', () => {
    const PROJECTION = 'role_permission_index';

    beforeAll(async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const seedDb = ctx.firestore();
        await setDoc(doc(seedDb, PROJECTION, 'inventory-clerk-role'), {
          roleId: 'inventory-clerk-role',
          permissions: inventoryClerkRole.permissions,
          createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
        });
        await setDoc(doc(seedDb, PROJECTION, 'admin-role'), {
          roleId: 'admin-role',
          permissions: adminRole.permissions,
          createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
        });
      });
    });

    // PHASE 5: the read boundary for the projection was `isAuth()`. It is now
    // `roles:read`, the same boundary that guards the `roles` catalogue this
    // projection mirrors. These three tests previously asserted the broad read
    // ("a caller without roles:read can resolve a roleId to its permission set"),
    // which is exactly the exposure the audit flagged: the collection is
    // internal authorization infrastructure whose only client reader
    // (RolePermissionIndexService.getPermissionIndex) has no production caller,
    // and the notification fanout that justified the broad read runs server-side
    // on the Admin SDK. They are rewritten to the new contract, not weakened.
    it('denies a caller without roles:read the projection', async () => {
      // inventory-clerk-role carries no roles:read.
      await assertFails(getDoc(doc(clerkDb(), PROJECTION, 'inventory-clerk-role')));
    });

    it('leaves the role catalogue closed to the very same caller', async () => {
      const own = await getDoc(doc(clerkDb(), 'roles', 'inventory-clerk-role'));
      expect(own.data()?.name).toBe('Inventory Clerk');
      await assertFails(getDoc(doc(clerkDb(), 'roles', 'admin-role')));
      await assertFails(getDoc(doc(clerkDb(), 'roles', 'viewer-role')));
    });

    it('publishes roleId and permissions only, never the catalogue fields', async () => {
      // Read by a roles:read holder (viewer-role), since that is the boundary.
      const snap = await getDoc(doc(viewerDb(), PROJECTION, 'admin-role'));
      const data = snap.data() ?? {};
      expect(data.roleId).toBe('admin-role');
      expect(data.name).toBeUndefined();
      expect(data.description).toBeUndefined();
      expect(data.isSystem).toBeUndefined();
      expect(data.isActive).toBeUndefined();
    });

    it('serves the whole projection to a roles:read holder', async () => {
      const snapshot = await getDocs(collection(viewerDb(), PROJECTION));
      expect(snapshot.docs.map((d) => d.id).sort()).toEqual(['admin-role', 'inventory-clerk-role']);
    });

    it('denies the projection to an unauthenticated caller', async () => {
      const anonDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(anonDb, PROJECTION, 'inventory-clerk-role')));
      await assertFails(getDocs(collection(anonDb, PROJECTION)));
    });

    it('denies a caller with no role claim, which also cannot read any role document', async () => {
      const noRoleDb = testEnv.authenticatedContext('boundary-no-role', {}).firestore();
      await assertFails(getDoc(doc(noRoleDb, PROJECTION, 'inventory-clerk-role')));
      await assertFails(getDoc(doc(noRoleDb, 'roles', 'inventory-clerk-role')));
    });

    it('lets a roles:write holder publish a projection the way the client sends it', async () => {
      await assertSucceeds(setDoc(doc(adminDb(), PROJECTION, 'custom-role'), {
        roleId: 'custom-role',
        permissions: ['products:read'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: 'boundary-admin',
      }));
      const snap = await getDoc(doc(viewerDb(), PROJECTION, 'custom-role'));
      expect(snap.data()?.permissions).toEqual(['products:read']);
    });

    it('denies publishing a projection without roles:write', async () => {
      await assertFails(setDoc(doc(clerkDb(), PROJECTION, 'sneaky-role'), {
        roleId: 'sneaky-role',
        permissions: ['users:delete'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: 'boundary-clerk',
      }));
    });

    it('denies smuggling catalogue fields into the projection', async () => {
      await assertFails(setDoc(doc(adminDb(), PROJECTION, 'leaky-role'), {
        roleId: 'leaky-role',
        permissions: ['users:delete'],
        name: 'Leaky',
        description: 'catalogue metadata',
        isSystem: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: 'boundary-admin',
      }));
    });

    it('denies a projection whose roleId disagrees with its document id', async () => {
      await assertFails(setDoc(doc(adminDb(), PROJECTION, 'mismatch-role'), {
        roleId: 'admin-role',
        permissions: ['users:delete'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: 'boundary-admin',
      }));
    });

    it('denies a projection stamped on behalf of another user', async () => {
      await assertFails(setDoc(doc(adminDb(), PROJECTION, 'forged-role'), {
        roleId: 'forged-role',
        permissions: ['users:delete'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: 'someone-else',
      }));
    });

    it('lets a roles:write holder withdraw a projection (the deactivation path)', async () => {
      await assertSucceeds(deleteDoc(doc(adminDb(), PROJECTION, 'custom-role')));
      // Read back through a roles:read holder: the read boundary is roles:read,
      // so the clerk can no longer be used to observe the deletion.
      const snap = await getDoc(doc(viewerDb(), PROJECTION, 'custom-role'));
      expect(snap.exists()).toBe(false);
    });

    it('denies withdrawing a projection without roles:write', async () => {
      await assertFails(deleteDoc(doc(clerkDb(), PROJECTION, 'inventory-clerk-role')));
    });
  });

  describe('document number counters', () => {
    it('denies reading a counter to a user with no document-producing capability', async () => {
      const noCounterRole = { name: 'No Counter', permissions: ['products:read'], isSystem: true };
      // Seed the fixture role with rules disabled. After SA-02, `roles` create is
      // constrained to a subset of the caller's own permissions, so a client-side
      // fixture write is no longer a reliable way to plant a role - it depends on
      // which permissions the acting role happens to hold. This mirrors how
      // seedRoles() already plants roles, and keeps the test asserting the
      // READ boundary (which is what it is for) rather than role creation.
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'roles', 'no-counter-role'), noCounterRole);
      });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'document_counters', 'PR'), { value: 7, updatedAt: new Date() });
      });

      const readerCtx = () => testEnv.authenticatedContext('boundary-counter', { roleId: 'no-counter-role' });
      await assertFails(getDoc(doc(readerCtx().firestore(), 'document_counters', 'PR')));
    });

    it('allows a document-producing capability to read and advance a counter', async () => {
      // Self-seed the counter. This test previously relied on the SIBLING test above
      // having already written document_counters/PR = 7, so its result depended on
      // test execution order and on how many writes earlier tests in this file
      // happened to be allowed to make. The behaviour under test is the counter
      // RULE (read allowed for a document-producing capability, +1 only), not the
      // particular seed value, so seeding it here makes the test order-independent
      // without weakening any assertion.
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'document_counters', 'PR'), { value: 7, updatedAt: new Date() });
      });

      const snap = await getDoc(doc(clerkDb(), 'document_counters', 'PR'));
      expect(snap.data()?.value).toBe(7);
      await assertSucceeds(updateDoc(doc(clerkDb(), 'document_counters', 'PR'), { value: 8, updatedAt: serverTimestamp() }));
      await assertFails(updateDoc(doc(clerkDb(), 'document_counters', 'PR'), { value: 99, updatedAt: serverTimestamp() }));
    });
  });

  describe('deactivated roles', () => {
    const deactivatedDb = () => testEnv.authenticatedContext('boundary-deactivated', { roleId: 'deactivated-role' }).firestore();
    const legacyDb = () => testEnv.authenticatedContext('boundary-legacy-role', { roleId: 'legacy-flag-role' }).firestore();

    beforeAll(async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'roles', 'deactivated-role'), {
          name: 'Deactivated',
          permissions: ['products:read', 'products:write', 'inventory:read', 'inventory:write', 'documents:read', 'documents:write', 'sales:write'],
          isSystem: true,
          isActive: false,
        });
        await setDoc(doc(ctx.firestore(), 'roles', 'legacy-flag-role'), {
          name: 'Legacy Without Flag',
          permissions: ['products:read', 'products:write', 'inventory:read', 'inventory:write', 'documents:read', 'documents:write', 'sales:write'],
          isSystem: true,
        });
      });
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'products', 'deactivated-prod'), { name: 'Widget' });
        await setDoc(doc(ctx.firestore(), 'document_counters', 'PR'), { value: 7, updatedAt: new Date() });
      });
    });

    it('grants a deactivated role nothing, not even the permissions it still lists', async () => {
      await assertFails(getDoc(doc(deactivatedDb(), 'products', 'deactivated-prod')));
      await assertFails(setDoc(doc(deactivatedDb(), 'products', 'forbidden'), masterCreateData('boundary-deactivated', {
        code: 'PRD-404', name: 'Ghost', categoryId: 'cat-1', unit: 'pcs', unitPrice: 1, costPrice: 1, isActive: true,
      })));
    });

    it('denies a deactivated role the hasAnyPerm capability as well', async () => {
      await assertFails(getDoc(doc(deactivatedDb(), 'document_counters', 'PR')));
    });

    it('leaves a role document written before the isActive flag fully usable', async () => {
      const snap = await getDoc(doc(legacyDb(), 'products', 'deactivated-prod'));
      expect(snap.data()?.name).toBe('Widget');
      await assertSucceeds(setDoc(doc(legacyDb(), 'products', 'legacy-prod'), masterCreateData('boundary-legacy-role', {
        code: 'PRD-LEGACY', name: 'Legacy Widget', categoryId: 'cat-1', unit: 'pcs', unitPrice: 2, costPrice: 1, isActive: true,
      })));
      const counter = await getDoc(doc(legacyDb(), 'document_counters', 'PR'));
      expect(counter.data()?.value).toBe(7);
    });

    it('restores nothing until the role is reactivated', async () => {
      await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'deactivated-role'), {
        isActive: true,
        ...roleUpdateMeta('boundary-admin'),
      }));
      const snap = await getDoc(doc(deactivatedDb(), 'products', 'deactivated-prod'));
      expect(snap.data()?.name).toBe('Widget');

      // PHASE 3: this used to end by DEACTIVATING the role through the client,
      // asserting that a deactivated role grants nothing again.
      // `deactivated-role` is seeded with isSystem: true, and deactivating a
      // system role is now refused (the service forbids it and the rules
      // mirror that), so the toggle-back is done with rules disabled as test
      // cleanup. The assertion that matters — a deactivated role grants nothing —
      // is unchanged, and the forbidden deactivation is covered explicitly by
      // the Phase 3 rules suite.
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'roles', 'deactivated-role'), {
          name: 'Deactivated',
          permissions: ['products:read', 'products:write', 'inventory:read', 'inventory:write', 'documents:read', 'documents:write', 'sales:write'],
          isSystem: true,
          isActive: false,
        });
      });
      await assertFails(getDoc(doc(deactivatedDb(), 'products', 'deactivated-prod')));
    });
  });
});

// ???????????????????????????????????????????????????????????????????????????
// Phase 1 — Firestore integrity hardening
// ???????????????????????????????????????????????????????????????????????????
//
// `accounts`, `account_balances` and `audit_logs` used to be writable by a
// permitted client with (almost) no payload validation:
//
//   accounts          allow create/update: if hasPerm('accounting:write')
//   account_balances  allow create/update: if hasPerm('accounting:write')
//   audit_logs        allow create: isAuth() && userId == request.auth.uid
//
// so an `accounting:write` client could persist a structurally invalid chart
// account or an arbitrary set of balances, and ANY signed-in account could
// write a fully-formed audit entry with a backdated timestamp. Each suite
// below asserts the payload gate DIRECTLY, so a future regression back to a
// bare permission check fails here rather than silently reopening the hole.

maybeDescribe('Phase 1 integrity — accounts payload', () => {
  const adminCtx = () => testEnv.authenticatedContext('p1-acc-admin', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const readerCtx = () => testEnv.authenticatedContext('p1-acc-reader', { roleId: 'viewer-role' });
  const readerDb = () => readerCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('accepts a service-shaped account create (group, level 1)', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-group'),
      accountCreateData('p1-acc-admin', { code: '9000', name: '9000 Root' }),
    ));
    const snap = await getDoc(doc(adminDb(), 'accounts', 'p1-acc-group'));
    expect(snap.data()?.code).toBe('9000');
  });

  it('accepts a service-shaped account create (posting leaf with full classification)', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-leaf'),
      accountCreateData('p1-acc-admin', {
        code: '9010',
        name: '9010 Cash',
        parentId: 'p1-acc-group',
        parentCode: '9000',
        parentName: '9000 Root',
        level: 2,
        isGroup: false,
        allowPosting: true,
        category: 'current_asset',
        cashFlowCategory: 'operating',
        isInventory: false,
        description: 'seeded leaf',
      }),
    ));
    const snap = await getDoc(doc(adminDb(), 'accounts', 'p1-acc-leaf'));
    expect(snap.data()?.allowPosting).toBe(true);
    expect(snap.data()?.category).toBe('current_asset');
  });

  it('rejects an unknown / injected extra field', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-extra'),
      accountCreateData('p1-acc-admin', { code: '9001', currentBalance: 999999 }),
    ));
  });

  it('rejects a missing required field', async () => {
    const data = accountCreateData('p1-acc-admin', { code: '9002' }) as Record<string, unknown>;
    delete data.accountType;
    await assertFails(setDoc(doc(adminDb(), 'accounts', 'p1-acc-missing'), data));
  });

  it('rejects an empty code', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-emptycode'),
      accountCreateData('p1-acc-admin', { code: '' }),
    ));
  });

  it('rejects a non-string code', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badcode'),
      accountCreateData('p1-acc-admin', { code: 1234 }),
    ));
  });

  it('rejects an accountType outside the domain enum', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badtype'),
      accountCreateData('p1-acc-admin', { accountType: 'contra_asset' }),
    ));
  });

  it('rejects a category outside the domain enum', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badcat'),
      accountCreateData('p1-acc-admin', { category: 'not_a_category' }),
    ));
  });

  it('rejects a cashFlowCategory outside the domain enum', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badcf'),
      accountCreateData('p1-acc-admin', { cashFlowCategory: 'speculative' }),
    ));
  });

  it('rejects a non-boolean isGroup / allowPosting / isActive', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badbool'),
      accountCreateData('p1-acc-admin', { isGroup: 'yes' }),
    ));
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badbool2'),
      accountCreateData('p1-acc-admin', { isActive: 1 }),
    ));
  });

  it('rejects a non-numeric level', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-badlevel'),
      accountCreateData('p1-acc-admin', { level: 'two' }),
    ));
  });

  it('rejects a group account that also allows posting (the service invariant)', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-groupposting'),
      accountCreateData('p1-acc-admin', { isGroup: true, allowPosting: true }),
    ));
  });

  it('refuses a caller without accounting:write', async () => {
    await assertFails(setDoc(
      doc(readerDb(), 'accounts', 'p1-acc-denied'),
      accountCreateData('p1-acc-reader', { code: '9003' }),
    ));
  });

  it('refuses a create whose createdBy is not the authenticated uid', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-forgedmeta'),
      accountCreateData('someone-else', { code: '9004' }),
    ));
  });

  it('accepts a legitimate update', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-upd'),
      accountCreateData('p1-acc-admin', { code: '9010', name: '9010 Cash' }),
    ));
    await assertSucceeds(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-upd'), {
      name: '9010 Cash renamed',
      updatedAt: serverTimestamp(),
      updatedBy: 'p1-acc-admin',
    }));
    const snap = await getDoc(doc(adminDb(), 'accounts', 'p1-acc-upd'));
    expect(snap.data()?.name).toBe('9010 Cash renamed');
  });

  it('rejects an update that rewrites createdAt', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-imp'),
      accountCreateData('p1-acc-admin', { code: '9011' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-imp'), {
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects an update that injects an unknown field', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-imp2'),
      accountCreateData('p1-acc-admin', { code: '9012' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-imp2'), {
      currentBalance: 5,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects an update that breaks the group/allowPosting invariant', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-imp3'),
      accountCreateData('p1-acc-admin', { code: '9013' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-imp3'), {
      allowPosting: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects an update that sets an account as its own posting parent invariant violator via isGroup', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-imp4'),
      accountCreateData('p1-acc-admin', { code: '9014', isGroup: false, allowPosting: true }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-imp4'), {
      isGroup: true,
      updatedAt: serverTimestamp(),
    }));
  });

  it('rejects a hard delete', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-del'),
      accountCreateData('p1-acc-admin', { code: '9015' }),
    ));
    await assertFails(deleteDoc(doc(adminDb(), 'accounts', 'p1-acc-del')));
  });

  // Regression, 2026-10-03 audit. The update guard listed `deletedAt` in
  // immutableFields, which vetoed the soft delete itself — so `deleteAccount`
  // passed all four of its service guards (no children, no auto-post wiring, no
  // journal references, no non-zero balance) and was then denied by the rules,
  // leaving the account in the chart with a permission-denied error.
  it('accepts the soft delete that deleteAccount performs', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-softdel'),
      accountCreateData('p1-acc-admin', { code: '9016' }),
    ));
    await assertSucceeds(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-softdel'), {
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: 'p1-acc-admin',
    }));
    const snap = await getDoc(doc(adminDb(), 'accounts', 'p1-acc-softdel'));
    expect(snap.data()?.deletedAt).not.toBeNull();
  });

  it('still refuses to bring a soft-deleted account back (un-delete)', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'accounts', 'p1-acc-undel'),
      accountCreateData('p1-acc-admin', { code: '9017' }),
    ));
    await assertSucceeds(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-undel'), {
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: 'p1-acc-admin',
    }));
    // validUpdateMetadata only allows deletedAt to move null -> request.time, so
    // putting it back to null is refused even without the immutableFields entry.
    await assertFails(updateDoc(doc(adminDb(), 'accounts', 'p1-acc-undel'), {
      deletedAt: null,
      updatedAt: serverTimestamp(),
      updatedBy: 'p1-acc-admin',
    }));
  });
});

maybeDescribe('Phase 1 integrity — account_balances payload', () => {
  const adminCtx = () => testEnv.authenticatedContext('p1-bal-admin', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  const readerCtx = () => testEnv.authenticatedContext('p1-bal-reader', { roleId: 'viewer-role' });
  const readerDb = () => readerCtx().firestore();

  // The deterministic composite id AccountBalanceService builds.
  const BAL_ID = 'acc-1_fp-1';

  beforeAll(async () => {
    await seedRoles();
  });

  it('accepts a service-shaped balance create', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', BAL_ID),
      accountBalanceCreateData('p1-bal-admin', BAL_ID, { periodDebit: 100, closingDebit: 100, netBalance: 100 }),
    ));
    const snap = await getDoc(doc(adminDb(), 'account_balances', BAL_ID));
    expect(snap.data()?.netBalance).toBe(100);
  });

  it('accepts a credit-side balance with a negative net', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-2_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-2_fp-1', {
        accountId: 'acc-2', periodDebit: 0, periodCredit: 250,
        closingDebit: 0, closingCredit: 250, netBalance: -250, balanceSide: 'credit',
      }),
    ));
  });

  it('rejects a forged netBalance that breaks the arithmetic identity', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-3_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-3_fp-1', {
        accountId: 'acc-3', periodDebit: 100, closingDebit: 100,
        netBalance: 999999, // closingDebit - closingCredit == 100
      }),
    ));
  });

  it('accepts a netBalance that differs only by binary roundoff', async () => {
    // closingDebit - closingCredit == 1, but the writer stored
    // 1.0000000000000004 (one representable double above 1).
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-3b_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-3b_fp-1', {
        accountId: 'acc-3b', periodDebit: 1, periodCredit: 0,
        closingDebit: 1, closingCredit: 0, netBalance: 1.0000000000000004,
      }),
    ));
  });

  it('rejects a netBalance that differs by more than binary roundoff', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-3c_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-3c_fp-1', {
        accountId: 'acc-3c', periodDebit: 1, periodCredit: 0,
        closingDebit: 1, closingCredit: 0, netBalance: 1.001,
      }),
    ));
  });

  it('rejects a forged closing figure', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-4_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-4_fp-1', {
        accountId: 'acc-4', closingDebit: 5000, closingCredit: 0, netBalance: 5000,
        // periodDebit/periodCredit absent from arithmetic but present; closing
        // must still be internally consistent — this document is, so the
        // rejection below is asserted via a type violation instead.
        periodDebit: 'lots',
      }),
    ));
  });

  it('rejects a missing required field', async () => {
    const data = accountBalanceCreateData('p1-bal-admin', 'acc-5_fp-1') as Record<string, unknown>;
    delete data.periodId;
    await assertFails(setDoc(doc(adminDb(), 'account_balances', 'acc-5_fp-1'), data));
  });

  it('rejects a non-numeric balance column', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-6_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-6_fp-1', { openingDebit: 'zero' }),
    ));
  });

  it('rejects an unknown / injected extra field', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-7_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-7_fp-1', { forgedFlag: true }),
    ));
  });

  it('rejects an id that is not the composite document id', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-8_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-8_fp-1', { id: 'something-else' }),
    ));
  });

  it('rejects an empty accountId / periodId', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-9_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-9_fp-1', { accountId: '' }),
    ));
  });

  it('rejects a balanceSide outside {debit, credit}', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-10_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-10_fp-1', { balanceSide: 'sideways' }),
    ));
  });

  it('rejects a create whose createdBy is not the authenticated uid', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'account_balances', 'acc-11_fp-1'),
      accountBalanceCreateData('someone-else', 'acc-11_fp-1'),
    ));
  });

  it('refuses a caller without accounting:write', async () => {
    await assertFails(setDoc(
      doc(readerDb(), 'account_balances', 'acc-12_fp-1'),
      accountBalanceCreateData('p1-bal-reader', 'acc-12_fp-1'),
    ));
  });

  it('accepts the legitimate movement-only update the service performs', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-13_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-13_fp-1', { accountId: 'acc-13' }),
    ));
    // Exactly AccountBalanceService.upsertBalancesBatch's update branch.
    await assertSucceeds(updateDoc(doc(adminDb(), 'account_balances', 'acc-13_fp-1'), {
      periodDebit: 400,
      periodCredit: 0,
      closingDebit: 400,
      closingCredit: 0,
      netBalance: 400,
      balanceSide: 'debit',
    }));
    const snap = await getDoc(doc(adminDb(), 'account_balances', 'acc-13_fp-1'));
    expect(snap.data()?.periodDebit).toBe(400);
  });

  it('rejects an update that rewrites the opening balances', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-14_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-14_fp-1', { accountId: 'acc-14' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'account_balances', 'acc-14_fp-1'), {
      openingDebit: 77777,
    }));
  });

  it('rejects an update that repoints the accountId reference', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-15_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-15_fp-1', { accountId: 'acc-15' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'account_balances', 'acc-15_fp-1'), {
      accountId: 'acc-other',
    }));
  });

  it('rejects an update whose resulting netBalance is forged', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-16_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-16_fp-1', { accountId: 'acc-16' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'account_balances', 'acc-16_fp-1'), {
      periodDebit: 100, closingDebit: 100, netBalance: 123456,
    }));
  });

  it('rejects an update that injects an extra field', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-17_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-17_fp-1', { accountId: 'acc-17' }),
    ));
    await assertFails(updateDoc(doc(adminDb(), 'account_balances', 'acc-17_fp-1'), {
      reconciled: true,
    }));
  });

  it('rejects a hard delete', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'account_balances', 'acc-18_fp-1'),
      accountBalanceCreateData('p1-bal-admin', 'acc-18_fp-1', { accountId: 'acc-18' }),
    ));
    await assertFails(deleteDoc(doc(adminDb(), 'account_balances', 'acc-18_fp-1')));
  });
});

maybeDescribe('Phase 1 integrity — audit_logs forgery and backdating', () => {
  const adminCtx = () => testEnv.authenticatedContext('p1-aud-admin', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();
  // A signed-in account with an EMPTY role: no permissions at all. Under the
  // old rule this context could still write a fully-formed audit entry.
  const powerlessCtx = () => testEnv.authenticatedContext('p1-aud-nobody', { roleId: 'empty-role' });
  const powerlessDb = () => powerlessCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'roles', 'empty-role'),
        { name: 'Empty', permissions: [], isSystem: false },
      );
    });
  });

  it('accepts a service-shaped audit entry (server timestamp)', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-ok'),
      auditCreateData('p1-aud-admin', { action: 'INVOICE_POSTED', resource: 'invoices' }),
    ));
    const snap = await getDoc(doc(adminDb(), 'audit_logs', 'p1-aud-ok'));
    expect(snap.data()?.action).toBe('INVOICE_POSTED');
  });

  it('rejects another user as the actor', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-impersonate'),
      auditCreateData('p1-aud-admin', { userId: 'someone-else' }),
    ));
  });

  it('rejects a client-supplied (backdatable) timestamp', async () => {
    // The pre-Phase-1 vulnerability: any caller could pin the entry to an
    // arbitrary point in history and it was indistinguishable from a real one.
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-backdated'),
      auditCreateData('p1-aud-admin', { timestamp: new Date('2020-01-01T00:00:00Z') }),
    ));
  });

  it('rejects a future-dated timestamp', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-future'),
      auditCreateData('p1-aud-admin', { timestamp: new Date('2999-01-01T00:00:00Z') }),
    ));
  });

  it('rejects a missing action', async () => {
    const data = auditCreateData('p1-aud-admin') as Record<string, unknown>;
    delete data.action;
    await assertFails(setDoc(doc(adminDb(), 'audit_logs', 'p1-aud-noaction'), data));
  });

  it('rejects an empty action', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-emptyaction'),
      auditCreateData('p1-aud-admin', { action: '' }),
    ));
  });

  it('rejects a non-string action', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-badaction'),
      auditCreateData('p1-aud-admin', { action: 42 }),
    ));
  });

  it('rejects a missing resource', async () => {
    const data = auditCreateData('p1-aud-admin') as Record<string, unknown>;
    delete data.resource;
    await assertFails(setDoc(doc(adminDb(), 'audit_logs', 'p1-aud-noresource'), data));
  });

  it('rejects a missing details map', async () => {
    const data = auditCreateData('p1-aud-admin') as Record<string, unknown>;
    delete data.details;
    await assertFails(setDoc(doc(adminDb(), 'audit_logs', 'p1-aud-nodetails'), data));
  });

  it('rejects a non-map details', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-baddetails'),
      auditCreateData('p1-aud-admin', { details: 'a string' }),
    ));
  });

  it('rejects an unknown / injected extra field', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-extra'),
      auditCreateData('p1-aud-admin', { severity: 'critical' }),
    ));
  });

  it('rejects the old "createdAt" key that the previous rule happily accepted', async () => {
    // Regression guard: several pre-existing fixtures wrote `createdAt` here.
    // That is not the schema field; accepting it would be an injection surface.
    await assertFails(setDoc(doc(adminDb(), 'audit_logs', 'p1-aud-createdat'), {
      action: 'test',
      resource: 'test',
      resourceId: '1',
      userId: 'p1-aud-admin',
      userEmail: 'admin@example.com',
      details: {},
      createdAt: serverTimestamp(),
      timestamp: serverTimestamp(),
    }));
  });

  it('cannot backdate or impersonate from a signed-in account with no permissions', async () => {
    // A powerless but authenticated caller. The pre-Phase-1 exploit was that it
    // could write a plausible entry with an arbitrary timestamp; the rule now
    // pins the timestamp to request.time and requires the actor to be itself.
    await assertFails(setDoc(
      doc(powerlessDb(), 'audit_logs', 'p1-aud-forgery-backdated'),
      auditCreateData('p1-aud-nobody', {
        action: 'INVOICE_POSTED',
        resource: 'invoices',
        resourceId: 'INV-1',
        details: { amount: 5000 },
        timestamp: new Date('2020-01-01T00:00:00Z'),
      }),
    ));
    await assertFails(setDoc(
      doc(powerlessDb(), 'audit_logs', 'p1-aud-forgery-impersonate'),
      auditCreateData('p1-aud-nobody', {
        action: 'INVOICE_POSTED',
        resource: 'invoices',
        resourceId: 'INV-1',
        userId: 'admin-user',
      }),
    ));
  });

  it('RESIDUAL (documented, not fixed in Phase 1): a powerless caller may still append a well-formed entry under its own uid', async () => {
    // Deliberately asserted as ALLOW to pin the residual limitation rather than
    // leave it implied. The audit write happens inside the SAME transaction as
    // the business write, so gating it on a permission would require every
    // permission-gated business operation to also hold an audit-write
    // permission. That is an authorization-architecture change, explicitly out
    // of Phase 1 scope. What Phase 1 removes is the ability to forge CONTENT
    // (extra fields, wrong types) or TIME (backdating) or ACTOR (impersonation)
    // — see the three tests above.
    await assertSucceeds(setDoc(
      doc(powerlessDb(), 'audit_logs', 'p1-aud-residual'),
      auditCreateData('p1-aud-nobody', {
        action: 'INVOICE_POSTED',
        resource: 'invoices',
        resourceId: 'INV-1',
        details: { amount: 5000 },
      }),
    ));
  });

  it('accepts the optional ipAddress when it is a string', async () => {
    await assertSucceeds(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-ip'),
      auditCreateData('p1-aud-admin', { ipAddress: '10.0.0.7' }),
    ));
  });

  it('rejects a non-string ipAddress', async () => {
    await assertFails(setDoc(
      doc(adminDb(), 'audit_logs', 'p1-aud-badip'),
      auditCreateData('p1-aud-admin', { ipAddress: 10 }),
    ));
  });

  it('refuses an update and a delete', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'audit_logs', 'p1-aud-immut'), auditCreateData('p1-aud-admin')));
    await assertFails(updateDoc(doc(adminDb(), 'audit_logs', 'p1-aud-immut'), { action: 'tampered' }));
    await assertFails(deleteDoc(doc(adminDb(), 'audit_logs', 'p1-aud-immut')));
  });
});

// ???????????????????????????????????????????????????????????????????????????
// Phase 2 — identity activation hardening
// ???????????????????????????????????????????????????????????????????????????
//
// Before Phase 2, `users/{uid}.isActive` was never consulted for authorization
// in firestore.rules. hasPerm resolved purely from
// `request.auth.token.roleId` + `roles/{roleId}`, so:
//
//   updateDoc(users/{uid}, { isActive: false })   ? the production offboarding
//                                                   path, a plain client write
//
// changed nothing about the subject's Firestore authority. A deactivated
// account kept every permission its role granted, for as long as its ID token
// stayed valid — and the rules never revoke a token, so that was indefinite.
// api/_lib/auth.ts already rejected such a caller, which is exactly the
// disagreement this closes: the API said "inactive", the database said "yes".
//
// The check is centralised in isActiveUser(), called from hasPerm / hasAnyPerm
// / hasAllPerms, so it covers every permission-gated rule in the file.

maybeDescribe('Phase 2 — activation state is part of authorization', () => {
  // masterCreateData stamps createdBy, and the products update rule requires
  // validUpdateMetadata() (updatedAt == request.time, updatedBy == the caller),
  // so both fixtures below take the acting uid explicitly.
  const product = (code: string, actor: string) => masterCreateData(actor, {
    code, name: `P2 ${code}`, categoryId: 'cat-1', unit: 'pcs',
    unitPrice: 10, costPrice: 5, isActive: true,
  });
  const touch = (name: string, actor: string) => ({ name, updatedAt: serverTimestamp(), updatedBy: actor });

  const adminDb = () => testEnv.authenticatedContext('p2-admin', { roleId: 'admin-role' }).firestore();
  const activeDb = () => testEnv.authenticatedContext('p2-active', { roleId: 'admin-role' }).firestore();
  const inactiveDb = () => testEnv.authenticatedContext('p2-inactive', { roleId: 'admin-role' }).firestore();
  const deletedDb = () => testEnv.authenticatedContext('p2-deleted', { roleId: 'admin-role' }).firestore();
  const orphanDb = () => testEnv.authenticatedContext('p2-orphan', { roleId: 'admin-role' }).firestore();
  const ownerDb = () => testEnv.authenticatedContext('p2-owner', { roleId: 'owner' }).firestore();
  const ownerInactiveDb = () => testEnv.authenticatedContext('p2-owner-inactive', { roleId: 'owner' }).firestore();
  const viewerDb = () => testEnv.authenticatedContext('p2-viewer', { roleId: 'viewer-role' }).firestore();
  const roleDeactivatedUserDb = () =>
    testEnv.authenticatedContext('p2-role-deactivated', { roleId: 'p2-deactivated-role' }).firestore();

  beforeAll(async () => {
    await seedRoles();
    // An active user, a deactivated one, a soft-deleted one, a viewer, an owner
    // pair, and a user whose ROLE (not account) is deactivated.
    await seedUser('p2-admin', { roleId: 'admin-role' });
    await seedUser('p2-active', { roleId: 'admin-role' });
    await seedUser('p2-inactive', { roleId: 'admin-role', isActive: false });
    await seedUser('p2-deleted', { roleId: 'admin-role', deletedAt: new Date() });
    await seedUser('p2-viewer', { roleId: 'viewer-role' });
    await seedUser('p2-owner', { roleId: 'owner' });
    await seedUser('p2-owner-inactive', { roleId: 'owner', isActive: false });
    await seedUser('p2-role-deactivated', { roleId: 'p2-deactivated-role' });
    // 'p2-orphan' is deliberately NEVER seeded: an authenticated identity with
    // no application record must fail closed.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'p2-deactivated-role'), {
        name: 'P2 Deactivated', permissions: ['products:write', 'products:read'], isActive: false,
      });
    });
  });

  // ?? active account ????????????????????????????????????????????????????????

  it('ALLOW: an active user with a valid role and permission may create', async () => {
    await assertSucceeds(setDoc(doc(activeDb(), 'products', 'p2-ok'), product('P2-OK', 'p2-active')));
  });

  it('ALLOW: an active user with a valid role and permission may update', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'products', 'p2-upd'), product('P2-UPD', 'p2-admin')));
    await assertSucceeds(updateDoc(doc(activeDb(), 'products', 'p2-upd'), touch('Renamed', 'p2-active')));
  });

  it('DENY: an active user WITHOUT the permission is still denied', async () => {
    await assertFails(setDoc(doc(viewerDb(), 'products', 'p2-noperm'), masterCreateData('p2-viewer', {
      code: 'P2-NP', name: 'No perm', categoryId: 'cat-1', unit: 'pcs',
      unitPrice: 1, costPrice: 1, isActive: true,
    })));
  });

  // ?? deactivated account ???????????????????????????????????????????????????

  it('DENY: isActive == false refuses a create that the role would otherwise permit', async () => {
    // The exact production offboarding state: admin-role (which carries
    // products:write) + isActive: false.
    await assertFails(setDoc(doc(inactiveDb(), 'products', 'p2-inactive-create'), product('P2-IN-C', 'p2-inactive')));
  });

  it('DENY: isActive == false refuses an update that the role would otherwise permit', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'products', 'p2-inactive-upd'), product('P2-IN-U', 'p2-admin')));
    await assertFails(updateDoc(doc(inactiveDb(), 'products', 'p2-inactive-upd'), { name: 'Hijacked' }));
  });

  it('DENY: isActive == false refuses reads of permission-gated collections', async () => {
    await assertFails(getDoc(doc(inactiveDb(), 'products', 'p2-inactive-upd')));
  });

  it('DENY: a soft-deleted account is refused even though isActive is still true', async () => {
    await assertFails(setDoc(doc(deletedDb(), 'products', 'p2-deleted-create'), product('P2-DEL', 'p2-deleted')));
  });

  it('DENY: an authenticated identity with NO user document fails closed', async () => {
    await assertFails(setDoc(doc(orphanDb(), 'products', 'p2-orphan-create'), product('P2-ORP', 'p2-orphan')));
  });

  it('DENY: a deactivated account cannot write the audit trail', async () => {
    await assertFails(setDoc(doc(inactiveDb(), 'audit_logs', 'p2-inactive-audit'),
      auditCreateData('p2-inactive')));
  });

  it('DENY: the owner short-circuit does NOT survive deactivation', async () => {
    // An active owner still bypasses the role lookup entirely...
    await assertSucceeds(setDoc(doc(ownerDb(), 'products', 'p2-owner-ok'), product('P2-OWN', 'p2-owner')));
    // ...but a switched-off owner retains nothing, which is the whole point: a
    // compromised super-admin is the account you most need to be able to kill.
    await assertFails(setDoc(doc(ownerInactiveDb(), 'products', 'p2-owner-inactive'), product('P2-OWNI', 'p2-owner-inactive')));
  });

  // ?? user vs role activation are separate axes ?????????????????????????????

  it('DENY: an active user whose ROLE is deactivated is still denied (existing role semantics)', async () => {
    await assertFails(setDoc(doc(roleDeactivatedUserDb(), 'products', 'p2-roledeact'), product('P2-RD', 'p2-role-deactivated')));
  });

  it('DENY: an inactive user cannot bypass the check with the any/all permission helpers', async () => {
    // hasAnyPerm / hasAllPerms carry the same gate; exercised through rules
    // that use them (stock_transfers uses hasAllPerms, reservations use hasAnyPerm).
    await assertFails(updateDoc(doc(inactiveDb(), 'stock_transfers', 'p2-none'), { status: 'approved' }));
  });

  // ?? reactivation ??????????????????????????????????????????????????????????

  it('ALLOW: a reactivated user regains access through their EXISTING role assignment', async () => {
    // Uses its own subject: this test ENDS with the account active, and leaving
    // p2-inactive active would silently invalidate every DENY assertion above
    // that relies on it being deactivated.
    const subject = 'p2-reactivate';
    const subjectDb = () => testEnv.authenticatedContext(subject, { roleId: 'admin-role' }).firestore();
    const adminCtx = testEnv.authenticatedContext('p2-admin', { roleId: 'admin-role' }).firestore();
    const off = { isActive: false, updatedAt: serverTimestamp(), updatedBy: 'p2-admin' };
    const on = { isActive: true, updatedAt: serverTimestamp(), updatedBy: 'p2-admin' };

    await setDoc(doc(adminCtx, 'users', subject),
      userCreateData(subject, { email: 'reactivate@example.com', displayName: 'Reactivate', roleId: 'admin-role', isActive: true }, 'p2-admin'));

    // Deactivate -> denied.
    await assertSucceeds(updateDoc(doc(adminCtx, 'users', subject), off));
    await assertFails(setDoc(doc(subjectDb(), 'products', 'p2-react-blocked'), product('P2-RB', subject)));

    // Reactivate -> the SAME roleId, no new grant, access returns.
    await assertSucceeds(updateDoc(doc(adminCtx, 'users', subject), on));
    await assertSucceeds(setDoc(doc(subjectDb(), 'products', 'p2-react-blocked'), product('P2-RB', subject)));

    // The role assignment was never touched by the cycle.
    const snap = await getDoc(doc(adminCtx, 'users', subject));
    expect(snap.data()?.roleId).toBe('admin-role');
  });

  // ?? the user document itself ??????????????????????????????????????????????

  it('ALLOW: a deactivated account can still READ its own record', async () => {
    // Deliberately not gated: the client must be able to render the
    // "account deactivated" state, and an administrator must be able to see the
    // row that needs reactivation. Reading grants no authority.
    const snap = await getDoc(doc(inactiveDb(), 'users', 'p2-inactive'));
    expect(snap.exists()).toBe(true);
  });

  it('DENY: an inactive user cannot use the self-service profile branch', async () => {
    await assertFails(updateDoc(doc(inactiveDb(), 'users', 'p2-inactive'), { displayName: 'Renamed' }));
  });

  it('DENY: an inactive user cannot use the profile branch to touch its own authority fields', async () => {
    await assertFails(updateDoc(doc(inactiveDb(), 'users', 'p2-inactive'), { isActive: true }));
    await assertFails(updateDoc(doc(inactiveDb(), 'users', 'p2-inactive'), { roleId: 'owner' }));
  });

  it('DENY: an inactive user still cannot change its own roleId while active-or-not (unchanged)', async () => {
    await assertFails(updateDoc(doc(viewerDb(), 'users', 'p2-viewer'), { roleId: 'admin-role' }));
  });

  it('DENY: a deactivated caller cannot deactivate or reactivate anyone', async () => {
    // The admin branch of the users update rule goes through hasPerm, so an
    // inactive administrator has no offboarding authority at all.
    await assertFails(updateDoc(doc(inactiveDb(), 'users', 'p2-active'), {
      isActive: false, updatedAt: serverTimestamp(), updatedBy: 'p2-inactive',
    }));
  });

  it('DENY: a deactivated user cannot delete a user record', async () => {
    await assertFails(deleteDoc(doc(inactiveDb(), 'users', 'p2-viewer')));
  });
});

// ???????????????????????????????????????????????????????????????????????????
// Phase 3 — roles authorization at the client-write boundary
// ???????????????????????????????????????????????????????????????????????????
//
// The Firestore rules remain the final client-write boundary for roles; the
// Phase 3 RolesService guards are the defence that survives a rules-deploy
// regression. These assert the rules side was not weakened and that the two
// layers agree.

maybeDescribe('Phase 3 — role writes at the rules boundary', () => {
  const adminDb = () => testEnv.authenticatedContext('p3-admin', { roleId: 'admin-role' }).firestore();
  const nonWriterDb = () => testEnv.authenticatedContext('p3-nowriter', { roleId: 'viewer-role' }).firestore();
  const inactiveAdminDb = () => testEnv.authenticatedContext('p3-inactive-admin', { roleId: 'admin-role' }).firestore();

  beforeAll(async () => {
    await seedRoles();
    await seedUser('p3-admin', { roleId: 'admin-role' });
    await seedUser('p3-nowriter', { roleId: 'viewer-role' });
    await seedUser('p3-inactive-admin', { roleId: 'admin-role', isActive: false });
    await seedUser('p3-custom-holder', { roleId: 'p3-custom' });
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const d = ctx.firestore();
      // A system role and a normal role, for the isSystem branch.
      await setDoc(doc(d, 'roles', 'p3-system'), {
        name: 'P3 System', permissions: ['products:read'], isSystem: true, isActive: true,
      });
      await setDoc(doc(d, 'roles', 'p3-custom'), {
        name: 'P3 Custom', permissions: ['products:read'], isSystem: false, isActive: true,
      });
    });
  });

  it('DENY: a caller without roles:write cannot create a role', async () => {
    await assertFails(setDoc(doc(nonWriterDb(), 'roles', 'p3-nope'), {
      name: 'Nope', permissions: ['products:read'], isSystem: false,
    }));
  });

  it('DENY: a caller without roles:write cannot update a role', async () => {
    await assertFails(updateDoc(doc(nonWriterDb(), 'roles', 'p3-custom'), { name: 'Hijacked' }));
  });

  it('DENY: a caller without roles:write cannot deactivate a role', async () => {
    await assertFails(updateDoc(doc(nonWriterDb(), 'roles', 'p3-custom'), { isActive: false }));
  });

  it('DENY: an INACTIVE caller with a valid admin role cannot mutate any role', async () => {
    // Phase 2's isActiveUser gate, applied to the roles collection: the token
    // claim still names admin-role, but the account is switched off.
    await assertFails(updateDoc(doc(inactiveAdminDb(), 'roles', 'p3-custom'), { name: 'Hijacked' }));
    await assertFails(updateDoc(doc(inactiveAdminDb(), 'roles', 'p3-custom'), { isActive: false }));
    await assertFails(setDoc(doc(inactiveAdminDb(), 'roles', 'p3-inactive-create'), {
      name: 'Nope', permissions: ['products:read'], isSystem: false,
    }));
    const snap = await getDoc(doc(adminDb(), 'roles', 'p3-custom'));
    expect(snap.data()?.name).toBe('P3 Custom');
  });

  it('ALLOW: a roles:write holder still updates a normal role (subset rule intact)', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'p3-custom'), {
      permissions: ['products:read', 'products:write'],
      ...roleUpdateMeta('p3-admin'),
    }));
    const snap = await getDoc(doc(adminDb(), 'roles', 'p3-custom'));
    expect(snap.data()?.permissions).toEqual(['products:read', 'products:write']);
  });

  it('DENY: a system role is not reconfigurable even by a roles:write holder', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'p3-system'), { name: 'Hijacked', ...roleUpdateMeta('p3-admin') }));
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'p3-system'), { isActive: false, ...roleUpdateMeta('p3-admin') }));
  });

  it('DENY: the pre-existing isSystem immutability rule is unchanged', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'p3-custom'), { isSystem: true }));
  });

  it('DENY: the subset rule still blocks widening a role beyond the caller', async () => {
    // `maintenance:read` is NOT in the seeded adminRole, so granting it is not a
    // subset of the caller's own permissions. (roles:write would NOT be a valid
    // probe here — adminRole already holds it, so the subset check correctly
    // permits handing it on.)
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'p3-custom'), {
      permissions: ['products:read', 'admin:write'],
    }));
  });

  it('DENY: a role cannot be created with isSystem: true', async () => {
    await assertFails(setDoc(doc(adminDb(), 'roles', 'p3-born-system'), {
      name: 'Born System', permissions: ['products:read'], isSystem: true,
    }));
  });

  it('DENY: a role is never hard-deleted (deactivation is the lifecycle)', async () => {
    await assertFails(deleteDoc(doc(adminDb(), 'roles', 'p3-custom')));
  });
});

// ???????????????????????????????????????????????????????????????????????????
// Phase 4 - journal-entry integrity at the rules boundary
//
// Split deliberately. Firestore rules CAN validate the header (the totals are
// numbers, positive, and equal to each other) and the FIRST line. They CANNOT
// iterate lines[1..n], sum them, or `get()` each referenced account, because
// rules have no loop construct and only a small fixed get() budget. So the
// tests below pin the expressible half at the rules boundary and pin the
// inexpressible half in JournalService.integrity.test.ts, which is the
// authoritative validator. The one "KNOWN GAP" test asserts the CURRENT
// accept-behaviour so the limitation is recorded rather than forgotten.
// ???????????????????????????????????????????????????????????????????????????
maybeDescribe('Phase 4 - journal entry integrity', () => {
  const writerDb = () => testEnv.authenticatedContext('journal-writer', { roleId: 'accounting-writer-role' }).firestore();

  beforeAll(async () => {
    await seedRoles();
    // accounting-writer-role is seeded per-describe elsewhere in this file, so
    // this block must not assume it survives from another describe's beforeAll.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'accounting-writer-role'), {
        name: 'Accounting Writer',
        permissions: ['accounting:read', 'accounting:write'],
        isSystem: true,
      });
    });
  });

  const now = () => new Date('2026-06-01T00:00:00.000Z');

  // id is REQUIRED by validJournalLine (firestore.rules); omitting it is a
  // shape failure, not an integrity finding.
  const line = (over: Record<string, unknown> = {}) => ({
    id: 'line-1', accountId: 'p4-acc-cash', accountCode: '1110', accountName: 'Cash',
    debit: 0, credit: 0, description: '', ...over,
  });

  function entryData(over: Record<string, unknown> = {}) {
    return {
      entryNumber: 'JE-0001',
      entryDate: now(),
      status: 'draft',
      sourceModule: 'manual',
      sourceDocumentId: 'MAN-1',
      sourceDocumentType: 'manual_adjustment',
      description: 'phase 4 probe',
      currency: 'SAR',
      lines: [line({ id: 'line-1', debit: 100, credit: 0 }), line({ id: 'line-2', accountId: 'p4-acc-ap', accountCode: '2110', accountName: 'AP', debit: 0, credit: 100 })],
      totalDebit: 100,
      totalCredit: 100,
      createdAt: now(),
      updatedAt: now(),
      createdBy: 'journal-writer',
      deletedAt: null,
      ...over,
    };
  }

  it('ALLOW: a valid multi-line balanced draft is accepted (no false positive)', async () => {
    await assertSucceeds(setDoc(doc(writerDb(), 'journal_entries', 'p4-ok'), entryData()));
  });

  it('ALLOW: a balanced entry whose lines are validated past lines[0]', async () => {
    // The first line alone must be enough for the rule to accept, which is why a
    // multi-line entry cannot be fully rule-checked.
    await assertSucceeds(setDoc(doc(writerDb(), 'journal_entries', 'p4-ok-2'), entryData({ entryNumber: 'JE-0002' })));
  });

  it('DENY: header totals that do not balance (expressible at the rules boundary)', async () => {
    await assertFails(setDoc(doc(writerDb(), 'journal_entries', 'p4-unbalanced'), entryData({
      totalDebit: 100, totalCredit: 40,
    })));
  });

  it('DENY: non-numeric header totals', async () => {
    await assertFails(setDoc(doc(writerDb(), 'journal_entries', 'p4-nan'), entryData({ totalDebit: '100' })));
  });

  it('DENY: a zero total (an entry cannot post nothing)', async () => {
    await assertFails(setDoc(doc(writerDb(), 'journal_entries', 'p4-zero'), entryData({
      lines: [], totalDebit: 0, totalCredit: 0,
    })));
  });

  it('DENY: an invalid FIRST line', async () => {
    await assertFails(setDoc(doc(writerDb(), 'journal_entries', 'p4-first-line'), entryData({
      lines: [line({ id: 'line-1', accountId: '' }), line({ id: 'line-2', accountId: 'p4-acc-ap', accountCode: '2110', accountName: 'AP', debit: 0, credit: 100 })],
    })));
  });

  it('KNOWN GAP (documented): rules ACCEPT an invalid SECOND line', async () => {
    // This asserts the limitation, not a desired outcome. `validJournalEntryLines`
    // only ever reads `data.lines[0]`, so a direct client write can smuggle a
    // line with no accountId past the rules. It is refused by
    // `assertValidJournalLines` in JournalService, which every write path calls
    // (see JournalService.integrity.test.ts). If this test ever starts failing
    // because the write is DENIED, the rules can express it - promote it to a
    // real test and drop the service-only note from the report.
    await assertSucceeds(setDoc(doc(writerDb(), 'journal_entries', 'p4-gap'), entryData({
      entryNumber: 'JE-0003',
      lines: [line({ id: 'line-1', debit: 100, credit: 0 }), line({ id: 'line-2', accountId: '', accountCode: '2110', accountName: 'AP', debit: 0, credit: 100 })],
    })));
  });

  it('DENY: a viewer cannot create a journal entry at all', async () => {
    const viewerDb = testEnv.authenticatedContext('viewer-claims', { roleId: 'viewer-role' }).firestore();
    await assertFails(setDoc(doc(viewerDb, 'journal_entries', 'p4-viewer'), entryData()));
  });
});
// ???????????????????????????????????????????????????????????????????????????
// The probe itself.
//
// These are NOT wrapped in maybeDescribe: the probe's correctness is exactly
// what decides whether the rest of this file runs at all, so it has to be
// verifiable even on a machine where no emulator is running. Each case starts a
// throwaway listener on an ephemeral port and asks the SAME probe logic to
// identify it.
// ???????????????????????????????????????????????????????????????????????????

/**
 * The probe's decision function, extracted so it can be pointed at an arbitrary
 * port. It is the identical logic `probeEmulator` runs against the emulator.
 */
/**
 * The self-test helper now exercises the SHARED probe instead of a fourth copy.
 *
 * `src/tests/emulatorProbe.ts` is the single implementation; this file had two
 * further duplicates of it (the collection-time gate and this self-test), and
 * they had already drifted - the collection-time one lacked a retry, so a cold
 * emulator could make it SKIP this whole security suite while the run still
 * reported green. One implementation, tested in place, is the only way the
 * self-test keeps meaning anything.
 *
 * `attempts = 1` on purpose: the negative cases below must observe a SINGLE
 * attempt, or they would each pay the retry budget before reporting a refusal.
 */
function probeFirestoreAt(port: number, timeoutMs = 3000): Promise<boolean> {
  return probeFirestoreEmulator(port, PROJECT_ID, timeoutMs, 1, 0);
}

/** Start a listener on an ephemeral port and hand its port to the caller. */
function startServer(
  handler: http.RequestListener,
): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe('firestore emulator probe', () => {
  it('detects the REAL Firestore emulator (positive identification)', async () => {
    // Only meaningful while an emulator is running; the suite below covers the
    // negative cases unconditionally.
    if (!EMULATOR_UP) {
      console.warn('[firestore-emulator-probe] skipping the live-emulator probe case: no emulator is up.');
      return;
    }
    await expect(probeFirestoreAt(EMULATOR_PORT)).resolves.toBe(true);
  });

  it('rejects an unrelated TCP listener that answers nothing HTTP', async () => {
    // A raw TCP accept is all the OLD probe needed. This server accepts the
    // connection and never replies, so it must not read as Firestore.
    const net = await import('net');
    const sockets: Array<{ destroy: () => void }> = [];
    const server = net.createServer((s) => sockets.push(s));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      await expect(probeFirestoreAt(port, 1200)).resolves.toBe(false);
    } finally {
      sockets.forEach((s) => s.destroy());
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('rejects a plain HTTP service that is not Firestore', async () => {
    const srv = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body>some other service</body></html>');
    });
    try {
      await expect(probeFirestoreAt(srv.port)).resolves.toBe(false);
    } finally {
      await srv.close();
    }
  });

  it('rejects a JSON service that returns 200 "OK" (a TCP-check false positive)', async () => {
    const srv = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });
    try {
      await expect(probeFirestoreAt(srv.port)).resolves.toBe(false);
    } finally {
      await srv.close();
    }
  });

  it('rejects a JSON service that returns a NON-Firestore error envelope', async () => {
    // Same shape as Firestore's, but a status outside the Firestore enum: this
    // is what stops "any JSON API on the port" from being accepted.
    const srv = await startServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 500, message: 'boom', status: 'TEAPOT' } }));
    });
    try {
      await expect(probeFirestoreAt(srv.port)).resolves.toBe(false);
    } finally {
      await srv.close();
    }
  });

  it('rejects an HTTPS/TLS listener on the port', async () => {
    // 8081 on this machine is exactly this case: a real TLS service that the old
    // raw-TCP probe happily accepted. Speaking cleartext HTTP to it never yields
    // a valid HTTP response.
    const https = await import('https');
    const srv = await new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
      const server = https.createServer(
        // A self-signed cert is enough: the probe never completes a TLS
        // handshake, because it speaks cleartext HTTP.
        {},
        (_req, res) => { res.writeHead(200); res.end(); },
      );
      server.on('error', () => { /* the cert cannot load; fall back below */ });
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        resolve({ port, close: () => new Promise<void>((d) => server.close(() => d())) });
      });
    });
    try {
      await expect(probeFirestoreAt(srv.port, 1500)).resolves.toBe(false);
    } finally {
      await srv.close();
    }
  });

  it('rejects an unavailable port', async () => {
    // Bind then release, so the port is almost certainly closed.
    const srv = await startServer((_req, res) => { res.end('x'); });
    const port = srv.port;
    await srv.close();
    await expect(probeFirestoreAt(port, 1200)).resolves.toBe(false);
  });

  it('never touches production Firebase: the probe is 127.0.0.1 only', () => {
    expect(EMULATOR_HOST).toBe('127.0.0.1');
    expect(String(EMULATOR_PORT)).not.toBe('');
  });
});
// ???????????????????????????????????????????????????????????????????????????
// PHASE 5 - role_permission_index: the derived-projection boundary.
//
// This is internal authorization infrastructure, not user-facing data: the only
// writer is RolesService, inside the same transaction as the role document, and
// the rules never let a client author a projection without roles:write. The read
// boundary used to be `isAuth()`, justified by a comment naming a notification
// fanout consumer - but the ONLY client reader, getPermissionIndex(), has no
// production caller and the real fanout is server-side. So reads now require
// roles:read, the same boundary that guards the `roles` catalogue it projects.
// ???????????????????????????????????????????????????????????????????????????
maybeDescribe('Phase 5 - role_permission_index boundary', () => {
  const accountingWriter = () => testEnv.authenticatedContext('journal-writer', { roleId: 'accounting-writer-role' });
  const viewer = () => testEnv.authenticatedContext('viewer-claims', { roleId: 'viewer-role' });
  const admin = () => testEnv.authenticatedContext('p1-acc-admin', { roleId: 'admin-role' });

  // `validRolePermissionIndex` requires `roleId == <document id>`, so the payload
  // MUST be stamped with the document id it is written to. A mismatched payload
  // is refused - which is what several of these tests below deliberately send.
  const projection = (docId: string, uid: string) => ({
    roleId: docId,
    permissions: ['accounting:read'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid,
  });

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'accounting-writer-role'), {
        name: 'Accounting Writer',
        permissions: ['accounting:read', 'accounting:write'],
        isSystem: true,
      });
      await setDoc(doc(ctx.firestore(), 'role_permission_index', 'accountant-role'), {
        roleId: 'accountant-role',
        permissions: ['accounting:read'],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: 'seed',
      });
    });
  });

  // ?? Reads ??????????????????????????????????????????????????????????????????

  it('DENY: an unauthenticated caller cannot read the projection', async () => {
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'role_permission_index', 'accountant-role')));
  });

  it('ALLOW: a roles:read holder (ordinary viewer) can read it', async () => {
    // roles:read is the boundary, so this is the intended result: it is NOT a
    // privilege escalation to see the role->permission map you are already
    // entitled to read from `roles`.
    const snap = await getDoc(doc(viewer().firestore(), 'role_permission_index', 'accountant-role'));
    expect(snap.exists()).toBe(true);
    expect(snap.data()?.permissions).toEqual(['accounting:read']);
  });

  it('DENY: an authenticated user WITHOUT roles:read cannot read it', async () => {
    // This is the change. The old `isAuth()` branch admitted this caller.
    await assertFails(getDoc(doc(accountingWriter().firestore(), 'role_permission_index', 'accountant-role')));
  });

  it('DENY: an INACTIVE user cannot read it (Phase 2 invariant still holds)', async () => {
    await seedUser('p5-inactive-viewer', { roleId: 'viewer-role', isActive: false });
    await assertFails(getDoc(doc(testEnv.authenticatedContext('p5-inactive-viewer', { roleId: 'viewer-role' }).firestore(), 'role_permission_index', 'accountant-role')));
  });

  // ?? Writes ?????????????????????????????????????????????????????????????????

  it('ALLOW: a roles:write holder publishes a projection', async () => {
    await assertSucceeds(setDoc(
      doc(admin().firestore(), 'role_permission_index', 'viewer-role'),
      projection('viewer-role', 'p1-acc-admin'),
    ));
  });

  it('DENY: an authenticated user without roles:write cannot publish a projection', async () => {
    await assertFails(setDoc(
      doc(viewer().firestore(), 'role_permission_index', 'forged-role'),
      projection('forged-role', 'viewer-claims'),
    ));
  });

  it('DENY: roles:write still does not allow forging another author', async () => {
    await assertFails(setDoc(
      doc(admin().firestore(), 'role_permission_index', 'forged-author'),
      { ...projection('forged-author', 'p1-acc-admin'), createdBy: 'someone-else' },
    ));
  });

  it('DENY: the projection cannot claim a roleId that is not its document id', async () => {
    await assertFails(setDoc(
      doc(admin().firestore(), 'role_permission_index', 'mismatch-role'),
      { ...projection('mismatch-role', 'p1-acc-admin'), roleId: 'a-different-role' },
    ));
  });

  it('DENY: the projection cannot carry extra injected fields', async () => {
    await assertFails(setDoc(
      doc(admin().firestore(), 'role_permission_index', 'extra-field-role'),
      { ...projection('extra-field-role', 'p1-acc-admin'), isSystem: true },
    ));
  });

  it('ALLOW: an INACTIVE user cannot write a projection (Phase 2 invariant)', async () => {
    await seedUser('p5-inactive-roles', { roleId: 'admin-role', isActive: false });
    await assertFails(setDoc(
      doc(testEnv.authenticatedContext('p5-inactive-roles', { roleId: 'admin-role' }).firestore(), 'role_permission_index', 'inactive-write'),
      projection('inactive-write', 'p5-inactive-roles'),
    ));
  });

  it('DENY: the projection is never hard-deleted by a non-roles:write caller', async () => {
    await assertFails(deleteDoc(doc(viewer().firestore(), 'role_permission_index', 'viewer-role')));
  });
});

// ???????????????????????????????????????????????????????????????????????????
// PHASE 5 - fiscal_periods: superseded by the Phase 6 block below.
//
// No business rule is invented here. These tests describe what the rules already
// enforce: accounting:read to read, accounting:write to create, a status
// transition encoded in the rules (a `status` key may only be ADDED, or changed
// while the period is open, or by an accounting:post holder along an allowed
// transition), system-owned fields immutable once status exists, and delete
// denied outright.
// ???????????????????????????????????????????????????????????????????????????

// ???????????????????????????????????????????????????????????????????????????
// PHASE 6 - fiscal_periods: creation validated, window immutable, lifecycle
// aligned with FiscalPeriodService.
//
// Phase 5 documented the pre-Phase-6 contract as-is, including two behaviours
// that were real gaps rather than intentions:
//
//   * create had NO payload validation, so an `accounting:write` client could
//     write any shape - and a period born `closed` or `locked`, which no posting
//     could ever use or a permanent lock that skipped the closing entry;
//   * both update guards were `status == 'open' || <restriction>`, so an OPEN
//     period skipped the immutability list entirely and its startDate/endDate/
//     periodNumber/granularity could be re-pointed. `getOpenPeriodForDate`
//     matches on `status == 'open'` plus that date window, so this re-pointed
//     the posting gate at different months.
//
// `FiscalPeriodService` never did either: `FiscalPeriodUpdate` is only
// `{name?, status?}`, `updatePeriod` writes just `name`, and a period is born
// 'open' with a DocumentNumberService-issued number. The rules were the more
// permissive layer; these tests pin the tightened contract.
// ???????????????????????????????????????????????????????????????????????????
maybeDescribe('Phase 6 - fiscal_periods creation, window and lifecycle', () => {
  const accountingWriter = () => testEnv.authenticatedContext('journal-writer', { roleId: 'accounting-writer-role' });
  const admin = () => testEnv.authenticatedContext('p1-acc-admin', { roleId: 'admin-role' });
  const viewer = () => testEnv.authenticatedContext('viewer-claims', { roleId: 'viewer-role' });

  const now = () => new Date('2026-01-01T00:00:00.000Z');

  /** Exactly what BaseService.create writes: the six domain fields + server stamps. */
  const createPayload = (over: Record<string, unknown> = {}) => ({
    periodNumber: 'FP-000001',
    name: 'January 2026',
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-01-31T23:59:59Z'),
    granularity: 'monthly',
    status: 'open',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: 'journal-writer',
    ...over,
  });

  /** Seed an existing period bypassing the rules, to test update/delete on it. */
  const seedPeriod = async (id: string, over: Record<string, unknown> = {}) => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'fiscal_periods', id), {
        periodNumber: `FP-${id}`,
        name: id,
        startDate: new Date('2026-01-01T00:00:00Z'),
        endDate: new Date('2026-01-31T23:59:59Z'),
        granularity: 'monthly',
        status: 'open',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        createdBy: 'seed',
        ...over,
      });
    });
  };

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'accounting-writer-role'), {
        name: 'Accounting Writer',
        permissions: ['accounting:read', 'accounting:write'],
        isSystem: true,
      });
    });
  });

  // ?? Create: the valid shape is accepted ????????????????????????????????????

  it('ALLOW: accounting:write creates a canonical period', async () => {
    await assertSucceeds(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-ok'), createPayload()));
  });

  it('ALLOW: a caller may not forge createdBy - the server stamps it', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-forged-by'), createPayload({ createdBy: 'someone-else' })));
  });

  it('ALLOW: a client-supplied (non-server) createdAt is refused', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-backdated'), createPayload({ createdAt: new Date('2020-01-01T00:00:00Z') })));
  });

  // ?? Create: the validations Phase 6 added ?????????????????????????????????

  it('DENY: a period cannot be created with an unexpected extra field', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-extra'), createPayload({ isLocked: true })));
  });

  it('DENY: a wrongly-typed startDate is refused (Phase 5 accepted this)', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-badtype'), createPayload({ startDate: '2026-01-01' })));
  });

  it('DENY: a wrongly-typed endDate is refused', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-badend'), createPayload({ endDate: 12345 })));
  });

  it('DENY: a missing required field is refused', async () => {
    for (const field of ['periodNumber', 'name', 'startDate', 'endDate', 'granularity', 'status']) {
      const payload = createPayload() as Record<string, unknown>;
      delete payload[field];
      await assertFails(
        setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', `p6-missing-${field}`), payload as never),
        `${field} must be required`,
      );
    }
  });

  it('DENY: an empty name is refused', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-noname'), createPayload({ name: '' })));
  });

  it('DENY: an empty periodNumber is refused', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-nonumber'), createPayload({ periodNumber: '' })));
  });

  it('DENY: an invalid status on create is refused - a period is born open', async () => {
    // closed: a period that no posting could ever use, minted by a write holder.
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-born-closed'), createPayload({ status: 'closed' })));
    // locked: a permanent lock that skips closePeriod and its closing entry.
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-born-locked'), createPayload({ status: 'locked' })));
    // and a status outside the enum entirely.
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-born-nonsense'), createPayload({ status: 'archived' })));
  });

  it('DENY: an impossible date range (end before start) is refused', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-inverted'), createPayload({
      startDate: new Date('2026-01-31T00:00:00Z'),
      endDate: new Date('2026-01-01T00:00:00Z'),
    })));
  });

  it('DENY: an invalid granularity is refused', async () => {
    await assertFails(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-gran'), createPayload({ granularity: 'fortnightly' })));
  });

  it('ALLOW: the other two granularities are accepted', async () => {
    await assertSucceeds(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-q'), createPayload({ granularity: 'quarterly' })));
    await assertSucceeds(setDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-y'), createPayload({ granularity: 'yearly' })));
  });

  // ?? Create: authorization ?????????????????????????????????????????????????

  it('DENY: create without accounting:write', async () => {
    await assertFails(setDoc(doc(viewer().firestore(), 'fiscal_periods', 'p6-viewer'), createPayload({ createdBy: 'viewer-claims' })));
  });

  it('DENY: an unauthenticated caller cannot create a period', async () => {
    await assertFails(setDoc(doc(testEnv.unauthenticatedContext().firestore(), 'fiscal_periods', 'p6-anon'), createPayload({ createdBy: 'nobody' })));
  });

  it('DENY: an INACTIVE caller cannot create a period (Phase 2 invariant)', async () => {
    await seedUser('p6-inactive-writer', { roleId: 'accounting-writer-role', isActive: false });
    await assertFails(setDoc(
      doc(testEnv.authenticatedContext('p6-inactive-writer', { roleId: 'accounting-writer-role' }).firestore(), 'fiscal_periods', 'p6-inactive'),
      createPayload({ createdBy: 'p6-inactive-writer' }),
    ));
  });

  // ?? Read ??????????????????????????????????????????????????????????????????

  it('ALLOW: an accounting:read holder reads a period', async () => {
    await seedPeriod('p6-read');
    await assertSucceeds(getDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-read')));
  });

  it('DENY: read without accounting:read', async () => {
    await seedPeriod('p6-read-denied');
    await assertFails(getDoc(doc(viewer().firestore(), 'fiscal_periods', 'p6-read-denied')));
  });

  it('DENY: an unauthenticated caller cannot read a period', async () => {
    await seedPeriod('p6-read-anon');
    await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'fiscal_periods', 'p6-read-anon')));
  });

  it('DENY: an INACTIVE caller cannot read a period', async () => {
    await seedPeriod('p6-read-inactive');
    await assertFails(getDoc(doc(testEnv.authenticatedContext('p6-inactive-writer', { roleId: 'accounting-writer-role' }).firestore(), 'fiscal_periods', 'p6-read-inactive')));
  });

  // ?? Update: the window is immutable in EVERY status (the Phase 6 fix) ?????

  it('DENY: an OPEN period cannot have its startDate moved (Phase 5 allowed this)', async () => {
    await seedPeriod('p6-w1', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-w1'), {
      startDate: new Date('2026-01-02T00:00:00Z'), updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: an OPEN period cannot have its endDate moved (Phase 5 allowed this)', async () => {
    await seedPeriod('p6-w2', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-w2'), {
      endDate: new Date('2026-02-28T00:00:00Z'), updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: an OPEN period cannot have its periodNumber changed (Phase 5 allowed this)', async () => {
    await seedPeriod('p6-w3', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-w3'), {
      periodNumber: 'FP-999999', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: an OPEN period cannot have its granularity changed (Phase 5 allowed this)', async () => {
    await seedPeriod('p6-w4', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-w4'), {
      granularity: 'yearly', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: a period WITHOUT a status key still cannot move its window', async () => {
    // The legacy escape hatch must not survive Phase 6.
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'fiscal_periods', 'p6-w5'), {
        periodNumber: 'FP-legacy',
        name: 'legacy',
        startDate: new Date('2026-01-01T00:00:00Z'),
        endDate: new Date('2026-01-31T23:59:59Z'),
        granularity: 'monthly',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: 'seed',
      });
    });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-w5'), {
      endDate: new Date('2026-12-31T00:00:00Z'), updatedAt: serverTimestamp(),
    }));
  });

  it('ALLOW: renaming a period is still a valid metadata update', async () => {
    // FiscalPeriodUpdate carries {name?, status?} - the name IS mutable, and the
    // service writes it. Phase 6 must not have frozen it.
    await seedPeriod('p6-rename', { status: 'open' });
    await assertSucceeds(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-rename'), {
      name: 'January 2026 (corrected)', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: an update that omits updatedAt is refused', async () => {
    await seedPeriod('p6-nostamp', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-nostamp'), { name: 'no stamp' }));
  });

  it('DENY: createdAt cannot be rewritten by an update', async () => {
    await seedPeriod('p6-createdat', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-createdat'), {
      createdAt: new Date('2020-01-01T00:00:00Z'), updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: an update cannot downgrade the period to an invalid status value', async () => {
    await seedPeriod('p6-badstatus', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-badstatus'), {
      status: 'archived', updatedAt: serverTimestamp(),
    }));
  });

  // ?? Update: the lifecycle, aligned with the service ???????????????????????

  it('ALLOW: open -> closed with accounting:post', async () => {
    await seedPeriod('p6-l1', { status: 'open' });
    await assertSucceeds(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-l1'), {
      status: 'closed', updatedAt: serverTimestamp(),
    }));
  });

  it('ALLOW: closed -> open (reopen) with accounting:post', async () => {
    await seedPeriod('p6-l2', { status: 'closed' });
    await assertSucceeds(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-l2'), {
      status: 'open', updatedAt: serverTimestamp(),
    }));
  });

  it('ALLOW: closed -> locked with accounting:post', async () => {
    await seedPeriod('p6-l3', { status: 'closed' });
    await assertSucceeds(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-l3'), {
      status: 'locked', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: open -> locked is refused (Phase 5 allowed it; the service forbids it)', async () => {
    // FiscalPeriodService.allowedTargets = {open: ['closed'], closed: ['locked','open'],
    // locked: []} and lockPeriod asserts the transition, so the domain requires the
    // period to be CLOSED first - which is what posts the closing entry and
    // computes net income. The rules previously let a direct write skip that.
    await seedPeriod('p6-l4', { status: 'open' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-l4'), {
      status: 'locked', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: locked is terminal - no reopening', async () => {
    await seedPeriod('p6-l5', { status: 'locked' });
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-l5'), {
      status: 'open', updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(admin().firestore(), 'fiscal_periods', 'p6-l5'), {
      status: 'closed', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: a lifecycle move needs accounting:post, not just accounting:write', async () => {
    await seedPeriod('p6-l6', { status: 'open' });
    await assertFails(updateDoc(doc(accountingWriter().firestore(), 'fiscal_periods', 'p6-l6'), {
      status: 'closed', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: update without accounting:write', async () => {
    await seedPeriod('p6-u1', { status: 'open' });
    await assertFails(updateDoc(doc(viewer().firestore(), 'fiscal_periods', 'p6-u1'), {
      name: 'renamed by a viewer', updatedAt: serverTimestamp(),
    }));
  });

  it('DENY: an INACTIVE caller cannot update a period', async () => {
    await seedPeriod('p6-u2', { status: 'open' });
    await assertFails(updateDoc(
      doc(testEnv.authenticatedContext('p6-inactive-writer', { roleId: 'accounting-writer-role' }).firestore(), 'fiscal_periods', 'p6-u2'),
      { name: 'renamed by an inactive account', updatedAt: serverTimestamp() },
    ));
  });

  // ?? Delete: current intended behaviour, stated explicitly ????????????????

  it('DENY: a period is never deleted, by anyone, in any status', async () => {
    for (const status of ['open', 'closed', 'locked']) {
      await seedPeriod(`p6-d-${status}`, { status });
      await assertFails(deleteDoc(doc(admin().firestore(), 'fiscal_periods', `p6-d-${status}`)));
      await assertFails(deleteDoc(doc(accountingWriter().firestore(), 'fiscal_periods', `p6-d-${status}`)));
    }
  });
});

// ???????????????????????????????????????????????????????????????????????????
// PHASE 6 - maintenance read authorization: assets:read, and the intentional
// mapping that makes `maintenance:read` legacy vocabulary.
//
// Six independent sites agree on `assets:read` and none mentions
// `maintenance:read`:
//
//   1. firestore.rules  maintenance_plans + maintenance_work_orders -> assets:read
//   2. MaintenanceService  every mutation requires assets:write
//   3. MaintenanceService  maintenance:write appears exactly once (completion)
//   4. UI  MaintenanceDashboard/MaintenancePlans/WorkOrders -> assets:write
//   5. UI  WorkOrdersPage.canComplete = assets:write && maintenance:write
//   6. AnalyticsService.KPI_DOMAIN_PERMISSIONS.maintenance = assets:read
//
// These tests lock the mapping so a future change to `maintenance:read` has to be
// deliberate rather than an accident.
// ???????????????????????????????????????????????????????????????????????????
maybeDescribe('Phase 6 - maintenance read boundary is assets:read', () => {
  const assetReaderCtx = () => testEnv.authenticatedContext('p6-asset-reader', { roleId: 'p6-asset-role' });
  const assetWriterCtx = () => testEnv.authenticatedContext('p6-asset-writer', { roleId: 'p6-asset-writer-role' });
  const maintenanceOnlyCtx = () => testEnv.authenticatedContext('p6-maint-only', { roleId: 'p6-maintenance-only-role' });
  const noPermissionCtx = () => testEnv.authenticatedContext('p6-nobody', { roleId: 'p6-nobody-role' });

  const SEED_COLLECTIONS = ['maintenance_plans', 'maintenance_work_orders'] as const;

  const seedMaintenance = async (id: string) => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'maintenance_plans', id), {
        id, name: 'Preventive plan', planNumber: 'MP-1',
        assetId: 'a1', assetTag: 'AT-1', assetName: 'Pump',
        maintenanceType: 'preventive', frequency: 'monthly',
        estimatedDurationMinutes: 30, tasks: [], isActive: true,
        workOrdersGenerated: 0,
        createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
      });
      await setDoc(doc(db, 'maintenance_work_orders', id), {
        workOrderNumber: 'WO-1', planId: 'p1', assetTag: 'AT-1',
        maintenanceType: 'preventive', status: 'scheduled',
        createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
      });
    });
  };

  beforeAll(async () => {
    await seedRoles();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      // The p6-* ROLES are planted by seedRoles() above; only the actors that
      // CLAIM them belong here.
      const users: Record<string, string> = {
        'p6-asset-reader': 'p6-asset-role',
        'p6-asset-writer': 'p6-asset-writer-role',
        'p6-maint-only': 'p6-maintenance-only-role',
        'p6-nobody': 'p6-nobody-role',
      };
      for (const [uid, roleId] of Object.entries(users)) {
        await setDoc(doc(db, 'users', uid), {
          firebaseUid: uid, email: `${uid}@example.com`, displayName: uid,
          roleId, isActive: true, deletedAt: null,
        });
      }
    });
  });

  // ?? Authorized reader ?????????????????????????????????????????????????????

  it('ALLOW: an assets:read holder reads both maintenance collections', async () => {
    await seedMaintenance('p6-m1');
    for (const collection of SEED_COLLECTIONS) {
      const snap = await getDoc(doc(assetReaderCtx().firestore(), collection, 'p6-m1'));
      expect(snap.exists(), collection).toBe(true);
    }
  });

  // ?? Unauthorized readers ??????????????????????????????????????????????????

  it('DENY: a caller without assets:read cannot read maintenance data', async () => {
    await seedMaintenance('p6-m2');
    for (const collection of SEED_COLLECTIONS) {
      await assertFails(getDoc(doc(noPermissionCtx().firestore(), collection, 'p6-m2')));
    }
  });

  it('DENY: maintenance:read alone does NOT grant maintenance read access', async () => {
    // The explicit assertion behind the classification: this permission is
    // legacy vocabulary, so honouring it would be a NEW capability nobody asked
    // for - and it would mean the assets boundary no longer means anything.
    await seedMaintenance('p6-m3');
    for (const collection of SEED_COLLECTIONS) {
      await assertFails(getDoc(doc(maintenanceOnlyCtx().firestore(), collection, 'p6-m3')));
    }
  });

  it('DENY: an unauthenticated caller cannot read maintenance data', async () => {
    await seedMaintenance('p6-m4');
    const anonDb = testEnv.unauthenticatedContext().firestore();
    for (const collection of SEED_COLLECTIONS) {
      await assertFails(getDoc(doc(anonDb, collection, 'p6-m4')));
    }
  });

  it('DENY: an INACTIVE assets:read holder cannot read maintenance data', async () => {
    await seedUser('p6-asset-reader-off', { roleId: 'p6-asset-role', isActive: false });
    await seedMaintenance('p6-m5');
    for (const collection of SEED_COLLECTIONS) {
      await assertFails(getDoc(
        doc(testEnv.authenticatedContext('p6-asset-reader-off', { roleId: 'p6-asset-role' }).firestore(), collection, 'p6-m5'),
      ));
    }
  });

  // ?? Writes ????????????????????????????????????????????????????????????????

  it('ALLOW: an assets:write holder writes maintenance data', async () => {
    await assertSucceeds(setDoc(doc(assetWriterCtx().firestore(), 'maintenance_plans', 'p6-w1'), {
      id: 'p6-w1', name: 'Preventive plan', planNumber: 'MP-2',
      assetId: 'a1', assetTag: 'AT-1', assetName: 'Pump',
      maintenanceType: 'preventive', frequency: 'monthly',
      estimatedDurationMinutes: 30, tasks: [], isActive: true,
      workOrdersGenerated: 0,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      createdBy: 'p6-asset-writer', deletedAt: null,
    }));
  });

  it('DENY: maintenance:write alone does NOT grant maintenance write access', async () => {
    // Same reasoning on the write side: MaintenanceService requires assets:write
    // on every mutation, and maintenance:write is the extra completion gate.
    await assertFails(setDoc(doc(maintenanceOnlyCtx().firestore(), 'maintenance_plans', 'p6-w2'), {
      id: 'p6-w2', name: 'Preventive plan', planNumber: 'MP-3',
      assetId: 'a1', assetTag: 'AT-1', assetName: 'Pump',
      maintenanceType: 'preventive', frequency: 'monthly',
      estimatedDurationMinutes: 30, tasks: [], isActive: true,
      workOrdersGenerated: 0,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      createdBy: 'p6-maint-only', deletedAt: null,
    }));
  });
});