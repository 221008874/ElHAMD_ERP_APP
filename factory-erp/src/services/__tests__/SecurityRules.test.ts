import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import net from 'net';

let testEnv: RulesTestEnvironment | undefined;

const PROJECT_ID = 'demo-factory-erp';

const EMULATOR_HOST = '127.0.0.1';
const EMULATOR_PORT = 8081;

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
    socket.connect(EMULATOR_PORT, EMULATOR_HOST);
  });
}

const EMULATOR_UP = await probeEmulator();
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
    'reports:read', 'reports:export',
    'audit:read',
    'settings:read', 'settings:write',
    'documents:read', 'documents:write',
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

const assetManagerRole = {
  name: 'Asset Manager',
  permissions: ['assets:read', 'assets:write'],
  isSystem: true,
};

const settingsReaderRole = {
  name: 'Settings Reader',
  permissions: ['settings:read'],
  isSystem: true,
};

async function seedRoles() {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const seedDb = ctx.firestore();
    const roles: Record<string, { name: string; permissions: string[]; isSystem: boolean }> = {
      'admin-role': adminRole,
      'viewer-role': viewerRole,
      'inventory-clerk-role': inventoryClerkRole,
      'procurement-officer-role': procurementOfficerRole,
      'production-supervisor-role': productionSupervisorRole,
      'sales-rep-role': salesRepRole,
      'sales-writer-role': salesWriterRole,
      'asset-manager-role': assetManagerRole,
      'settings-reader-role': settingsReaderRole,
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
    await setDoc(
      doc(testEnv.authenticatedContext('admin', { roleId: 'admin-role' }).firestore(), 'roles', 'empty-role'),
      { name: 'Empty', permissions: [], isSystem: false },
    );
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
    await assertSucceeds(setDoc(doc(db(), 'products', 'prod-1'), { name: 'Widget', deletedAt: null }));
    const snap = await getDoc(doc(db(), 'products', 'prod-1'));
    expect(snap.data()?.name).toBe('Widget');
  });

  it('should read and write categories', async () => {
    await assertSucceeds(setDoc(doc(db(), 'categories', 'cat-1'), { name: 'Raw', deletedAt: null }));
  });

  it('should read and write suppliers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'suppliers', 'sup-1'), { name: 'Acme', deletedAt: null }));
    await assertSucceeds(deleteDoc(doc(db(), 'suppliers', 'sup-1')));
  });

  it('should read and write customers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'customers', 'cus-1'), { name: 'ClientCo', deletedAt: null }));
    await assertSucceeds(deleteDoc(doc(db(), 'customers', 'cus-1')));
  });

  it('should read and write warehouses', async () => {
    await assertSucceeds(setDoc(doc(db(), 'warehouses', 'wh-1'), { name: 'Main', deletedAt: null }));
  });

  it('should read and write locations', async () => {
    await assertSucceeds(setDoc(doc(db(), 'locations', 'loc-1'), { name: 'A1', warehouseId: 'wh-1', deletedAt: null }));
  });

  it('should read and write stock levels', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_levels', 'sl-1'), { productId: 'p1', warehouseId: 'wh-1', quantity: 10 }));
  });

  it('should read and create stock movements (append-only)', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_movements', 'sm-1'), { productId: 'p1', warehouseId: 'wh-1', quantity: 5, movementType: 'in' }));
    await assertFails(updateDoc(doc(db(), 'stock_movements', 'sm-1'), { quantity: 10 }));
    await assertFails(deleteDoc(doc(db(), 'stock_movements', 'sm-1')));
  });

  it('should read and write stock transfers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_transfers', 'st-1'), { status: 'draft', createdBy: 'user-1' }));
  });

  it('should read and write procurement docs', async () => {
    await assertSucceeds(setDoc(doc(db(), 'purchase_requisitions', 'pr-1'), { status: 'draft', requestedBy: 'user-2' }));
    await assertSucceeds(setDoc(doc(db(), 'purchase_orders', 'po-1'), { status: 'draft', orderedBy: 'user-2' }));
    await assertSucceeds(setDoc(doc(db(), 'goods_receipts', 'gr-1'), { status: 'draft' }));
  });

  it('should read and write production docs', async () => {
    await assertSucceeds(setDoc(doc(db(), 'boms', 'bom-1'), { status: 'draft' }));
    await assertSucceeds(setDoc(doc(db(), 'production_orders', 'po-1'), { status: 'pending', createdBy: 'user-2' }));
    await assertSucceeds(deleteDoc(doc(db(), 'boms', 'bom-1')));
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
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'log-1'), { action: 'test', resource: 'test', resourceId: '1', userId: 'admin-user', timestamp: new Date() }));
    await assertSucceeds(getDoc(doc(db(), 'audit_logs', 'log-1')));
    await assertFails(updateDoc(doc(db(), 'audit_logs', 'log-1'), { action: 'changed' }));
    await assertFails(deleteDoc(doc(db(), 'audit_logs', 'log-1')));
  });

  it('should read and write documents', async () => {
    await assertSucceeds(setDoc(doc(db(), 'documents', 'doc-1'), { name: 'doc.pdf', referenceType: 'product', referenceId: 'p1', deletedAt: null }));
    await assertSucceeds(deleteDoc(doc(db(), 'documents', 'doc-1')));
  });

  it('should read and write notifications', async () => {
    await assertSucceeds(setDoc(doc(db(), 'notifications', 'notif-1'), { userId: 'admin-user', message: 'Test', isRead: false }));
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
    await setDoc(doc(adminDb, 'products', 'read-test'), { name: 'Visible', deletedAt: null });
    await setDoc(doc(adminDb, 'audit_logs', 'read-log'), { action: 'test', resource: 'test', resourceId: '1', userId: 'admin', timestamp: new Date() });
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
    await assertSucceeds(setDoc(doc(db(), 'stock_levels', 'sl-clerk'), { productId: 'p1', warehouseId: 'wh-1', quantity: 50 }));
  });

  it('should read and create stock movements', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_movements', 'sm-clerk'), { productId: 'p1', warehouseId: 'wh-1', quantity: 10, movementType: 'in' }));
  });

  it('should read and create stock transfers', async () => {
    await assertSucceeds(setDoc(doc(db(), 'stock_transfers', 'st-clerk'), { status: 'draft', createdBy: 'user-2' }));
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
      await setDoc(doc(adminDb(), 'purchase_requisitions', 'req-other'), { status: 'submitted', requestedBy: 'other-user' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'purchase_requisitions', 'req-other'), { status: 'approved' }));
    });

    it('should deny self-approval of own requisition', async () => {
      const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'admin-role' });
      const selfDb = selfCtx.firestore();
      await setDoc(doc(selfDb, 'purchase_requisitions', 'req-self'), { status: 'submitted', requestedBy: 'self-user' });
      await assertFails(updateDoc(doc(selfDb, 'purchase_requisitions', 'req-self'), { status: 'approved' }));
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

    it('should allow draft → converted for the existing conversion API', async () => {
      await setDoc(doc(adminDb(), 'quotations', 'qte-direct-converted'), { status: 'draft' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'quotations', 'qte-direct-converted'), { status: 'converted' }));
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
      await setDoc(doc(adminDb(), 'sales_orders', 'so-v2'), { status: 'approved' });
      await assertSucceeds(updateDoc(doc(adminDb(), 'sales_orders', 'so-v2'), { status: 'completed' }));
    });

    it('should allow approved → cancelled (cancel releases reserved stock)', async () => {
      await setDoc(doc(adminDb(), 'sales_orders', 'so-v3'), { status: 'approved' });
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

  it('should allow same-status pending edit without sales:approve', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w3'), { status: 'pending' });
    await assertSucceeds(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w3'), { notes: 'edited before approval' }));
  });

  it('should allow approved → cancelled with sales:write (releases stock)', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w4'), { status: 'approved' });
    await assertSucceeds(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w4'), { status: 'cancelled' }));
  });

  it('should allow approved → completed with sales:write (delivery completion)', async () => {
    await setDoc(doc(adminDb(), 'sales_orders', 'so-w6'), { status: 'approved' });
    await assertSucceeds(updateDoc(doc(clerkDb(), 'sales_orders', 'so-w6'), { status: 'completed' }));
  });
});

