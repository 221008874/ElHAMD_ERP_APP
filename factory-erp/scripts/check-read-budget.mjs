/**
 * Read-budget regression guard.
 *
 * The project runs on the Firebase Spark plan: 50K document reads per day. A
 * single unbounded full-collection read on a hot page can burn a day's budget,
 * so an unbounded read on a user-facing path is a production incident, not a
 * style issue. This guard locks the read-budget HIGH tranche in place:
 *
 *  H3  mailbox reads are bounded/count-aggregated, never a full download
 *  H4  the reports page uses paginated list APIs, never `getAll()`
 *  H5  the documents page uses bounded, permission-gated lookups
 *  H6  the dashboard KPI path does not double-scan stock levels or N+1 products
 *  H7  no per-parent query inside a for-loop (the 200-round-trip shape)
 *  M8  bulk notification writes go through an atomic batch
 *  M9  form-default lookups fetch a single row, not a page of 200/500
 *  M12 the category picker read is bounded, capped, and on a query shape the
 *      deployed indexes actually serve
 *  M13 the product form's category field is fed by a searchable, dialog-scoped
 *      picker read that reports a failed read
 *
 * Complements scripts/check-indexes.mjs (that one proves the composite indexes
 * exist; this one proves the queries are bounded) and
 * scripts/probe-kpi-queries.mjs (that one runs the real shapes against the
 * live/emulated backend to prove the indexes actually serve them).
 *
 * Usage: node scripts/check-read-budget.mjs [rootDir] (exit 1 on any violation).
 * `rootDir` defaults to the repository this script lives in; the guard's own
 * test suite passes a sandbox root so it can prove the rules actually bite.
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = process.argv[2]
  ? process.argv[2]
  : join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Each rule: files it governs, patterns that must not appear, and a reason.
 * `forbidden` are regexes matched against the file body.
 */
