/** AUDIT harness: Admin-SDK ground truth + real-client sign-in + realistic seed. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { initializeApp, getApps, type App } from 'firebase-admin/app';
import { getAuth as getAdminAuth, type Auth as AdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, type Firestore as AdminFirestore, Timestamp as AdminTimestamp } from 'firebase-admin/firestore';

export const PROJECT_ID = 'elhamd-erp-b755a';

let adminApp: App | undefined;
function app(): App {
  if (!adminApp) {
    adminApp = getApps().find((a) => a.name === 'audit-admin') ?? initializeApp({ projectId: PROJECT_ID }, 'audit-admin');
  }
  return adminApp;
}
export function adb(): AdminFirestore { return getAdminFirestore(app()); }
export function aauth(): AdminAuth { return getAdminAuth(app()); }
export function adminTs(d: Date) { return AdminTimestamp.fromDate(d); }

export async function getDocTruth<T = Record<string, unknown>>(collection: string, id: string) {
  const s = await adb().collection(collection).doc(id).get();
  return s.exists ? { id: s.id, ...(s.data() as T) } : null;
}
export async function listTruth<T = Record<string, unknown>>(collection: string) {
  const s = await adb().collection(collection).get();
  return s.docs.map((d) => ({ id: d.id, ...(d.data() as T) }));
}

export async function wipe(collection: string) {
  const db = adb();
  for (;;) {
    const s = await db.collection(collection).limit(400).get();
    if (s.empty) return;
    const b = db.batch();
    s.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    if (s.size < 400) return;
  }
}

const WIPE = ['audit_logs','account_balances','journal_entries','fiscal_periods','accounting_settings','document_counters','stock_movements','stock_levels','stock_lots','serial_numbers','stock_bin_balances','inventory_reservations','stocktakes','stock_transfers','goods_receipts','purchase_orders','purchase_requisitions','purchase_returns','production_orders','production_stages','boms','bom_revisions','bom_activation_claims','production_routings','work_centers','deliveries','pick_lists','sales_orders','quotations','sales_returns','delivery_return_ledgers','customer_invoices','customer_credit_reservations','supplier_invoices','payments','payment_runs','credit_notes','quality_inspections','ncrs','capas','inspection_plans','assets','depreciation_runs','spare_parts','spare_part_usage','maintenance_plans','maintenance_work_orders','notifications','products','categories','suppliers','customers','warehouses','locations','warehouse_zones','warehouse_bins','tax_codes','cost_centers','price_lists','supplier_prices','dunning_notices','users','role_permission_index','roles','settings'];

export async function wipeAll() {
  for (const c of WIPE) { try { await wipe(c); } catch { /* not created yet */ } }
}

export const ALL_PERMS = ['users:read','users:write','users:delete','roles:read','roles:write','products:read','products:write','products:delete','categories:read','categories:write','suppliers:read','suppliers:write','suppliers:delete','customers:read','customers:write','customers:delete','warehouses:read','warehouses:write','locations:read','locations:write','inventory:read','inventory:write','inventory:transfer','procurement:read','procurement:write','procurement:approve','production:read','production:write','production:approve','quality:read','quality:write','assets:read','assets:write','maintenance:read','maintenance:write','sales:read','sales:write','sales:approve','accounting:read','accounting:write','accounting:post','reports:read','reports:export','audit:read','settings:read','settings:write','documents:read','documents:write'] as const;

export type RoleId = 'owner'|'admin'|'inventory-clerk'|'procurement-officer'|'production-supervisor'|'sales-manager'|'finance-accountant'|'storekeeper'|'quality-inspector'|'auditor';

const R: Record<RoleId, string[]> = {
  owner: [],
  admin: [...ALL_PERMS],
  'inventory-clerk': ['inventory:read','inventory:write','inventory:transfer','products:read','warehouses:read','locations:read'],
  'procurement-officer': ['procurement:read','procurement:write','procurement:approve','products:read','suppliers:read','inventory:read'],
  'production-supervisor': ['production:read','production:write','production:approve','products:read','inventory:read'],
  'sales-manager': ['sales:read','sales:write','sales:approve','products:read','customers:read','inventory:read','inventory:write'],
  'finance-accountant': ['accounting:read','accounting:write','accounting:post','reports:read','reports:export','suppliers:read','customers:read','products:read','procurement:read','sales:read','audit:read'],
  storekeeper: ['inventory:read','inventory:write','products:read','warehouses:read','locations:read','suppliers:read','procurement:read'],
  'quality-inspector': ['quality:read','quality:write','products:read','inventory:read','suppliers:read'],
  auditor: ['audit:read','reports:read','accounting:read','products:read','suppliers:read','customers:read','inventory:read'],
};

