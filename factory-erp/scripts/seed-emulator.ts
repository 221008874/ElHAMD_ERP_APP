import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

/** The live production project. This script must NEVER be able to target it. */
export const PRODUCTION_PROJECT_ID = 'elhamd-erp-b755a';

export class SeedTargetError extends Error {}

/**
 * Fail-closed target resolution for the emulator seeder.
 *
 * WHY THIS EXISTS
 * ---------------
 * This script previously called `initializeApp({ projectId: 'elhamd-erp-b755a' })`
 * with NO credential, so it silently picked up the ambient application-default
 * credentials on the machine. Because the Admin SDK bypasses security rules, running
 * it without an emulator would have written roles, users, products, suppliers,
 * customers, warehouses, locations and stock levels straight into PRODUCTION — the
 * file name notwithstanding.
 *
 * It now refuses to run unless every one of these holds:
 *   1. `ERP_SEED_ALLOW=1` — explicit, so it can never run by accident or from a
 *      stray npm/cron invocation.
 *   2. `ERP_SEED_PROJECT_ID` is set and is NOT the production project (and does not
 *      merely contain it).
 *   3. `FIRESTORE_EMULATOR_HOST` is set — the Admin SDK then targets the local
 *      emulator, so even a production-shaped project id cannot be reached.
 *   4. If `GOOGLE_APPLICATION_CREDENTIALS` points at a service-account JSON, that
 *      file's `project_id` must not be the production project.
 *
 * Pure and side-effect free, so it is unit-testable; see
 * `scripts/__tests__/seed-emulator.target.test.ts`.
 */