// ── Ownership-Based Access ────────────────────────────────────────────────────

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
    await setDoc(doc(adminDb(), 'audit_logs', 'audit-test'), { action: 'test', resource: 'test', resourceId: '1', userId: 'admin-user', timestamp: new Date() }, { merge: true });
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

  maybeDescribe('User role escalation guards', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
    // role with users:write but NOT roles:write (cannot mint admins)
    await setDoc(doc(adminDb(), 'roles', 'hr-role'), {
      name: 'HR',
      permissions: ['users:read', 'users:write', 'users:delete'],
      isSystem: false,
    });
  });

  it('should allow admin to create a user with a normal role', async () => {
    await assertSucceeds(setDoc(doc(adminDb(), 'users', 'u-normal'), { email: 'u@x.com', displayName: 'U', roleId: 'manager', firebaseUid: 'u-normal', isActive: true }));
  });

  it('should deny creating a user with roleId owner', async () => {
    await assertFails(setDoc(doc(adminDb(), 'users', 'u-owner'), { email: 'o@x.com', displayName: 'O', roleId: 'owner', firebaseUid: 'u-owner', isActive: true }));
  });

  it('should deny creating a user with roleId admin without roles:write', async () => {
    const hrCtx = testEnv.authenticatedContext('hr-user', { roleId: 'hr-role' });
    const hrDb = hrCtx.firestore();
    await assertFails(setDoc(doc(hrDb, 'users', 'u-admin'), { email: 'a@x.com', displayName: 'A', roleId: 'admin', firebaseUid: 'u-admin', isActive: true }));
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

  it('should allow a user to edit their own profile fields', async () => {
    await setDoc(doc(adminDb(), 'users', 'self-user'), { email: 's@x.com', displayName: 'Self', roleId: 'viewer-role', firebaseUid: 'self-user', isActive: true });
    const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'viewer-role' });
    const selfDb = selfCtx.firestore();
    await assertSucceeds(updateDoc(doc(selfDb, 'users', 'self-user'), { displayName: 'Renamed', phone: '555' }));
  });

  it('should deny a user from changing their own roleId', async () => {
    const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'viewer-role' });
    const selfDb = selfCtx.firestore();
    await assertFails(updateDoc(doc(selfDb, 'users', 'self-user'), { roleId: 'admin' }));
  });
});