const PW: Record<RoleId, string> = {
  owner: 'owner123!', admin: 'admin123!', 'inventory-clerk': 'inv123!', 'procurement-officer': 'proc123!',
  'production-supervisor': 'prod123!', 'sales-manager': 'sales123!', 'finance-accountant': 'fin123!',
  storekeeper: 'store123!', 'quality-inspector': 'qual123!', auditor: 'audit123!',
};

export const emailFor = (r: RoleId) => `${r}@factory.local`;

export async function seedRolesAndUsers() {
  const db = adb(); const now = new Date();
  for (const [id, perms] of Object.entries(R)) {
    await db.collection('roles').doc(id).set({ name: id, description: `audit ${id}`, permissions: perms, isSystem: true, createdAt: now, updatedAt: now });
    await db.collection('role_permission_index').doc(id).set({ roleId: id, permissions: perms, createdAt: now, updatedAt: now, createdBy: 'audit-seed' });
  }
  for (const role of Object.keys(R) as RoleId[]) {
    const email = emailFor(role);
    let uid: string;
    try { uid = (await aauth().getUserByEmail(email)).uid; }
    catch { uid = (await aauth().createUser({ email, password: PW[role] })).uid; }
    await aauth().setCustomUserClaims(uid, { roleId: role });
    await db.collection('users').doc(uid).set({ firebaseUid: uid, email, displayName: role, roleId: role, phone: '', isActive: true, createdAt: now, updatedAt: now });
  }
}

export async function signInAs(role: RoleId) {
  const { auth } = await import('@/lib/firebase');
  const { signInWithEmailAndPassword } = await import('firebase/auth');
  if (auth.currentUser) await auth.signOut();
  const c = await signInWithEmailAndPassword(auth, emailFor(role), PW[role]);
  return c.user.uid;
}
export async function signOutClient() {
  const { auth } = await import('@/lib/firebase');
  if (auth.currentUser) await auth.signOut();
}

export interface SeedIds {
  productSteel: string; productAlum: string; productWidget: string; productBox: string;
  supplierSteel: string; supplierFast: string; customerBuild: string; customerFix: string;
  warehouseMain: string; warehouseSecond: string; locationA1: string; locationA2: string;
  taxCode: string; costCenter: string; fiscalPeriod: string;
  accountCash: string; accountBank: string; accountAr: string; accountAp: string;
  accountInventory: string; accountCogs: string; accountRevenue: string;
  accountVatPayable: string; accountVatInput: string; accountScrap: string;
  accountWip: string; accountRetained: string;
}