export function resolveSeedTarget(env: NodeJS.ProcessEnv = process.env): {
  projectId: string;
  emulatorHost: string;
} {
  const die = (m: string): never => { throw new SeedTargetError(m); };

  if (env.ERP_SEED_ALLOW !== '1') {
    die('ERP_SEED_ALLOW=1 is not set. The emulator seeder refuses to run implicitly.');
  }
  const projectId = (env.ERP_SEED_PROJECT_ID || '').trim();
  if (!projectId) {
    die('ERP_SEED_PROJECT_ID is not set. Name the DISPOSABLE emulator project explicitly.');
  }
  if (projectId === PRODUCTION_PROJECT_ID || projectId.includes(PRODUCTION_PROJECT_ID)) {
    die(`refusing to seed: ERP_SEED_PROJECT_ID ("${projectId}") is the PRODUCTION project.`);
  }
  const emulatorHost = (env.FIRESTORE_EMULATOR_HOST || '').trim();
  if (!emulatorHost) {
    die('FIRESTORE_EMULATOR_HOST is not set. The Admin SDK bypasses security rules, so this script must only ever target the local emulator.');
  }
  const creds = (env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (creds) {
    const p = resolve(creds);
    if (!existsSync(p)) die(`GOOGLE_APPLICATION_CREDENTIALS not found: ${p}`);
    let parsed: { project_id?: string };
    try { parsed = JSON.parse(readFileSync(p, 'utf8')); }
    catch { die(`credentials file is not readable JSON: ${p}`); }
    if (parsed.project_id === PRODUCTION_PROJECT_ID || String(parsed.project_id ?? '').includes(PRODUCTION_PROJECT_ID)) {
      die(`refusing to seed: credentials ${p} belong to the PRODUCTION project (${parsed.project_id}).`);
    }
  }
  return { projectId, emulatorHost };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

let app: ReturnType<typeof initializeApp> | undefined;
if (isMain) {
  const { projectId } = resolveSeedTarget();
  app = initializeApp({ projectId });
}


const ROLES = [
  { id: 'owner', data: { name: 'Owner', description: 'Full system access', permissions: [], isSystem: true, isActive: true } },
  { id: 'admin', data: { name: 'Admin', description: 'Full access', permissions: [
    'users:read','users:write','users:delete','roles:read','roles:write',
    'products:read','products:write','products:delete',
    'categories:read','categories:write',
    'suppliers:read','suppliers:write','suppliers:delete',
    'customers:read','customers:write','customers:delete',
    'warehouses:read','warehouses:write',
    'locations:read','locations:write',
    'inventory:read','inventory:write','inventory:transfer',
    'procurement:read','procurement:write','procurement:approve',
    'production:read','production:write','production:approve',
    'quality:read','quality:write',
    'assets:read','assets:write',
    'maintenance:read','maintenance:write',
    'sales:read','sales:write','sales:approve',
    'accounting:read','accounting:write','accounting:post',
    'reports:read','reports:export',
    'audit:read','settings:read','settings:write',
    'documents:read','documents:write',
  ], isSystem: true, isActive: true } },
  { id: 'inventory-clerk', data: { name: 'Inventory Clerk', permissions: [
    'inventory:read','inventory:write','inventory:transfer','products:read','warehouses:read','locations:read',
  ], isSystem: true, isActive: true } },
  { id: 'procurement-officer', data: { name: 'Procurement Officer', permissions: [
    'procurement:read','procurement:write','products:read','suppliers:read',
  ], isSystem: true, isActive: true } },
];

const USERS = [
  { email: 'owner@factory.local', password: 'owner123!', displayName: 'Factory Owner', roleId: 'owner' },
  { email: 'admin@factory.local', password: 'admin123!', displayName: 'Admin User', roleId: 'admin' },
  { email: 'inventory@factory.local', password: 'inv123!', displayName: 'Inventory Clerk', roleId: 'inventory-clerk' },
  { email: 'procurement@factory.local', password: 'proc123!', displayName: 'Procurement Officer', roleId: 'procurement-officer' },
];

const CATEGORIES = [
  { name: 'Raw Materials', code: 'RAW', description: 'Base materials', isActive: true, deletedAt: null },
  { name: 'Finished Goods', code: 'FG', description: 'Ready-to-sell', isActive: true, deletedAt: null },
  { name: 'Packaging', code: 'PKG', description: 'Packaging materials', isActive: true, deletedAt: null },
];

const PRODUCTS = [
  { name: 'Steel Sheet A', code: 'SS-001', categoryId: 'RAW', unit: 'kg', price: 12.50, cost: 8.00, isActive: true, deletedAt: null },
  { name: 'Aluminum Rod B', code: 'AL-002', categoryId: 'RAW', unit: 'kg', price: 18.00, cost: 11.00, isActive: true, deletedAt: null },
  { name: 'Widget X100', code: 'WG-100', categoryId: 'FG', unit: 'pcs', price: 45.00, cost: 22.00, isActive: true, deletedAt: null },
  { name: 'Cardboard Box L', code: 'PKG-001', categoryId: 'PKG', unit: 'pcs', price: 2.50, cost: 1.20, isActive: true, deletedAt: null },
  { name: 'Widget X200', code: 'WG-200', categoryId: 'FG', unit: 'pcs', price: 75.00, cost: 35.00, isActive: true, deletedAt: null },
];

const SUPPLIERS = [
  { name: 'SteelCorp Ltd', code: 'SUP-001', email: 'orders@steelcorp.com', phone: '+9876543210', address: '123 Steel St', isActive: true, deletedAt: null },
  { name: 'AlumInc', code: 'SUP-002', email: 'sales@aluminc.com', phone: '+9876543211', address: '456 Aluminum Ave', isActive: true, deletedAt: null },
];

const CUSTOMERS = [
  { name: 'BuildIt Construction', code: 'CUS-001', email: 'orders@buildit.com', phone: '+1111111111', address: '100 Build Ave', isActive: true, deletedAt: null },
  { name: 'FixIt Repairs', code: 'CUS-002', email: 'parts@fixit.com', phone: '+1111111112', address: '200 Fix St', isActive: true, deletedAt: null },
];

const WAREHOUSES = [
  { name: 'Main Warehouse', code: 'WH-001', address: '1 Factory Road', isActive: true, deletedAt: null },
  { name: 'Secondary Storage', code: 'WH-002', address: '2 Storage Lane', isActive: true, deletedAt: null },
];

const LOCATIONS = [
  { name: 'Aisle A - Rack 1', warehouseId: 'WH-001', code: 'LOC-001', isActive: true, deletedAt: null },
  { name: 'Aisle A - Rack 2', warehouseId: 'WH-001', code: 'LOC-002', isActive: true, deletedAt: null },
];

const STOCK = [
  { productId: 'SS-001', productName: 'Steel Sheet A', warehouseId: 'WH-001', quantity: 500, minimumStockLevel: 100, reservedQuantity: 0, availableQuantity: 500 },
  { productId: 'AL-002', productName: 'Aluminum Rod B', warehouseId: 'WH-001', quantity: 300, minimumStockLevel: 50, reservedQuantity: 0, availableQuantity: 300 },
  { productId: 'WG-100', productName: 'Widget X100', warehouseId: 'WH-001', quantity: 150, minimumStockLevel: 20, reservedQuantity: 0, availableQuantity: 150 },
  { productId: 'PKG-001', productName: 'Cardboard Box L', warehouseId: 'WH-001', quantity: 1000, minimumStockLevel: 200, reservedQuantity: 0, availableQuantity: 1000 },
  { productId: 'WG-200', productName: 'Widget X200', warehouseId: 'WH-002', quantity: 75, minimumStockLevel: 10, reservedQuantity: 0, availableQuantity: 75 },
];

async function seed() {
  if (!app) throw new SeedTargetError('seeder was imported without being run directly; refusing to seed.');
  const auth = getAuth(app);
  const db = getFirestore(app);
  console.log('--- Seeding emulator with Admin SDK ---\n');

  for (const r of ROLES) {
    await db.collection('roles').doc(r.id).set({
      ...r.data, createdAt: new Date(), updatedAt: new Date(),
    });
    await db.collection('role_permission_index').doc(r.id).set({
      roleId: r.id, permissions: r.data.permissions,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
    console.log(`  Role: ${r.id}`);
  }

  for (const u of USERS) {
    try {
      await auth.getUserByEmail(u.email);
      console.log(`  ~ ${u.email} already exists, skipping`);
    } catch {
      const user = await auth.createUser({
        email: u.email, password: u.password, displayName: u.displayName,
      });
      await auth.setCustomUserClaims(user.uid, { roleId: u.roleId });
      await db.collection('users').doc(user.uid).set({
        firebaseUid: user.uid, email: u.email, displayName: u.displayName,
        roleId: u.roleId, phone: '', isActive: true,
        createdAt: new Date(), updatedAt: new Date(),
      });
      console.log(`  User: ${u.email} (${u.roleId})`);
    }
  }

  for (const cat of CATEGORIES) {
    await db.collection('categories').doc(cat.code).set({ ...cat, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${CATEGORIES.length} categories`);

  for (const p of PRODUCTS) {
    await db.collection('products').doc(p.code).set({ ...p, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${PRODUCTS.length} products`);

  for (const s of SUPPLIERS) {
    await db.collection('suppliers').doc(s.code).set({ ...s, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${SUPPLIERS.length} suppliers`);

  for (const c of CUSTOMERS) {
    await db.collection('customers').doc(c.code).set({ ...c, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${CUSTOMERS.length} customers`);

  for (const w of WAREHOUSES) {
    await db.collection('warehouses').doc(w.code).set({ ...w, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${WAREHOUSES.length} warehouses`);

  for (const l of LOCATIONS) {
    await db.collection('locations').doc(l.code).set({ ...l, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${LOCATIONS.length} locations`);

  for (const s of STOCK) {
    await db.collection('stock_levels').add({ ...s, createdAt: new Date(), updatedAt: new Date() });
  }
  console.log(`  ${STOCK.length} stock levels`);

  console.log('\n=== Seed complete! ===\n');
  USERS.forEach(u => console.log(`  ${u.email} / ${u.password}  (${u.roleId})`));
}

if (isMain) {
  seed().catch((err) => { console.error(err); process.exit(1); });
}
