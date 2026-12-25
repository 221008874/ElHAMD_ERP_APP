/**
 * Firestore composite-index regression guard.
 *
 * Scans src/services + src/hooks for executed query shapes
 * (method-level where() + orderBy() pairing) and asserts every shape that
 * needs a composite index is served by an index that is actually DEPLOYED.
 *
 * WHY THE DEPLOYED SET AND NOT firestore.indexes.json
 * ----------------------------------------------------
 * `firestore.indexes.json` is a WISH LIST. It declared
 * `(isActive, deletedAt, name)` composites for every master-data collection
 * that were never deployed, so every supplier/customer/warehouse/location/
 * product/category dropdown read failed at runtime with FAILED_PRECONDITION
 * and rendered empty while the source, the index file and CI were all green.
 * The ground truth is `scripts/deployed-indexes.snapshot.json`, a committed
 * capture of `firebase firestore:indexes`. Refresh it with:
 *
 *   firebase firestore:indexes --project elhamd-erp-b755a \
 *     | node scripts/snapshot-deployed-indexes.mjs
 *
 * `--wishlist` keeps the old behaviour (validate against the wish list) for the
 * audit of what is still missing a deploy; the default validates against what
 * is live, because that is what decides whether a dropdown works.
 *
 * Firestore rules applied:
 * - orderBy-only / single-equality-only / single-range-only: automatic.
 * - same-field filter + orderBy: automatic (except != / not-in).
 * - everything else (2+ filtered fields, filter + orderBy on another
 *   field, range combos): composite required. Equality-prefix order is
 *   flexible; the range/orderBy suffix must match (direction matters only
 *   when the query has a range filter — otherwise reverse scan serves it).
 *
 * Known-benign shapes (verified dead code / client-side filtering) live in
 * ALLOWLIST with reasons. Everything else missing fails the check.
 *
 * Usage: node scripts/check-indexes.mjs [rootDir] [--wishlist] (exit 1 on gaps).
 * `rootDir` defaults to the repository this script lives in; the guard's own
 * test suite passes a sandbox root so it can prove the rules actually bite.
 */
