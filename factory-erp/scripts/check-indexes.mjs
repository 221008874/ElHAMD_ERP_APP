/**
 * WI-10: Firestore composite-index regression guard.
 *
 * Scans src/services + src/hooks for executed query shapes
 * (method-level where() + orderBy() pairing) and asserts every shape that
 * needs a composite index has one in firestore.indexes.json.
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
 * Usage: node scripts/check-indexes.mjs (exit 1 on gaps).
 */
import { readdirSync, readFileSync } from 'fs';
import { join, relative, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ROOT = join(__dirname, '..');
const INDEX_FILE = join(ROOT, 'firestore.indexes.json');

const COLL = {
  USERS: 'users', ROLES: 'roles', PRODUCTS: 'products', CATEGORIES: 'categories',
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
    'union of three separate single-where queries; no combined query executes',
  'src/services/InventoryService.ts#getRunningBalance':
    'zero callers in src/',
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
  'src/services/MaintenanceService.ts#generateDueWorkOrders':
    'executed: listPlans({isActive}) covered; per-plan check is single-field',
  'src/services/MaintenanceService.ts#getMetrics':
    'singles + (status,scheduledDate) range without orderBy (reverse scan)',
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

const RANGE = new Set(['<', '<=', '>', '>=', '!=', 'not-in']);
const normDir = (d) => String(d || 'ASC').toUpperCase().startsWith('DESC') ? 'DESC' : 'ASC';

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
const recvRe = /(?:this\.)?([A-Za-z_$][\w$]*)\.query(?:Paginated)?\(/g;

function enumerate(file) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const supm = src.match(superRe);
  const fileColl = supm ? COLL[supm[1]] || supm[2] || null : null;
  const propMap = {};
  let pm;
  propSvcRe.lastIndex = 0;
  while ((pm = propSvcRe.exec(src))) propMap[pm[1]] = COLL[pm[2]] || null;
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
      let wm;
      whereRe.lastIndex = 0;
      while ((wm = whereRe.exec(line))) current.wheres.push({ field: wm[1], op: wm[2] });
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
        if (!current.receivers.includes(rv[1])) current.receivers.push(rv[1]);
      }
    }
    depth += opens - closes;
    if (current && depth <= current.startDepth) {
      if (current.wheres.length || current.orderBys.length) {
        let coll = fileColl;
        for (const r of current.receivers) {
          if (propMap[r]) { coll = propMap[r]; break; }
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
  if (uniq.length === 1 && orderUniq.length === 1 && orderUniq[0] === uniq[0]) {
    const o = [...ops[uniq[0]]];
    if (o.length === 1 && (o[0] === '==' || o[0] === 'in' || String(o[0]).startsWith('array') || RANGE.has(o[0]))) return { skip: true };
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
  // Strict except: (a) equality-prefix order is flexible, (b) a range field
  // that is NOT an orderBy field matches any direction, (c) with no range
  // filter at all, reverse scan serves any direction. Unknown orderBy
  // direction never auto-matches.
  const orderFieldSet = new Set(Object.keys(sig.orderDirs));
  if ([...orderFieldSet].some((f) => !sig.orderDirs[f])) return 'DIR-UNKNOWN';
  const cands = indexes.filter((e) => e.group === group);
  const eqSet = (arr) => [...arr].sort().join('|');
  const hasRange = Object.keys(sig.rangeFields).length > 0;
  const suffix = sig.seq.slice(sig.eqF.length).map((f) => {
    if (!orderFieldSet.has(f)) return f; // range-only field: direction wildcard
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

function main() {
  const indexes = JSON.parse(readFileSync(INDEX_FILE, 'utf8')).indexes.map((e) => ({
    group: e.collectionGroup,
    fields: (e.fields || []).filter((f) => f.fieldPath !== '__name__').map((f) => `${f.fieldPath}:${normDir(f.order || f.direction)}`),
  }));
  const files = [...walk(join(ROOT, 'src', 'services')), ...walk(join(ROOT, 'src', 'hooks'))];
  const gaps = [];
  for (const file of files) {
    for (const m of enumerate(file)) {
      const key = `${m.file}#${m.method}`;
      const sig = requiredSig(m);
      if (sig.skip || sig.dynamic) continue;
      if (!m.collection) continue; // hooks/generic wrappers: covered via service analysis
      const hit = matchIndex(indexes, m.collection, sig);
      if (hit === 'DIR-UNKNOWN' || hit === null) {
        if (ALLOWLIST[key]) continue;
        gaps.push({ key, collection: m.collection, required: sig.seq, wheres: m.wheres, orderBys: m.orderBys, reason: hit === null ? 'NO-INDEX' : 'DIR-UNKNOWN' });
      }
    }
  }
  if (gaps.length) {
    console.error(`index check FAILED: ${gaps.length} query shape(s) without a usable composite index:`);
    for (const g of gaps) {
      console.error(` - [${g.reason}] ${g.collection} | ${(g.required || []).join(',')} <= ${g.key}`);
    }
    process.exit(1);
  }
  console.log(`index check OK: firestore.indexes.json covers all enumerated query shapes.`);
}

main();