export async function seedMasterData(): Promise<SeedIds> {
  const db = adb(); const now = new Date(); const ts = adminTs(now);
  const set = async (c: string, id: string, d: Record<string, unknown>) => {
    await db.collection(c).doc(id).set({ ...d, createdAt: ts, updatedAt: ts });
  };
  const addr = (line1: string, city: string) => ({ line1, city, country: 'EG' });

  await set('categories','CAT-RAW',{ name:'Raw Materials', code:'CAT-RAW', isActive:true, deletedAt:null });
  await set('categories','CAT-FG',{ name:'Finished Goods', code:'CAT-FG', isActive:true, deletedAt:null });
  await set('categories','CAT-PKG',{ name:'Packaging', code:'CAT-PKG', isActive:true, deletedAt:null });

  await set('products','PRD-STEEL-001',{ name:'Cold Rolled Steel Sheet 2mm', code:'PRD-STEEL-001', categoryId:'CAT-RAW', unit:'kg', unitPrice:42, costPrice:31.5, isActive:true, deletedAt:null, uomConversions:[{ fromUnit:'ton', toUnit:'kg', factor:1000 }] });
  await set('products','PRD-ALUM-002',{ name:'Aluminium Rod 6063', code:'PRD-ALUM-002', categoryId:'CAT-RAW', unit:'kg', unitPrice:65, costPrice:49, isActive:true, deletedAt:null, uomConversions:[] });
  await set('products','PRD-WIDGET-100',{ name:'Widget X100', code:'PRD-WIDGET-100', categoryId:'CAT-FG', unit:'pcs', unitPrice:450, costPrice:260, isActive:true, deletedAt:null, uomConversions:[] });
  await set('products','PRD-BOX-001',{ name:'Shipping Carton Large', code:'PRD-BOX-001', categoryId:'CAT-PKG', unit:'pcs', unitPrice:25, costPrice:12, isActive:true, deletedAt:null, uomConversions:[] });

  await set('suppliers','SUP-STEEL',{ name:'SteelCorp International', code:'SUP-STEEL', email:'orders@steelcorp.test', contactPerson:'Ahmed Metals', phone:'+201000000001', address:addr('12 Industrial Zone A','Cairo'), isActive:true, deletedAt:null, paymentTerms:'NET30' });
  await set('suppliers','SUP-FAST',{ name:'FastParts Trading', code:'SUP-FAST', email:'sales@fastparts.test', contactPerson:'FastParts Desk', phone:'+201000000002', address:addr('44 Industrial Zone C','Alexandria'), isActive:true, deletedAt:null, paymentTerms:'NET15' });
  await set('customers','CUS-BUILD',{ name:'BuildIt Construction Group', code:'CUS-BUILD', email:'ap@buildit.test', contactPerson:'BuildIt AP', phone:'+201111111111', address:addr('1 Nasr City','Cairo'), isActive:true, deletedAt:null, creditLimit:500000 });
  await set('customers','CUS-FIX',{ name:'FixIt Maintenance Services', code:'CUS-FIX', email:'ap@fixit.test', contactPerson:'FixIt AP', phone:'+201111111112', address:addr('9 Smouha','Alexandria'), isActive:true, deletedAt:null, creditLimit:100000 });
  await set('warehouses','WH-MAIN',{ name:'Main Production Warehouse', code:'WH-MAIN', address:addr('Factory Plot 1','Cairo'), isActive:true, deletedAt:null, allowNegativeStock:false });
  await set('warehouses','WH-SECOND',{ name:'Secondary Finished Goods Store', code:'WH-SECOND', address:addr('Factory Plot 4','Giza'), isActive:true, deletedAt:null, allowNegativeStock:false });
  await set('locations','LOC-A1',{ name:'Aisle A / Rack 1', code:'LOC-A1', warehouseId:'WH-MAIN', isActive:true, deletedAt:null });
  await set('locations','LOC-A2',{ name:'Aisle A / Rack 2', code:'LOC-A2', warehouseId:'WH-MAIN', isActive:true, deletedAt:null });
  await set('tax_codes','VAT15',{ code:'VAT15', name:'VAT 15%', rate:15, taxCodeType:'percentage', isActive:true, deletedAt:null });
  await set('cost_centers','CC-PROD',{ name:'Production', code:'CC-PROD', isActive:true, deletedAt:null });

  const accts: Array<[string,string,string,string]> = [
    ['1000','Cash on Hand','asset','current_asset'],['1010','Bank Account','asset','current_asset'],
    ['1100','Accounts Receivable','asset','current_asset'],['1200','Inventory','asset','current_asset'],
    ['1210','Work In Progress','asset','current_asset'],['1300','Fixed Assets','asset','non_current_asset'],
    ['1310','Accumulated Depreciation','asset','accum_depreciation'],['2000','Accounts Payable','liability','current_liability'],
    ['2100','VAT Payable','liability','current_liability'],['2110','VAT Input (Recoverable)','asset','current_asset'],
    ['3000','Owner Capital','equity','equity'],['3100','Retained Earnings','equity','equity'],
    ['4000','Sales Revenue','revenue','revenue'],['5000','Cost of Goods Sold','expense','cogs'],
    ['5100','Scrap / Variance','expense','operating_expense'],['5200','Factory Overhead','expense','operating_expense'],
    ['6000','Purchases Expense','expense','operating_expense'],
  ];
  for (const [code,name,type,category] of accts) {
    await set('accounts',code,{ code, name, accountType:type, category, cashFlowCategory:'operating', isInventory:code==='1200', isGroup:false, allowPosting:true, isActive:true, deletedAt:null, currentBalance:0 });
  }

  await set('accounting_settings','default',{
    companyName:'Elhamd Industrial Co.', companyTaxId:'EG-999-888-777', baseCurrency:'EGP',
    fiscalYearStartMonth:1, autoPostEnabled:true,
    defaultCashAccountId:'1000', defaultBankAccountId:'1010', defaultReceivablesAccountId:'1100',
    defaultPayablesAccountId:'2000', defaultInventoryAccountId:'1200', defaultCogsAccountId:'5000',
    defaultRevenueAccountId:'4000', defaultVatPayableAccountId:'2100', defaultVatInputAccountId:'2110',
    defaultScrapAccountId:'5100', defaultWipAccountId:'1210', defaultRetainedEarningsAccountId:'3100',
    defaultTaxCodeId:'VAT15', roundingMode:'none',
  });
  const year = now.getFullYear();
  await set('fiscal_periods',`FP-${year}`,{ name:`${year}`, startDate:adminTs(new Date(year,0,1)), endDate:adminTs(new Date(year,11,31)), status:'open' });
  await set('settings','general',{ companyName:'Elhamd Industrial Co.', baseCurrency:'EGP', allowNegativeStock:false, language:'ar' });

  return {
    productSteel:'PRD-STEEL-001', productAlum:'PRD-ALUM-002', productWidget:'PRD-WIDGET-100', productBox:'PRD-BOX-001',
    supplierSteel:'SUP-STEEL', supplierFast:'SUP-FAST', customerBuild:'CUS-BUILD', customerFix:'CUS-FIX',
    warehouseMain:'WH-MAIN', warehouseSecond:'WH-SECOND', locationA1:'LOC-A1', locationA2:'LOC-A2',
    taxCode:'VAT15', costCenter:'CC-PROD', fiscalPeriod:`FP-${year}`,
    accountCash:'1000', accountBank:'1010', accountAr:'1100', accountAp:'2000',
    accountInventory:'1200', accountCogs:'5000', accountRevenue:'4000',
    accountVatPayable:'2100', accountVatInput:'2110', accountScrap:'5100', accountWip:'1210', accountRetained:'3100',
  };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Explicitly load the PRODUCTION firestore.rules into the shared emulator.
 *
 * WHY THIS IS REQUIRED: the Firestore emulator is a long-lived process and
 * `@firebase/rules-unit-testing` does NOT restore the previously-loaded ruleset
 * on `cleanup()`. A suite that loads a different ruleset (for example
 * `audit/f401-scratch.rules`, which only declares its own meta / schema / combo /
 * scope / control paths) therefore leaks into every later suite in the same
 * emulator process, and unrelated collections then deny with the clean error
 * "No matching allow statements".
 *
 * Every production-path audit suite MUST call this in `beforeAll`, before any
 * client write, so its outcome never depends on which suite ran previously.
 */
let productionRulesEnv: RulesTestEnvironment | null = null;
export async function loadProductionRules(): Promise<RulesTestEnvironment> {
  const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  productionRulesEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host: '127.0.0.1', port: 8081, rules },
  });
  return productionRulesEnv;
}
export function rulesEnvHandle(): RulesTestEnvironment | null { return productionRulesEnv; }