import { readdirSync, readFileSync, existsSync } from 'fs';
import { join, relative, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ROOT_ARG = process.argv.slice(2).find((a) => !a.startsWith('--'));
const ROOT = ROOT_ARG ? ROOT_ARG : join(__dirname, '..');
const INDEX_FILE = join(ROOT, 'firestore.indexes.json');
const SNAPSHOT_FILE = join(ROOT, 'scripts', 'deployed-indexes.snapshot.json');
const RULES_FILE = join(ROOT, 'firestore.rules');
const COLLECTIONS_FILE = join(ROOT, 'src', 'constants', 'collections.ts');
const WISHLIST_ONLY = process.argv.includes('--wishlist');

const COLL = {
  USERS: 'users', ROLES: 'roles', ROLE_PERMISSION_INDEX: 'role_permission_index',
  PRODUCTS: 'products', CATEGORIES: 'categories',
  SUPPLIERS: 'suppliers', CUSTOMERS: 'customers', WAREHOUSES: 'warehouses',
  LOCATIONS: 'locations', STOCK_LEVELS: 'stock_levels', STOCK_BIN_BALANCES: 'stock_bin_balances',
  STOCKTAKES: 'stocktakes', STOCK_MOVEMENTS: 'stock_movements', STOCK_TRANSFERS: 'stock_transfers',
  STOCK_LOTS: 'stock_lots', SERIAL_NUMBERS: 'serial_numbers', WAREHOUSE_ZONES: 'warehouse_zones',
  WAREHOUSE_BINS: 'warehouse_bins', BOM_REVISIONS: 'bom_revisions', WORK_CENTERS: 'work_centers',
  PRODUCTION_ROUTINGS: 'production_routings', PRODUCTION_STAGES: 'production_stages',
  MRP_RUNS: 'mrp_runs', MRP_RESULTS: 'mrp_results', MRP_PLANNED_ORDERS: 'mrp_planned_orders',
  DEMAND_FORECASTS: 'demand_forecasts', QUALITY_INSPECTIONS: 'quality_inspections',
  INSPECTION_PLANS: 'inspection_plans', NCRS: 'ncrs', CAPAS: 'capas',
  QUALITY_METRICS: 'quality_metrics', ASSETS: 'assets', MAINTENANCE_PLANS: 'maintenance_plans',
  MAINTENANCE_WORK_ORDERS: 'maintenance_work_orders', SPARE_PARTS: 'spare_parts',
  SPARE_PART_USAGE: 'spare_part_usage', PURCHASE_REQUISITIONS: 'purchase_requisitions',
  PURCHASE_ORDERS: 'purchase_orders', BLANKET_ORDERS: 'blanket_orders', RFQS: 'rfqs',
  SUPPLIER_PRICES: 'supplier_prices', GOODS_RECEIPTS: 'goods_receipts',
  PURCHASE_RETURNS: 'purchase_returns', BOMS: 'boms', PRODUCTION_ORDERS: 'production_orders',
  QUOTATIONS: 'quotations', SALES_ORDERS: 'sales_orders', DELIVERIES: 'deliveries',
  SALES_RETURNS: 'sales_returns', PICK_LISTS: 'pick_lists', DOCUMENTS: 'documents',
  AUDIT_LOGS: 'audit_logs', NOTIFICATIONS: 'notifications', SETTINGS: 'settings',
  DOCUMENT_COUNTERS: 'document_counters', ACCOUNTS: 'accounts',
  ACCOUNTING_SETTINGS: 'accounting_settings', JOURNAL_ENTRIES: 'journal_entries',
  FISCAL_PERIODS: 'fiscal_periods', ACCOUNT_BALANCES: 'account_balances',
  SUPPLIER_INVOICES: 'supplier_invoices', CUSTOMER_INVOICES: 'customer_invoices',
  CREDIT_NOTES: 'credit_notes', DUNNING_NOTICES: 'dunning_notices', TAX_CODES: 'tax_codes',
  COST_CENTERS: 'cost_centers', FX_RATES: 'fx_rates', FX_REVALUATIONS: 'fx_revaluations',
  PRICE_LISTS: 'price_lists', PAYMENTS: 'payments', BANK_STATEMENTS: 'bank_statements',
  BANK_TRANSACTIONS: 'bank_transactions', DEPRECIATION_RUNS: 'depreciation_runs',
};

// file#method shapes verified as benign (phantom merges, dead code, client-side).
// Format: 'file#method' -> reason.
const ALLOWLIST = {
  'src/services/SupplierScorecardService.ts#getScorecard':
    'phantom merge of 5 separate server-filtered queries (supplierId==, purchaseOrderId in, status==+purchaseOrderId in, goodsReceiptId in, source==); every executed shape is single-equality or equality+in and covered by automatic/explicit indexes',
  'src/services/InventoryService.ts#getRunningBalance':
    'zero callers in src/',
  'src/services/InventoryService.ts#getStockSummary':
    'orderBy-only products page (name asc); the levels read is an unfiltered single read',
  'src/services/QualityService.ts#listInspectionsPage':
    'reports never pass a filter; orderBy-only (scheduledDate desc) is automatic',
  'src/services/QualityService.ts#listNcrsPage':
    'reports never pass a filter; orderBy-only (reportedDate desc) is automatic',
  'src/services/SalesService.ts#listSalesOrders':
    'executed subsets: orderBy-only (createdAt desc) and (status,createdAt) both added',
  'src/services/SerialNumberService.ts#getAvailableSerialNumbers':
    'zero callers in src/',
  'src/services/WarehouseLayoutService.ts#getBinsByZone': 'zero callers in src/',
  'src/services/WarehouseLayoutService.ts#getPickableBins': 'zero callers in src/',
  'src/services/WarehouseLayoutService.ts#getZonesByWarehouse': 'zero callers in src/',
  'src/services/ProductionStageService.ts#listStages': 'hook exists but no page imports it',
  'src/services/ProductionStageService.ts#getStagesByWorkCenter': 'zero callers in src/',
  'src/services/WorkCenterService.ts#getWorkCentersByStatus': 'zero callers in src/',
  'src/services/WorkCenterService.ts#getWorkCenterByCode': 'zero callers in src/',
  'src/services/AssetService.ts#listSpareParts': 'callers pass no filters (orderBy-only)',
  'src/services/AssetService.ts#listSparePartUsage': 'sole caller passes no filters (orderBy-only)',
  'src/services/CustomerInvoiceService.ts#getCustomerExposure':
    'union of separate single-where queries; deliveries part covered by (salesOrderId,status)',
  'src/services/AssetService.ts#listAssets':
    'executed: orderBy-only + (status,name); both covered',
  'src/services/CommitmentReportService.ts#getOpenCommitments':
    'single-field queries only; union is a merge artifact',
  'src/services/CustomerInvoiceService.ts#listInvoices':
    'search-range and date-range paths never co-execute; sub-shapes covered',
  'src/services/InvoiceService.ts#listInvoices':
    'search-range and date-range paths never co-execute; sub-shapes covered',
  'src/services/InventoryService.ts#listMovements':
    'executed subsets covered incl. added (referenceId,createdAt)',
  'src/services/InventoryService.ts#listStockLevels':
    'orderBy-only / same-field search; warehouseId never passed by UI',
  'src/services/InventoryService.ts#listTransfers':
    'executed subsets covered incl. added (status,notes)',
  'src/services/LotService.ts#listLots':
    'only orderBy-only + same-field search execute; filter params dead',
  'src/services/SerialNumberService.ts#listSerialNumbers':
    'only orderBy-only + same-field search execute; filter params dead',
  'src/services/MaintenanceService.ts#getMetrics':
    'phantom merge: status in / status==+scheduledDate / status+completedDate range / status+maintenanceType are 4 separate single-query shapes, not one; executed subsets covered by (status,scheduledDate) both directions, (status,completedDate), (status,maintenanceType,completedDate)',
  'src/services/MaintenanceService.ts#listPlans':
    'executed: orderBy-only + (isActive,planNumber)',
  'src/services/MaintenanceService.ts#listWorkOrders':
    'executed: orderBy-only + (status,scheduledDate)',
  'src/services/ProcurementService.ts#listRequisitions':
    'all 4 executed combos covered incl. added triple',
  'src/services/ProcurementService.ts#listPurchaseOrders':
    'all combos covered (incl. 4-field)',
  'src/services/ProcurementService.ts#listGoodsReceipts':
    'executed: (status,createdAt) + added (status,grNumber)',
  'src/services/ProductionService.ts#listBoms':
    'executed: (status,createdAt) + added (status,name); search is prefix',
  'src/services/ProductionService.ts#listProductionOrders':
    'executed: (status,createdAt) + added (status,orderNumber)',
  'src/services/QualityService.ts#listInspections':
    'executed 4 combos covered incl. added triple',
  'src/services/QualityService.ts#listNcrs':
    'executed 4 combos covered incl. added indexes',
  'src/services/QualityService.ts#listCapas':
    'executed: orderBy-only + (status,targetDate)',
  'src/services/QualityService.ts#getDashboardSummary':
    '8 sub-queries: singles auto, 3 composites added',
  'src/services/WarehouseLayoutService.ts#listBins':
    'executed: orderBy-only + (warehouseId,code) added',
};

/**
 * Shapes that are correct but whose composite is NOT deployed. Reported as a
 * loud warning (never a silent pass) so the debt stays visible; each one needs
 *   firebase deploy --only firestore:indexes --project elhamd-erp-b755a
 * A shape must never be added here to silence a picker: an empty dropdown is a
 * production incident, and the deploy-free fix (reshape onto a deployed shape)
 * is always preferred.
 *
 * Empty since 2026-10-03: the last entry,
 * `InventoryService.listStocktakes` (`stocktakes(status, createdAt DESC)`), is
 * deployed. Keep the map — the warning channel is the only way a legitimate
 * future deploy debt stays visible without failing the build.
 */
const NEEDS_DEPLOY = {};

/**
 * Shapes that serve a master-data reference DROPDOWN, declared by hand.
 *
 * These cannot be found by the static scan: the read lives in the abstract
 * `MasterDataService` base (and in `CostCenterService`), which has no
 * `super(COLLECTIONS.X)` of its own, so the enumerator cannot attribute a
 * collection to it. That blind spot is exactly how the
 * `(isActive, deletedAt, name)` picker reads shipped and every dropdown rendered
 * empty against the live project, so the dropdown shapes are asserted here
 * explicitly instead of being inferred.
 *
 * `fields` is the Firestore query shape, filtered fields first then the
 * orderBy. A shape with a single field is served by the automatic single-field
 * index and needs no composite; anything longer must exist in the deployed set.
 */
const GOVERNED_PICKER_SHAPES = [
  { read: 'MasterDataService.listForPicker / listActive', collection: 'categories', fields: ['deletedAt', 'name'] },
  { read: 'MasterDataService.listForPicker / listActive', collection: 'suppliers', fields: ['deletedAt', 'name'] },
  { read: 'MasterDataService.listForPicker / listActive', collection: 'customers', fields: ['deletedAt', 'name'] },
  { read: 'MasterDataService.listForPicker / listActive', collection: 'warehouses', fields: ['deletedAt', 'name'] },
  { read: 'MasterDataService.listForPicker / listActive', collection: 'locations', fields: ['deletedAt', 'name'] },
  { read: 'MasterDataService.listForPicker / listActive', collection: 'products', fields: ['deletedAt', 'name'] },
  { read: 'ProductsService.listActive (category-scoped)', collection: 'products', fields: ['deletedAt', 'categoryId', 'name'] },
  { read: 'ProductsService.searchByCode', collection: 'products', fields: ['deletedAt', 'code'] },
  { read: 'LocationsService.listByWarehouse', collection: 'locations', fields: ['deletedAt', 'warehouseId', 'name'] },
  { read: 'UsersService.listActive (employee picker)', collection: 'users', fields: ['deletedAt', 'displayName'] },
  { read: 'UsersService.getByFirebaseUid', collection: 'users', fields: ['firebaseUid'] },
  { read: 'CostCenterService.listForPicker', collection: 'cost_centers', fields: ['name'] },
];

const RANGE = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);
const normDir = (d) => String(d || 'ASC').toUpperCase().startsWith('DESC') ? 'DESC' : 'ASC';

