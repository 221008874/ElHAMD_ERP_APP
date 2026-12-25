import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { ALL_PERMISSIONS } from '../src/constants/permissions';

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
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST?.trim()) {
    throw new SeedTargetError('FIREBASE_AUTH_EMULATOR_HOST is not set; refusing to create users outside the Auth emulator.');
  }
  app = initializeApp({ projectId });
}


const ROLES = [
  { id: 'owner', data: { name: 'Owner', description: 'Full system access', permissions: [], isSystem: true, isActive: true } },
  // `permissions: ALL_PERMISSIONS`, not a restated list. This seeder previously
  // carried a hand-copied array that silently fell behind the catalog: when the
  // HR tranche landed it was missing hr:read / hr:write / hr:approve, so an
  // emulator `admin` could not open the HR screens at all while the same account
  // in production could. Deriving it means the next permission added to the
  // catalog is granted here automatically - the same fix bootstrap-admin.ts
  // already uses for the production admin role.
  { id: 'admin', data: { name: 'Admin', description: 'Full access', permissions: [...ALL_PERMISSIONS], isSystem: true, isActive: true } },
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
  { name: 'Steel Sheet A', code: 'SS-001', categoryId: 'RAW', unit: 'كجم', itemType: 'raw_material', unitPrice: 12.50, costPrice: 8.00, isActive: true, deletedAt: null },
  { name: 'Aluminum Rod B', code: 'AL-002', categoryId: 'RAW', unit: 'كجم', itemType: 'raw_material', unitPrice: 18.00, costPrice: 11.00, isActive: true, deletedAt: null },
  { name: 'Widget X100', code: 'WG-100', categoryId: 'FG', unit: 'قطعة', itemType: 'finished_product', unitPrice: 45.00, costPrice: 22.00, isActive: true, deletedAt: null },
  { name: 'Cardboard Box L', code: 'PKG-001', categoryId: 'PKG', unit: 'قطعة', itemType: 'raw_material', unitPrice: 2.50, costPrice: 1.20, isActive: true, deletedAt: null },
  { name: 'Widget X200', code: 'WG-200', categoryId: 'FG', unit: 'قطعة', itemType: 'finished_product', unitPrice: 75.00, costPrice: 35.00, isActive: true, deletedAt: null },
];

const SUPPLIERS = [
  { name: 'SteelCorp Ltd', code: 'SUP-001', email: 'orders@steelcorp.com', phone: '+9876543210', address: { line1: '123 Steel St', city: 'Cairo', country: 'Egypt' }, isActive: true, deletedAt: null },
  { name: 'AlumInc', code: 'SUP-002', email: 'sales@aluminc.com', phone: '+9876543211', address: { line1: '456 Aluminum Ave', city: 'Cairo', country: 'Egypt' }, isActive: true, deletedAt: null },
];

const CUSTOMERS = [
  { name: 'BuildIt Construction', code: 'CUS-001', email: 'orders@buildit.com', phone: '+1111111111', address: { line1: '100 Build Ave', city: 'Cairo', country: 'Egypt' }, isActive: true, deletedAt: null },
  { name: 'FixIt Repairs', code: 'CUS-002', email: 'parts@fixit.com', phone: '+1111111112', address: { line1: '200 Fix St', city: 'Cairo', country: 'Egypt' }, isActive: true, deletedAt: null },
];