// ── Role Self-Escalation Guards ───────────────────────────────────────────────

  maybeDescribe('Role self-escalation guards', () => {
  const adminCtx = () => testEnv.authenticatedContext('admin-user', { roleId: 'admin-role' });
  const adminDb = () => adminCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should deny admin from modifying their own role document', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'admin-role'), { name: 'Super Admin' }));
    await assertFails(deleteDoc(doc(adminDb(), 'roles', 'admin-role')));
  });

  it('should allow admin to modify another role document', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'viewer-role'), { name: 'Read Only' }));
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
    await assertSucceeds(setDoc(doc(adminDb(), 'audit_logs', 'own-log'), { action: 'x', resource: 'x', resourceId: '1', userId: 'admin-user', timestamp: new Date() }));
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
});

// ── Spare Part Usage ──────────────────────────────────────────────────────────

  maybeDescribe('Spare part usage rules', () => {
  const assetCtx = () => testEnv.authenticatedContext('asset-manager', { roleId: 'asset-manager-role' });
  const assetDb = () => assetCtx().firestore();

  beforeAll(async () => {
    await seedRoles();
  });

  it('should allow asset:write role to create spare_part_usage', async () => {
    await assertSucceeds(setDoc(doc(assetDb(), 'spare_part_usage', 'usage-1'), { workOrderId: 'wo-1', sparePartId: 'sp-1', quantity: 2 }));
  });

  it('should allow asset:read role to read spare_part_usage', async () => {
    const snap = await getDoc(doc(assetDb(), 'spare_part_usage', 'usage-1'));
    expect(snap.data()?.quantity).toBe(2);
  });

  it('should deny update of spare_part_usage (append-only)', async () => {
    await assertFails(updateDoc(doc(assetDb(), 'spare_part_usage', 'usage-1'), { quantity: 5 }));
  });

  it('should deny delete of spare_part_usage', async () => {
    await assertFails(deleteDoc(doc(assetDb(), 'spare_part_usage', 'usage-1')));
  });

  it('should deny creation without assets:write', async () => {
    const viewerDb = testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();
    await assertFails(setDoc(doc(viewerDb, 'spare_part_usage', 'usage-2'), { workOrderId: 'wo-1', sparePartId: 'sp-1', quantity: 1 }));
  });

  it('should deny reading spare_part_usage without assets:read', async () => {
    const viewerDb = testEnv.authenticatedContext('viewer-user', { roleId: 'viewer-role' }).firestore();
    await assertFails(getDoc(doc(viewerDb, 'spare_part_usage', 'usage-1')));
  });
});