const classDeclRe = /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/gm;
const exportSingletonRe = /export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.getInstance\(\s*\)/g;
const importNamedRe = /import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g;
const inlinePropRe = /(?:this\.)?([A-Za-z_$][\w$]*)\s*=\s*new\s+(?:BaseService<[^;]*?>|BaseEntityService<[^;()]*>|[A-Za-z_$][\w$]*)\s*\(\s*COLLECTIONS\.(\w+)/g;

/**
 * `className -> collection` across every scanned source file, from each class's
 * own `super(COLLECTIONS.X)`.
 */
function classCollections(files) {
  const map = new Map();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    let supm = superRe.exec(src);
    if (!supm) continue;
    for (const cm of src.matchAll(classDeclRe)) {
      // The class that owns the FIRST super() call is the only one that can
      // declare a collection for this file; subclasses call super differently and
      // are handled per-file below.
      map.set(cm[1], COLL[supm[1]] || supm[2] || null);
      break;
    }
  }
  return map;
}

/**
 * Per file: the collection a receiver name reads.
 *
 * Two sources, and the second is the one that was missing:
 *
 * 1. `private x = new BaseEntityService<..>(COLLECTIONS.Y)` in this file.
 * 2. an imported singleton — `import { customerInvoiceService } from
 *    './CustomerInvoiceService'` — resolved through that module's own
 *    `export const customerInvoiceService = CustomerInvoiceService.getInstance()`
 *    and `class CustomerInvoiceService extends .. super(COLLECTIONS.X)`. Its
 *    sub-services (`procurementService.purchaseOrders`) resolve the same way,
 *    from the `this.purchaseOrders = new BaseEntityService(COLLECTIONS.Z)`
 *    assignments in that module.
 *
 * Without (2) every cross-service query — `AccountingReportService.getVatSummary`
 * reading `customer_invoices` through the imported `customerInvoiceService` — was
 * attributed to NO collection and skipped, so the guard passed green while the
 * VAT report threw FAILED_PRECONDITION in production for want of a
 * `(status, invoiceDate ASC)` composite.
 */
