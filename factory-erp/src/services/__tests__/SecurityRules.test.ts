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
import net from 'net';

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

const validAddress = {
  line1: '1 Factory Road',
  city: 'Cairo',
  country: 'Egypt',
};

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
    await assertSucceeds(setDoc(doc(db(), 'audit_logs', 'log-1'), { action: 'test', resource: 'test', resourceId: '1', userId: 'admin-user', timestamp: new Date() }));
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

  it('should deny backdating updatedAt on a profile edit', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'users', 'u-normal'), { displayName: 'Backdated', updatedAt: new Date('2020-01-01') }));
  });

  it('should deny rewriting createdAt', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'users', 'u-normal'), { displayName: 'X', createdAt: new Date() }));
  });

  it('should allow a user to edit their own profile fields', async () => {
    await setDoc(
      doc(adminDb(), 'users', 'self-user'),
      userCreateData('self-user', { email: 's@x.com', displayName: 'Self', roleId: 'viewer-role', firebaseUid: 'self-user', isActive: true }),
    );
    const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'viewer-role' });
    const selfDb = selfCtx.firestore();
    await assertSucceeds(updateDoc(doc(selfDb, 'users', 'self-user'), { displayName: 'Renamed', phone: '555' }));
  });

  it('should deny a user from changing their own roleId', async () => {
    const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'viewer-role' });
    const selfDb = selfCtx.firestore();
    await assertFails(updateDoc(doc(selfDb, 'users', 'self-user'), { roleId: 'admin' }));
  });

  it('should deny a user from changing their own account status', async () => {
    const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'viewer-role' });
    const selfDb = selfCtx.firestore();
    await assertFails(updateDoc(doc(selfDb, 'users', 'self-user'), { isActive: false }));
  });

  it('should deny a deactivated user reactivating themselves', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', 'self-user'), { isActive: false, updatedAt: serverTimestamp(), updatedBy: 'admin-user' }));
    const selfCtx = testEnv.authenticatedContext('self-user', { roleId: 'viewer-role' });
    const selfDb = selfCtx.firestore();
    await assertFails(updateDoc(doc(selfDb, 'users', 'self-user'), { isActive: true }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'users', 'self-user'), { isActive: true, updatedAt: serverTimestamp(), updatedBy: 'admin-user' }));
  });
});