export interface JournalLine { accountId: string; debit: number; credit: number }

export async function journalTotals() {
  const entries = await listTruth<{ status:string; entryNumber?:string; sourceDocumentId?:string; sourceDocumentType?:string; totalDebit:number; totalCredit:number; lines:JournalLine[]; periodId?:string }>('journal_entries');
  let td = 0, tc = 0, unbalanced = 0;
  for (const e of entries) {
    if (e.status !== 'posted') continue;
    for (const l of e.lines ?? []) { td += Number(l.debit ?? 0); tc += Number(l.credit ?? 0); }
    if (Math.abs((e.totalDebit ?? 0) - (e.totalCredit ?? 0)) > 0.005) unbalanced += 1;
  }
  return { entries, totalDebit: round2(td), totalCredit: round2(tc), unbalancedEntries: unbalanced, postedCount: entries.filter(e=>e.status==='posted').length };
}

export async function replayInventory() {
  const levels = await listTruth<{ productId:string; warehouseId:string; quantity:number; reservedQuantity:number; availableQuantity:number; quarantinedQuantity:number; blockedQuantity:number }>('stock_levels');
  const moves = await listTruth<{ productId:string; warehouseId:string; movementType:string; quantity:number; oldQuantity?:number; newQuantity?:number }>('stock_movements');
  return levels.map((l) => {
    const mine = moves.filter(m => m.productId===l.productId && m.warehouseId===l.warehouseId);
    const expectedAvail = round2(Number(l.quantity??0)-Number(l.reservedQuantity??0)-Number(l.quarantinedQuantity??0)-Number(l.blockedQuantity??0));
    return {
      productId:l.productId, warehouseId:l.warehouseId,
      stored:round2(Number(l.quantity??0)), storedAvailable:round2(Number(l.availableQuantity??0)),
      expectedAvailable:expectedAvail, identityHolds: round2(Number(l.availableQuantity??0))===expectedAvail,
      movementCount:mine.length, nonNeg: Number(l.quantity??0) >= 0 && Number(l.reservedQuantity??0) >= 0,
    };
  });
}