function receiverCollections(file, allFiles, classColl) {
  const src = readFileSync(file, 'utf8');
  const map = new Map();
  let pm;
  inlinePropRe.lastIndex = 0;
  while ((pm = inlinePropRe.exec(src))) map.set(pm[1], COLL[pm[2]] || null);

  const moduleExports = (relPath) => {
    const abs = resolveModule(file, relPath);
    if (!abs) return null;
    const body = readFileSync(abs, 'utf8');
    const out = new Map();
    let em;
    exportSingletonRe.lastIndex = 0;
    while ((em = exportSingletonRe.exec(body))) out.set(em[1], em[2]); // export -> class
    // Sub-service properties of the exported classes, so `svc.prop.query()`
    // resolves to the sub-service's collection.
    const props = new Map();
    let im;
    inlinePropRe.lastIndex = 0;
    while ((im = inlinePropRe.exec(body))) props.set(im[1], COLL[im[2]] || null);
    return { out, props, src: body };
  };

  let im2;
  importNamedRe.lastIndex = 0;
  while ((im2 = importNamedRe.exec(src))) {
    const info = moduleExports(im2[2]);
    if (!info) continue;
    for (const spec of im2[1].split(',')) {
      const parts = spec.trim().split(/\s+as\s+/);
      const local = parts[0].trim();
      const exported = (parts[1] || parts[0]).trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(local) || !/^[A-Za-z_$][\w$]*$/.test(exported)) continue;
      const cls = info.out.get(exported);
      if (!cls) continue;
      const coll = classColl.get(cls) || null;
      if (coll) map.set(local, coll);
      for (const [prop, propColl] of info.props) if (propColl) map.set(`${local}.${prop}`, propColl);
    }
  }
  return map;
}