const WAREHOUSES = [
  { name: 'Main Warehouse', code: 'WH-001', address: { line1: '1 Factory Road', city: 'Cairo', country: 'Egypt' }, isActive: true, deletedAt: null },
  { name: 'Secondary Storage', code: 'WH-002', address: { line1: '2 Storage Lane', city: 'Cairo', country: 'Egypt' }, isActive: true, deletedAt: null },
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

/**
 * Minimal chart of accounts for the transactional flows.
 *
 * Without it no business transaction can be exercised end to end: posting a
 * goods receipt, a delivery or an invoice writes a journal entry, and the
 * posting handler refuses when the accounts it needs are not configured. The
 * codes follow the hierarchy documented on `Account`, and only the accounts a
 * flow actually resolves are seeded -- a fuller chart belongs in the app's own
 * Chart of Accounts screen, not in a test seeder.
 */
const ACCOUNTS = [
  { code: '1000', name: 'الأصول', accountType: 'asset', isGroup: true },
  { code: '1100', name: 'الأصول المتداولة', accountType: 'asset', isGroup: true, parentId: '1000' },
  { code: '1110', name: 'النقدية', accountType: 'asset', parentId: '1100', category: 'current_asset', cashFlowCategory: 'operating' },
  { code: '1120', name: 'البنك', accountType: 'asset', parentId: '1100', category: 'current_asset', cashFlowCategory: 'operating' },
  { code: '1130', name: 'العملاء (مدينة)', accountType: 'asset', parentId: '1100', category: 'current_asset', cashFlowCategory: 'operating' },
  { code: '1141', name: 'المخزون', accountType: 'asset', parentId: '1100', category: 'current_asset', isInventory: true, cashFlowCategory: 'operating' },
  { code: '2000', name: 'الالتزامات', accountType: 'liability', isGroup: true },
  { code: '2110', name: 'الموردون (دائنة)', accountType: 'liability', parentId: '2000', category: 'current_liability', cashFlowCategory: 'operating' },
  { code: '2130', name: 'ضريبة القيمة المضافة المستحقة', accountType: 'liability', parentId: '2000', category: 'current_liability', cashFlowCategory: 'operating' },
  { code: '3000', name: 'حقوق الملكية', accountType: 'equity', isGroup: true },
  { code: '3200', name: 'الأرباح المحتجزة', accountType: 'equity', parentId: '3000', category: 'equity' },
  { code: '4000', name: 'الإيرادات', accountType: 'revenue', isGroup: true },
  { code: '4100', name: 'إيرادات المبيعات', accountType: 'revenue', parentId: '4000', category: 'revenue', cashFlowCategory: 'operating' },
  { code: '5000', name: 'المصروفات', accountType: 'expense', isGroup: true },
  { code: '5100', name: 'تكلفة المبيعات', accountType: 'expense', parentId: '5000', category: 'cogs', cashFlowCategory: 'operating' },
  { code: '5200', name: 'مصروفات تشغيلية', accountType: 'expense', parentId: '5000', category: 'operating_expense', cashFlowCategory: 'operating' },
];

/** Account mappings every posting flow resolves. */
const ACCOUNTING_SETTINGS = {
  currency: 'EGP',
  fiscalYearStartMonth: 1,
  autoPostEnabled: true,
  defaultCashAccountId: '1110',
  defaultBankAccountId: '1120',
  defaultReceivablesAccountId: '1130',
  defaultPayablesAccountId: '2110',
  defaultInventoryAccountId: '1141',
  defaultRetainedEarningsAccountId: '3200',
  defaultRevenueAccountId: '4100',
  defaultCostOfGoodsSoldAccountId: '5100',
  defaultVatReceivableAccountId: '2130',
  defaultVatPayableAccountId: '2130',
  defaultExchangeGainLossAccountId: '5200',
};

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
    let user;
    try {
      user = await auth.getUserByEmail(u.email);
    } catch (error) {
      if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
      user = await auth.createUser({
        email: u.email, password: u.password, displayName: u.displayName,
      });
    }
    await auth.setCustomUserClaims(user.uid, { roleId: u.roleId });
    await db.collection('users').doc(user.uid).set({
      firebaseUid: user.uid, email: u.email, displayName: u.displayName,
      roleId: u.roleId, phone: '', isActive: true, deletedAt: null,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
    console.log(`  User: ${u.email} (${u.roleId})`);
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
    const id = `${s.productId}_${s.warehouseId}`;
    await db.collection('stock_levels').doc(id).set({ ...s, id, createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed' });
  }
  console.log(`  ${STOCK.length} stock levels`);

  // ── Ledger configuration ──────────────────────────────────────────────────
  // Posting any transactional document writes a journal entry, so the
  // emulator needs a chart, the settings that map events to accounts, and an
  // OPEN fiscal period covering today.
  const levelOf = new Map<string, number>();
  for (const a of ACCOUNTS) {
    const level = a.parentId ? (levelOf.get(a.parentId) ?? 1) + 1 : 1;
    levelOf.set(a.code, level);
    await db.collection('accounts').doc(a.code).set({
      ...a,
      id: a.code,
      level,
      isGroup: a.isGroup ?? false,
      allowPosting: !(a.isGroup ?? false),
      isActive: true,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: 'seed',
    });
  }
  console.log(`  ${ACCOUNTS.length} accounts`);

  await db.collection('accounting_settings').doc('default').set({
    ...ACCOUNTING_SETTINGS,
    createdAt: new Date(),
    createdBy: 'seed',
    updatedAt: new Date(),
    updatedBy: 'seed',
  });
  console.log('  accounting settings');

  const year = new Date().getFullYear();
  await db.collection('fiscal_periods').doc(String(year)).set({
    id: String(year),
    periodNumber: String(year),
    name: `السنة المالية ${year}`,
    startDate: Timestamp.fromDate(new Date(year, 0, 1)),
    endDate: Timestamp.fromDate(new Date(year, 11, 31, 23, 59, 59)),
    granularity: 'yearly',
    status: 'open',
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: 'seed',
  });
  console.log(`  fiscal period ${year} (open)`);

  console.log('\n=== Seed complete! ===\n');
  USERS.forEach(u => console.log(`  ${u.email} / ${u.password}  (${u.roleId})`));
}

if (isMain) {
  seed().catch((err) => { console.error(err); process.exit(1); });
}