// ── Role Self-Escalation Guards ───────────────────────────────────────────────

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

  it('should allow admin to modify another role document', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'viewer-role'), { name: 'Read Only' }));
  });

  it('should allow a roles:write holder to add permissions to a role', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), {
      permissions: ['products:read', 'products:write', 'accounting:post'],
    }));
  });

  it('should deny adding permissions to a role without roles:write', async () => {
    await assertFails(updateDoc(doc(hrDb(), 'roles', 'custom-role'), {
      permissions: ['products:read', 'roles:write', 'users:delete'],
    }));
  });

  it('should deny a roles:write holder flipping isSystem', async () => {
    await assertFails(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { isSystem: true }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { name: 'Custom Renamed' }));
  });

  it('should deny hard-deleting a role even for a roles:write holder', async () => {
    await assertFails(deleteDoc(doc(adminDb(), 'roles', 'custom-role')));
  });

  it('should deny deactivating a role without roles:write', async () => {
    await assertFails(updateDoc(doc(hrDb(), 'roles', 'custom-role'), { isActive: false }));
  });

  it('should allow deactivating a role with roles:write (deactivation replaces deletion)', async () => {
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { isActive: false }));
    await assertSucceeds(updateDoc(doc(adminDb(), 'roles', 'custom-role'), { isActive: true }));
  });

  it('should deny creating a role without roles:write', async () => {
    await assertFails(setDoc(doc(hrDb(), 'roles', 'sneaky-role'), {
      name: 'Sneaky', permissions: ['roles:write'], isSystem: false,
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
      }));
    });

    it('DENIES a grant containing a permission the caller does not hold', async () => {
      // restrictedDb holds roles:write/roles:read/products:read only.
      await assertFails(setDoc(doc(restrictedDb(), 'roles', 'subset-escalation'), {
        roleId: 'subset-escalation',
        name: 'Escalation',
        permissions: [...restrictedPermissions, 'users:delete'],
        isSystem: false,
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
      }));
    });

    it('DENIES malformed permissions that are not a list', async () => {
      await assertFails(setDoc(doc(adminDb(), 'roles', 'malformed-perms'), {
        roleId: 'malformed-perms',
        name: 'Malformed',
        permissions: 'products:read',
        isSystem: false,
      }));

      await assertFails(setDoc(doc(adminDb(), 'roles', 'malformed-perms-object'), {
        roleId: 'malformed-perms-object',
        name: 'Malformed',
        permissions: { read: 'products:read' },
        isSystem: false,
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
  describe('bare create rules, financial tranche (SA-03)', () => {
    const adminCtx = () => testEnv.authenticatedContext('sa03-admin', { roleId: 'admin-role' }).firestore();
    // Holds inventory:read + sales:read but no accounting or settings permission.
    const outsiderCtx = () => testEnv.authenticatedContext('sa03-outsider', { roleId: 'viewer-role' }).firestore();

    beforeAll(async () => {
      await seedRoles();
    });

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
        // ALLOW: the caller holds the permission the rule names.
        await assertSucceeds(setDoc(doc(adminCtx(), collection, `sa03-ok-${collection}`), {
          name: `SA03 ${collection}`,
          code: `SA03-${collection}`,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }));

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

    it('lets a caller without roles:read resolve a roleId to its permission set', async () => {
      const snap = await getDoc(doc(clerkDb(), PROJECTION, 'inventory-clerk-role'));
      expect(snap.data()?.permissions).toEqual(inventoryClerkRole.permissions);
    });

    it('leaves the role catalogue closed to the very same caller', async () => {
      const own = await getDoc(doc(clerkDb(), 'roles', 'inventory-clerk-role'));
      expect(own.data()?.name).toBe('Inventory Clerk');
      await assertFails(getDoc(doc(clerkDb(), 'roles', 'admin-role')));
      await assertFails(getDoc(doc(clerkDb(), 'roles', 'viewer-role')));
    });

    it('publishes roleId and permissions only, never the catalogue fields', async () => {
      const snap = await getDoc(doc(clerkDb(), PROJECTION, 'admin-role'));
      const data = snap.data() ?? {};
      expect(data.roleId).toBe('admin-role');
      expect(data.name).toBeUndefined();
      expect(data.description).toBeUndefined();
      expect(data.isSystem).toBeUndefined();
      expect(data.isActive).toBeUndefined();
    });

    it('serves the whole projection to a caller that can only read its own role', async () => {
      const snapshot = await getDocs(collection(viewerDb(), PROJECTION));
      expect(snapshot.docs.map((d) => d.id).sort()).toEqual(['admin-role', 'inventory-clerk-role']);
    });

    it('denies the projection to an unauthenticated caller', async () => {
      const anonDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(anonDb, PROJECTION, 'inventory-clerk-role')));
      await assertFails(getDocs(collection(anonDb, PROJECTION)));
    });

    it('serves a caller with no role claim, which still cannot read any role document', async () => {
      const noRoleDb = testEnv.authenticatedContext('boundary-no-role', {}).firestore();
      const snap = await getDoc(doc(noRoleDb, PROJECTION, 'inventory-clerk-role'));
      expect(snap.data()?.permissions).toEqual(inventoryClerkRole.permissions);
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
      const snap = await getDoc(doc(clerkDb(), PROJECTION, 'custom-role'));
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
      const snap = await getDoc(doc(clerkDb(), PROJECTION, 'custom-role'));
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
      await updateDoc(doc(adminDb(), 'roles', 'deactivated-role'), { isActive: true });
      const snap = await getDoc(doc(deactivatedDb(), 'products', 'deactivated-prod'));
      expect(snap.data()?.name).toBe('Widget');
      await updateDoc(doc(adminDb(), 'roles', 'deactivated-role'), { isActive: false });
      await assertFails(getDoc(doc(deactivatedDb(), 'products', 'deactivated-prod')));
    });
  });
});