function resolveModule(fromFile, relPath) {
  const base = resolve(dirname(fromFile), relPath);
  for (const cand of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (existsSync(cand)) return cand;
  }
  return null;
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p, out); }
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const methodRe = /^\s{0,4}(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)|(?:get|set)\s+([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*))\s*\(/;
const arrowRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{?/;
const whereRe = /where\(\s*['"]([\w.]+)['"]\s*,\s*'([<>=!]+|in|not-in|array-contains|array-contains-any)'/g;
const orderByFieldRe = /orderByField\s*:\s*(?:['"]([\w.]+)['"]|([A-Za-z_$][\w$.?]*))/g;
const superRe = /super\(\s*(?:COLLECTIONS\.(\w+)|['"]([^'"]+)['"])\s*\)/;
const propSvcRe = /([A-Za-z_$][\w$]*)\s*=\s*new\s+(?:BaseService<[^;]*?>|BaseEntityService<[^;()]*>|[A-Za-z_$][\w$]*)\s*\(\s*COLLECTIONS\.(\w+)/g;
const recvRe = /((?:this\.)?(?:[A-Za-z_$][\w$]*\.)?)([A-Za-z_$][\w$]*)\.query(?:Paginated)?\(/g;

function enumerate(file, crossMap = new Map()) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const supm = src.match(superRe);
  const fileColl = supm ? COLL[supm[1]] || supm[2] || null : null;
  const propMap = new Map(crossMap);
  let pm;
  propSvcRe.lastIndex = 0;
  while ((pm = propSvcRe.exec(src))) propMap.set(pm[1], COLL[pm[2]] || null);
  const methods = [];
  let depth = 0, current = null;
  const classes = [];
  const classRe = /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/;
  lines.forEach((line, i) => {
    const cm = line.match(classRe);
    const lineOpens = (line.match(/\{/g) || []).length;
    if (cm) classes.push({ name: cm[1], startDepth: depth + lineOpens, collection: null });
    const sm = line.match(superRe);
    if (sm) {
      const inner = [...classes].reverse().find((c) => c.startDepth <= depth);
      if (inner) inner.collection = COLL[sm[1]] || sm[2] || null;
    }
    let m = line.match(methodRe) || line.match(arrowRe);
    const opens = (line.match(/\{/g) || []).length;
    const closes = (line.match(/\}/g) || []).length;
    if (m && opens > 0 && !current) {
      const name = m[1] || m[2] || m[3];
      if (name && !['if', 'for', 'while', 'switch', 'catch'].includes(name)) {
        current = { name, startDepth: depth, wheres: [], orderBys: [], receivers: [] };
      }
    }
    if (current) {
      const isCountLike = /\.\s*(count|countSetup|sum|average|min|max)\s*\(/.test(line);
      if (!isCountLike) {
        let wm;
        whereRe.lastIndex = 0;
        while ((wm = whereRe.exec(line))) current.wheres.push({ field: wm[1], op: wm[2] });
      }
      orderByFieldRe.lastIndex = 0;
      let om;
      while ((om = orderByFieldRe.exec(line))) {
        const fld = om[1] || om[2];
        current.orderBys.push({ field: fld, dir: null, line: i + 1 });
      }
      const dm = line.match(/orderDirection\s*:\s*'(\w+)'/);
      if (dm) {
        current.dirs = current.dirs || [];
        current.dirs.push({ dir: dm[1], line: i + 1 });
      }
      recvRe.lastIndex = 0;
      let rv;
      while ((rv = recvRe.exec(line))) {
        const owner = rv[1].replace(/^this\./, '').replace(/\.$/, '');
        const key = `${owner}.${rv[2]}`;
        if (!current.receivers.includes(key)) current.receivers.push(key);
      }
    }
    depth += opens - closes;
    if (current && depth <= current.startDepth) {
      if (current.wheres.length || current.orderBys.length) {
        let coll = fileColl;
        for (const r of current.receivers) {
          // `owner.name`, then the bare `name` (a sub-service property of an
          // imported singleton), then the bare `owner` (the singleton itself).
          const [owner, name] = r.split('.');
          const hit = propMap.get(r) || propMap.get(name) || (name ? null : propMap.get(owner));
          if (hit) { coll = hit; break; }
        }
        if (coll === fileColl) {
          const enclosing = [...classes].reverse().find((c) => c.startDepth === current.startDepth);
          if (enclosing?.collection) coll = enclosing.collection;
        }
        // Pair each orderBy with the nearest following orderDirection in-method.
        const dirs = [...(current.dirs || [])].sort((a, b) => a.line - b.line);
        const used = new Set();
        for (const o of current.orderBys) {
          const d = dirs.find((x, idx) => x.line >= o.line && !used.has(idx));
          if (d) { o.dir = d.dir; used.add(dirs.indexOf(d)); }
          else o.dir = 'asc?';
        }
        methods.push({ file: relative(ROOT, file).replace(/\\/g, '/'), method: current.name, collection: coll, wheres: current.wheres, orderBys: current.orderBys });
      }
      current = null;
    }
  });
  return methods;
}

function requiredSig(m) {
  const uniq = [...new Set(m.wheres.map((w) => w.field))];
  const ops = {};
  for (const w of m.wheres) (ops[w.field] = ops[w.field] || new Set()).add(w.op);
  const litOrder = m.orderBys.filter((o) => /^[\w.]+$/.test(o.field));
  if (m.orderBys.some((o) => !/^[\w.]+$/.test(o.field)) && !litOrder.length) return { dynamic: true };
  const orderUniq = [...new Set(litOrder.map((o) => o.field))];
  if (!uniq.length && orderUniq.length) return { skip: true };
  if (uniq.length === 1 && !orderUniq.length) {
    const o = [...ops[uniq[0]]];
    if (o.length === 1 && (o[0] === '==' || o[0] === 'in' || String(o[0]).startsWith('array') || RANGE.has(o[0]))) return { skip: true };
  }
  // Same filtered field as the orderBy, and NOTHING else constrained or ordered:
  // one field is involved, so Firestore's automatic single-field index serves it
  // in either direction. A range PAIR on that one field (>= … <=) is still a
  // single-field range, not two constraints.
  if (uniq.length === 1 && orderUniq.length === 1 && orderUniq[0] === uniq[0]) {
    const o = [...ops[uniq[0]]];
    if (o.every((x) => x === '==' || x === 'in' || String(x).startsWith('array') || RANGE.has(x))) return { skip: true };
  }
  const eqF = uniq.filter((f) => [...ops[f]].every((o) => o === '==' || o === 'in' || String(o).startsWith('array')));
  const rF = uniq.filter((f) => [...ops[f]].some((o) => RANGE.has(o) || o === '!=' || o === 'not-in'));
  const rangeFields = {};
  rF.forEach((f) => (rangeFields[f] = true));
  const otherF = uniq.filter((f) => !eqF.includes(f) && !rF.includes(f));
  const seq = [...eqF, ...otherF, ...rF];
  const orderDirs = {};
  for (const o of litOrder) orderDirs[o.field] = o.dir;
  for (const f of orderUniq) if (!seq.includes(f)) seq.push(f);
  return { eqF, orderDirs, seq, rangeFields };
}

function matchIndex(indexes, group, sig) {
  // Strict except: (a) equality-prefix order is flexible, (b) with no range
  // filter at all, reverse scan serves any direction. A RANGE field's
  // direction is never a wildcard, even when the query has no explicit
  // orderBy: the implied ordering of `where(x >= v)` is (x ASC, __name__ ASC),
  // and Firestore will not serve it from a DESC index — verified in production,
  // where `customer_invoices (status ASC, invoiceDate DESC)` was deployed and
  // `AccountingReportService.getVatSummary`
  // (`status in [...] + invoiceDate >=`) still failed with FAILED_PRECONDITION
  // asking for `(status ASC, invoiceDate ASC)`. Unknown orderBy direction never
  // auto-matches.
  const orderFieldSet = new Set(Object.keys(sig.orderDirs));
  if ([...orderFieldSet].some((f) => !sig.orderDirs[f])) return 'DIR-UNKNOWN';
  const cands = indexes.filter((e) => e.group === group);
  const eqSet = (arr) => [...arr].sort().join('|');
  const hasRange = Object.keys(sig.rangeFields).length > 0;
  const suffix = sig.seq.slice(sig.eqF.length).map((f) => {
    // No explicit orderBy on a field the query also ranges over: the implied
    // order is ascending.
    if (!orderFieldSet.has(f)) return hasRange ? `${f}:ASC` : f;
    return hasRange ? `${f}:${normDir(sig.orderDirs[f])}` : f;
  });
  for (const c of cands) {
    if (c.fields.length !== sig.seq.length) continue;
    if (eqSet(c.fields.slice(0, sig.eqF.length).map((x) => x.split(':')[0])) !== eqSet(sig.eqF)) continue;
    let ok = true;
    for (let i = 0; i < suffix.length; i++) {
      const cf = c.fields[sig.eqF.length + i];
      if (hasRange) { if (cf !== suffix[i]) { ok = false; break; } }
      else if (cf.split(':')[0] !== suffix[i]) { ok = false; break; }
    }
    if (ok) return c;
  }
  return null;
}

/**
 * Firestore serves these without any composite (automatic single-field index):
 * an orderBy-only query, a single equality, a single range, or one field that is
 * both filtered and ordered.
 */
function servedAutomatically(fields) {
  return new Set(fields).size === 1;
}

function governedPickerGaps(indexes) {
  const gaps = [];
  for (const entry of GOVERNED_PICKER_SHAPES) {
    if (servedAutomatically(entry.fields)) continue;
    const covered = indexes.some(
      (i) => i.group === entry.collection && i.fields.map((f) => f.split(':')[0]).join(',') === entry.fields.join(','),
    );
    if (!covered) gaps.push(entry);
  }
  return gaps;
}

function loadIndexSet() {
  if (WISHLIST_ONLY) {
    return {
      source: 'firestore.indexes.json (WISH LIST - not what is deployed)',
      indexes: JSON.parse(readFileSync(INDEX_FILE, 'utf8')).indexes.map((e) => ({
        group: e.collectionGroup,
        fields: (e.fields || [])
          .filter((f) => f.fieldPath !== '__name__')
          .map((f) => `${f.fieldPath}:${normDir(f.order || f.direction)}`),
      })),
    };
  }
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(SNAPSHOT_FILE, 'utf8'));
  } catch {
    console.error(
      `index check FAILED: ${SNAPSHOT_FILE} is missing.\n` +
        '  It is the committed capture of the LIVE deployed indexes and the only ground truth this ' +
        'guard can use. Regenerate it with:\n' +
        '    firebase firestore:indexes --project elhamd-erp-b755a | node scripts/snapshot-deployed-indexes.mjs',
    );
    process.exit(1);
  }
  return {
    source: `${SNAPSHOT_FILE.replace(/\\/g, '/')} (deployed, project ${snapshot.project}, captured ${snapshot.capturedAt})`,
    indexes: snapshot.indexes.map((e) => ({
      group: e.collectionGroup,
      fields: e.fields
        .filter((f) => f.fieldPath !== '__name__')
        .map((f) => `${f.fieldPath}:${normDir(f.order)}`),
    })),
  };
}

/**
 * Every collection constant the app writes needs a `match /<collection>/` block
 * in firestore.rules. A missing block is not a build or type error — it is a
 * silent deny at runtime, which is how five collections (role_permission_index,
 * inventory_reservations, bom_activation_claims, delivery_return_ledgers,
 * customer_credit_reservations) ended up with a working client and no rules.
 *
 * The authoritative guard is the vitest suite
 * (src/services/__tests__/firestoreRulesCoverage.test.ts); this mirrors its
 * coverage so `node scripts/check-indexes.mjs` surfaces it in the same pass.
 * The collection list is read from src/constants/collections.ts, never from a
 * copy kept in this script.
 */
function checkRulesCoverage() {
  const collections = [...readFileSync(COLLECTIONS_FILE, 'utf8')
    .matchAll(/^\s*[A-Z][A-Z0-9_]*:\s*'([a-z0-9_]+)',/gm)]
    .map((m) => m[1]);
  const rules = readFileSync(RULES_FILE, 'utf8');
  const blocks = new Set();
  for (const line of rules.split(/\r?\n/)) {
    const m = /^[ \t]*match \/([a-z0-9_]+)\/\{/.exec(line);
    // `match /databases/{database}/documents` is the root and
    // `match /{document=**}` is the deny-all catch-all; neither is coverage.
    if (!m || line.includes('{database}') || line.includes('=**')) continue;
    blocks.add(m[1]);
  }
  const missing = collections.filter((c) => !blocks.has(c)).sort();
  const extra = [...blocks].filter((b) => !collections.includes(b)).sort();
  if (missing.length || extra.length) {
    console.error(`rules coverage FAILED: ${missing.length} collection(s) without rules, ${extra.length} stale block(s):`);
    for (const c of missing) console.error(` - no match /${c}/ block for a collection the app writes`);
    for (const b of extra) console.error(` - match /${b}/ has no collection constant (retired collection?)`);
    console.error(
      '\n  A deploy from HEAD would deny every read and write on the collections above.\n' +
        '  Add the match block to firestore.rules, then deploy:\n' +
        '    firebase deploy --only firestore:rules --project elhamd-erp-b755a',
    );
    process.exit(1);
  }
  console.log(`rules coverage OK: ${collections.length}/${collections.length} collection(s) have a match block in ${RULES_FILE.replace(/\\/g, '/')}`);
}

function main() {
  const { source, indexes } = loadIndexSet();
  // src/services + src/hooks hold every query in the services layer; src/modules
  // holds the feature hooks that query through those services (and, occasionally,
  // through a sub-service such as `procurementService.purchaseOrders`). Both were
  // unscanned-or-unattributed until the cross-file receiver map below.
  const files = [
    ...walk(join(ROOT, 'src', 'services')),
    ...walk(join(ROOT, 'src', 'hooks')),
    ...(existsSync(join(ROOT, 'src', 'modules')) ? walk(join(ROOT, 'src', 'modules')) : []),
  ];
  const classColl = classCollections(files);
  // Bare sub-service property names (`purchaseOrders`, `workOrders`) are only
  // accepted when every declaration in the codebase agrees on one collection;
  // an ambiguous name is left unattributed rather than guessed at.
  const propCandidates = new Map();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    let pm;
    propSvcRe.lastIndex = 0;
    while ((pm = propSvcRe.exec(src))) {
      const coll = COLL[pm[2]] || null;
      if (!coll) continue;
      propCandidates.set(pm[1], (propCandidates.get(pm[1]) || new Set()).add(coll));
    }
  }
  const crossMap = new Map();
  for (const [name, set] of propCandidates) if (set.size === 1) crossMap.set(name, [...set][0]);
  const gaps = [];
  const pendingDeploy = [];
  for (const entry of governedPickerGaps(indexes)) {
    gaps.push({
      key: `${entry.read} (governed picker shape)`,
      collection: entry.collection,
      required: entry.fields,
      reason: 'NO-INDEX',
    });
  }
  for (const file of files) {
    const cross = new Map(crossMap);
    for (const [k, v] of receiverCollections(file, files, classColl)) cross.set(k, v);
    for (const m of enumerate(file, cross)) {
      const key = `${m.file}#${m.method}`;
      const sig = requiredSig(m);
      if (sig.skip || sig.dynamic) continue;
      if (!m.collection) continue; // hooks/generic wrappers: covered via service analysis
      const hit = matchIndex(indexes, m.collection, sig);
      if (hit === 'DIR-UNKNOWN' || hit === null) {
        if (ALLOWLIST[key]) continue;
        const entry = { key, collection: m.collection, required: sig.seq, wheres: m.wheres, orderBys: m.orderBys, reason: hit === null ? 'NO-INDEX' : 'DIR-UNKNOWN' };
        if (NEEDS_DEPLOY[key]) pendingDeploy.push(entry);
        else gaps.push(entry);
      }
    }
  }
  if (gaps.length) {
    console.error(`index check FAILED: ${gaps.length} query shape(s) not served by ${source}:`);
    for (const g of gaps) {
      console.error(` - [${g.reason}] ${g.collection} | ${(g.required || []).join(',')} <= ${g.key}`);
    }
    if (!WISHLIST_ONLY) {
      console.error(
        '\n  These shapes would fail at runtime with FAILED_PRECONDITION (an empty dropdown / list).\n' +
          '  Either reshape the query onto a deployed index, or deploy the missing composite:\n' +
          '    firebase deploy --only firestore:indexes --project elhamd-erp-b755a',
      );
    }
    process.exit(1);
  }
  for (const g of pendingDeploy) {
    console.warn(
      ` ! NEEDS-DEPLOY ${g.collection} | ${(g.required || []).join(',')} <= ${g.key}\n` +
        `   ${NEEDS_DEPLOY[g.key]}\n` +
        `   deploy: firebase deploy --only firestore:indexes --project elhamd-erp-b755a`,
    );
  }
  console.log(
    `index check OK: ${source} covers all enumerated query shapes` +
      (pendingDeploy.length ? ` (${pendingDeploy.length} known shape(s) still need a deploy - see NEEDS_DEPLOY).` : '.'),
  );
  checkRulesCoverage();
}

main();