const RULES = [
  {
    id: 'H3',
    what: 'notification mailbox reads are bounded / count-aggregated',
    files: ['src/services/NotificationService.ts'],
    forbidden: [
      { re: /\.query\(\s*\{[^}]*orderByField:\s*'createdAt'/, why: 'mailbox read through the unpaginated query() path' },
    ],
    required: [
      { re: /queryPaginated\(\{/, why: 'the mailbox must be read through the paginated primitive' },
      { re: /limitCount:\s*options\.limitCount\s*\?\?\s*NOTIFICATION_PAGE_SIZE/, why: 'paginated mailbox read must default to a bounded page size' },
      { re: /this\.count\(/, why: 'unread badge must be a count aggregation, not a download' },
    ],
  },
  {
    id: 'H4',
    what: 'the reports page uses bounded/paginated list APIs',
    files: ['src/modules/reports/pages/ReportsPage.tsx'],
    forbidden: [
      { re: /\.getAll\(\)/, why: 'unbounded full-collection read on the reports page' },
      { re: /\.slice\(0,\s*\d+\)/, why: 'browser-side truncation of a full download instead of a bounded query' },
    ],
    required: [
      { re: /listStockLevels\(/, why: 'stock tab must use the paginated stock-level list' },
      { re: /listProductionOrders\(/, why: 'production tab must use the paginated order list' },
      { re: /listInspectionsPage\(/, why: 'inspections tab must use the paginated inspections list' },
      { re: /listNcrsPage\(/, why: 'NCR tab must use the paginated NCR list' },
      { re: /listPurchaseOrders\(/, why: 'procurement tab must use the paginated PO list' },
      { re: /query\.error/, why: 'each tab must surface its own error instead of rendering an empty page' },
      { re: /hasPermission\(/, why: 'tabs must be gated by the domain read permission' },
    ],
  },
  {
    id: 'H5',
    what: 'the documents page uses bounded, permission-aware lookups',
    files: ['src/modules/documents/pages/DocumentsPage.tsx'],
    forbidden: [
      { re: /pageSize:\s*(200|300|400|500)/, why: 'unbounded-ish reference list loaded just to fill a dropdown' },
      { re: /useSalesOrders\(\)/, why: 'useSalesOrders() is a full sales_orders download' },
    ],
    required: [
      { re: /useSalesOrderList\(/, why: 'sales-order picker must use the paginated list hook' },
      { re: /hasPermission\('products:read'\)/, why: 'reference lookups must be gated on the domain read permission' },
      { re: /PICKER_PAGE_SIZE/, why: 'picker must use an explicit small page size' },
      { re: /useQueries\(/, why: 'row labels must be resolved per referenced document, not by loading every entity' },
    ],
  },
  {
    id: 'H6',
    what: 'the dashboard KPI path scans stock levels once and fetches products once',
    files: ['src/services/InventoryService.ts'],
    forbidden: [
      { re: /async getStockSummary\(\)[\s\S]*?await this\.getDueCycleCounts\(\)/, why: 'getStockSummary must share its level read with the cycle-count math instead of re-reading it' },
      { re: /products\.getById\(pid\)/, why: 'N+1 product lookup inside the cycle-count path' },
    ],
    required: [
      { re: /this\.stockLevels\.count\(\[\s*where\('quantity',\s*'<',\s*0\)\s*\]\)/, why: 'negative stock must come from a count aggregation' },
      { re: /limitCount:\s*InventoryService\.ABC_CLASS_FETCH_LIMIT/, why: 'ABC classes must come from one bounded product page' },
    ],
  },
  {
    id: 'H7',
    what: 'commitment / scorecard reads are chunked, not one query per parent',
    files: ['src/services/CommitmentReportService.ts', 'src/services/SupplierScorecardService.ts'],
    forbidden: [
      { re: /this\.ncrs\.getAll\(\)/, why: 'full-collection NCR download' },
    ],
    required: [
      { re: /IN_CHUNK\s*=\s*30/, why: '`in` queries must be chunked at the Firestore limit' },
      { re: /Promise\.all\(/, why: 'chunks must be issued in parallel, not awaited one at a time' },
    ],
    noQueryInLoop: true,
  },
  {
    id: 'M8',
    what: 'bulk notification writes are batched and report partial failure',
    files: ['src/services/NotificationService.ts'],
    forbidden: [
      { re: /Promise\.all\(\s*unread\.map\([\s\S]{0,160}?this\.update\(/, why: 'one unbatched write per notification' },
    ],
    required: [
      { re: /runBusinessBatch\(/, why: 'mark-all must go through an atomic batch' },
      { re: /failedCount/, why: 'partial failure must be reported, not swallowed' },
    ],
  },
  {
    id: 'M9',
    what: 'form defaults read a single row per reference list',
    files: ['src/services/SmartDefaultsService.ts'],
    forbidden: [
      { re: /pageSize:\s*(50|100|200|300|500)/, why: 'form defaults must not download a page of reference rows' },
    ],
    required: [
      { re: /pageSize:\s*1\b/, why: 'defaults must read exactly one row' },
      { re: /hasPermission\(/, why: 'defaults must be skipped when the domain is unreadable' },
    ],
  },
  {
    id: 'M10',
    what: 'the cost-centre dropdown reads one bounded page, on a shape that needs no composite',
    files: ['src/services/CostCenterService.ts'],
    forbidden: [
      { re: /\.getAll\(\)/, why: 'unbounded full-collection read behind a dropdown' },
      { re: /\.slice\(0,\s*params\.pageSize\)/, why: 'browser-side truncation of a full download instead of a bounded query' },
      {
        re: /where\('isActive'/,
        why: "the cost-centre read must not add the isActive equality: cost_centers has NO deployed composite at all (not even the declared (isActive,name)), so the read failed and every cost-centre dropdown came back empty",
      },
      { re: /where\('deletedAt'/, why: 'a deletedAt equality plus orderBy(name) needs a cost_centers(deletedAt,name) composite, which is not deployed; the picker must stay on the single-field name query' },
    ],
    required: [
      { re: /referencePickerLimit\(/, why: 'the read must be capped whatever limit a caller passes' },
      { re: /orderByField: 'name'/, why: 'the picker must keep its alphabetical order' },
      { re: /isSelectableReference/, why: 'deactivated rows must be dropped from the offered options in the browser, not by a server filter' },
      { re: /hasMore: page\.hasMore/, why: 'a truncated page must be reported, never presented as the whole list' },
    ],
  },
  {
    id: 'M11b',
    what: 'the cost-centre hook stays a thin, debounced wrapper over the service picker read',
    files: ['src/hooks/useCostCenters.ts'],
    forbidden: [
      { re: /costCenterService\.getAll\(\)/, why: 'unbounded full-collection read behind a dropdown' },
      { re: /costCenterService\.query\(/, why: 'the hook must not re-declare the read shape; CostCenterService.listForPicker owns it' },
    ],
    required: [
      { re: /costCenterService\.listForPicker\(\{/, why: 'the hook must ride the service picker read, so the index shape has exactly one declaration' },
      { re: /useDebouncedValue\(/, why: 'the picker search must be debounced like every other reference picker' },
      { re: /COST_CENTER_PAGE_SIZE = REFERENCE_PICKER_MAX_LIMIT/, why: 'the cap must be the one shared constant, not a per-hook number' },
    ],
  },
  {
    id: 'M12',
    what: 'every master-data reference picker read stays on the deployed (deletedAt, name) shape',
    files: ['src/services/MasterDataService.ts', 'src/services/ProductsService.ts'],
    forbidden: [
      {
        re: /where\('isActive'/,
        why: "a picker read must not add the isActive equality: it needs the (isActive, deletedAt, name) composite, which the deployed project does not have, so the whole dropdown comes back empty",
      },
    ],
    required: [
      { re: /where\('deletedAt', '==', null\)/, why: 'the picker read must keep the deletedAt equality the deployed (deletedAt, name) composite serves' },
      { re: /orderByField: 'name'/, why: 'the picker read must keep the orderBy the deployed (deletedAt, name) indexes serve' },
      { re: /isSelectableReference/, why: 'deactivated rows must be dropped from the offered options in the browser, not by a server filter' },
    ],
  },
  {
    id: 'M15',
    what: 'the employee (user) picker stays on the deployed users(deletedAt, displayName) shape',
    files: ['src/services/UsersService.ts'],
    forbidden: [
      {
        re: /where\('isActive'/,
        why: "the employee picker must not add the isActive equality: it needs users(isActive, deletedAt, displayName), which is declared but never deployed, so every employee dropdown came back empty",
      },
    ],
    required: [
      { re: /super\.listActive\(/, why: 'the active read must ride the base listActive, i.e. the deployed deletedAt+displayName shape' },
      { re: /isSelectableReference/, why: 'deactivated staff must be dropped in the browser, not by a server filter' },
      { re: /row\.deletedAt == null/, why: 'the firebaseUid lookup must test deletedAt in the browser: firebaseUid+deletedAt+orderBy(displayName) is not deployed' },
    ],
  },
  {
    id: 'M12b',
    what: 'the category picker is fed by the shared master-data picker read, not a second pattern',
    files: ['src/services/CategoriesService.ts'],
    forbidden: [
      { re: /async listForPicker/, why: 'the category picker must reuse MasterDataService.listForPicker instead of re-declaring the read' },
      { re: /where\(/, why: 'no query shape of its own: the category picker inherits the deployed (deletedAt, name) shape' },
    ],
    required: [
      { re: /extends MasterDataService<Category>/, why: 'the category picker must inherit the shared, deployed-shape picker read' },
      { re: /CATEGORY_PICKER_MAX_LIMIT = REFERENCE_PICKER_MAX_LIMIT/, why: 'the cap must be the one shared constant, not a per-service number' },
    ],
  },
  {
    id: 'M14',
    what: 'the shared picker semantics have exactly one declaration',
    files: ['src/services/referencePicker.ts'],
    forbidden: [
      { re: /where\('isActive'/, why: 'isActive is a browser-side drop, never a server filter' },
    ],
    required: [
      { re: /export function isSelectableReference/, why: 'the selectable-row rule must be declared once' },
      { re: /candidate\.isActive !== false/, why: 'a row that never had isActive must stay selectable' },
      { re: /REFERENCE_PICKER_MAX_LIMIT = 200/, why: 'the picker cap must be one constant, not per-service numbers' },
    ],
  },
  {
    id: 'M11',
    what: 'the document chain resolves every reverse link with a targeted query',
    files: ['src/services/DocumentChainService.ts'],
    forbidden: [
      { re: /\.getAll\(/, why: 'a chain edge may not be resolved by downloading a whole collection' },
      { re: /getAll\(type: DocumentChainType\)/, why: 'the chain data source may not expose a whole-collection read at all' },
    ],
    required: [
      { re: /DocumentChainReadError/, why: 'a failed read must be reported, never presented as an empty chain' },
      { re: /restrictedTypes/, why: 'the chain must report what the caller is not allowed to read' },
    ],
  },
  {
    id: 'M13',
    what: "the product form's category field is fed by a searchable, dialog-scoped picker read",
    files: ['src/modules/master-data/pages/ProductsPage.tsx'],
    forbidden: [
      { re: /useCategoryList\(/, why: 'a fixed un-searchable list page cannot offer a category that is not on it' },
      { re: /pageSize:\s*(500|1000)/, why: 'an unbounded-ish reference list loaded just to fill a dropdown' },
    ],
    required: [
      { re: /useCategoryOptions\(/, why: 'the category field must be fed by the searchable picker hook' },
      { re: /onSearchChange=/, why: "the picker's own search box must reach the list hook, or a category off the loaded page is unreachable" },
      { re: /enabled: formOpen/, why: 'the picker read must be scoped to the open dialog, not every page view' },
      { re: /categoryOptionsError && \(/, why: 'a failed category read must be reported, not rendered as an empty dropdown' },
    ],
  },
];

/**
 * Brace-aware check that no Firestore read is awaited directly inside a
 * `for` / `for..of` loop body in the files that used to do exactly that
 * (one round trip per parent document). Restricted to the H7 files on purpose:
 * a sequential loop is a smell, but rewriting every service in the codebase is
 * not this tranche's job, and flagging unrelated code would make the guard
 * noise people learn to ignore.
 */
function loopBodiesWithAwaitedQuery(src) {
  const hits = [];
  const forRe = /\bfor\s*(?:await\s+)?\(/g;
  let m;
  while ((m = forRe.exec(src)) !== null) {
    let i = m.index + m[0].length;
    let depth = 1;
    while (i < src.length && depth > 0) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')') depth--;
      i++;
    }
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] !== '{') continue;
    const bodyStart = i;
    let braceDepth = 0;
    for (; i < src.length; i++) {
      if (src[i] === '{') braceDepth++;
      else if (src[i] === '}') {
        braceDepth--;
        if (braceDepth === 0) break;
      }
    }
    const body = src.slice(bodyStart, i + 1);
    // Split the body into statements and flag only statements that await a read
    // DIRECTLY. A statement that fans out with Promise.all(...map(...)) is the
    // fix, not the disease: it issues N queries in one round trip.
    const serial = body
      .split(';')
      .filter((stmt) => /(^|[^.])await\b/.test(stmt) || /\bawait\b/.test(stmt))
      .filter((stmt) => !/Promise\.(all|allSettled|any|race)\s*\(/.test(stmt))
      .filter((stmt) => /\.(query|queryPaginated|getAll|getById|count)\s*\(/.test(stmt));
    if (serial.length) {
      hits.push({ offset: m.index, sample: serial[0].trim().slice(0, 120).replace(/\s+/g, ' ') });
    }
  }
  return hits;
}

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const violations = [];

for (const rule of RULES) {
  for (const rel of rule.files) {
    const abs = join(ROOT, rel);
    let raw;
    try {
      raw = readFileSync(abs, 'utf8');
    } catch {
      violations.push(`[${rule.id}] ${rel} — file not found (guard is stale)`);
      continue;
    }
    const src = stripComments(raw);
    for (const { re, why } of rule.forbidden) {
      if (re.test(src)) violations.push(`[${rule.id}] ${rel} — ${why}`);
    }
    for (const { re, why } of rule.required) {
      if (!re.test(src)) violations.push(`[${rule.id}] ${rel} — missing: ${why}`);
    }
    if (rule.noQueryInLoop) {
      for (const hit of loopBodiesWithAwaitedQuery(src)) {
        violations.push(`[${rule.id}] ${rel} — a query is awaited directly in a for-loop body (one round trip per iteration): ${hit.sample}`);
      }
    }
  }
}

if (violations.length) {
  console.error(`read-budget check FAILED: ${violations.length} violation(s):`);
  for (const v of violations) console.error(` - ${v}`);
  process.exit(1);
}
console.log(`read-budget check OK: ${RULES.length} budget rule(s) + the per-iteration-query rule hold across src/services and the governed pages.`);
