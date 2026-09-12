// Targeted test-data cleanup for the factory-erp Firestore backend.
//
// Deletes ONLY runner-generated test docs (TAG convention: every created
// record carries a UTnnnn/ITnnnn tag prefix in a known field). This is the
// quota-safe replacement for cleanup-firebase.cjs, which scans 500 unfiltered
// docs per collection (burning reads on live docs it never deletes).
//
// Protected (NEVER touched): users, roles, accounts, accounting_settings,
// fiscal_periods, settings, audit_logs, notifications, documents.
// account_balances is deleted wholesale: it is a denormalized cache that
// no report reads (reports derive from journal_entries).
//
// Usage:
//   node scripts/cleanup-test-data.mjs            # DRY RUN: enumerate + counts
//   node scripts/cleanup-test-data.mjs --execute  # enumerate + batch deletes
//   node scripts/cleanup-test-data.mjs --execute --only=products,journal_entries
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXEC = process.argv.includes('--execute');
const onlyArg = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1] || '';
const ONLY = new Set(onlyArg ? onlyArg.split(',').map((s) => s.trim()).filter(Boolean) : []);

const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
async function saToken() {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  })).toString('base64url');
  const s = crypto.createSign('RSA-SHA256');
  s.update(h + '.' + p);
  const assertion = h + '.' + p + '.' + s.sign(sa.private_key, 'base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }).then((r) => r.json());
  if (!t.access_token) throw new Error('TOKEN_FAIL ' + JSON.stringify(t).slice(0, 200));
  return t.access_token;
}

const token = await saToken();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)`;
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const docId = (d) => d.name.split('/').pop();
const sval = (doc, k) => doc.fields?.[k]?.stringValue ?? null;

async function runStructured(q) {
  const r = await fetch(`${base}/documents:runQuery`, { method: 'POST', headers: H, body: JSON.stringify({ structuredQuery: q }) });
  const j = await r.json().catch(() => null);
  const err = Array.isArray(j) ? j.find((x) => x && x.error)?.error : (j && j.error);
  if (err) throw new Error(`runQuery ${err.status}: ${String(err.message || '').slice(0, 160)}`);
  return (Array.isArray(j) ? j : []).filter((x) => x.document).map((x) => x.document);
}

const ge = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: v } } });
const le = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: v } } });
const eq = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { stringValue: v } } });
const and = (filters) => ({ compositeFilter: { op: 'AND', filters } });

// Prefix scan on ONE field for both TAG families. Single-field range: no
// composite index needed. Paginates past 500 with offset.
async function prefixDocs(coll, field, prefixes = ['IT', 'UT']) {
  const out = new Map();
  for (const p of prefixes) {
    let offset = 0;
    for (;;) {
      const docs = await runStructured({
        from: [{ collectionId: coll }],
        where: and([ge(field, p), le(field, p + '￿')]),
        limit: 500, offset: offset || undefined,
      });
      for (const d of docs) out.set(docId(d), d);
      if (docs.length < 500) break;
      offset += 500;
      console.log(`  (paginating ${coll}.${field} ${p}* @${offset})`);
    }
  }
  return out;
}

async function eqDocs(coll, field, value, limit = 500) {
  const out = new Map();
  let offset = 0;
  for (;;) {
    const docs = await runStructured({
      from: [{ collectionId: coll }],
      where: eq(field, value),
      limit: Math.min(500, limit - offset), offset: offset || undefined,
    });
    for (const d of docs) out.set(docId(d), d);
    if (docs.length < 500 || out.size >= limit) break;
    offset += 500;
  }
  return out;
}

async function inDocs(coll, field, ids) {
  const out = new Map();
  const uniq = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < uniq.length; i += 30) {
    const docs = await runStructured({
      from: [{ collectionId: coll }],
      where: { fieldFilter: { field: { fieldPath: field }, op: 'IN', value: { arrayValue: { values: uniq.slice(i, i + 30).map((v) => ({ stringValue: v })) } } } },
    });
    for (const d of docs) out.set(docId(d), d);
  }
  return out;
}

async function listDocs(coll, limit = 500) {
  const out = new Map();
  let pageToken;
  do {
    const u = `${base}/documents/${coll}?pageSize=${Math.min(500, limit - out.size)}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const r = await fetch(u, { headers: H }).then((x) => x.json());
    for (const d of r.documents || []) out.set(docId(d), d);
    pageToken = r.nextPageToken;
  } while (pageToken && out.size < limit);
  return out;
}

async function docById(coll, id) {
  const r = await fetch(`${base}/documents/${coll}/${id}`, { headers: H });
  if (r.status === 404) return null;
  const d = await r.json();
  return d && d.fields ? d : null;
}

// ---- collection plan -------------------------------------------------------
const testIds = new Set(); // every test doc id, for journal/movement linkage
const byColl = new Map();  // coll -> Map(id -> doc)
function add(coll, docs) {
  if (ONLY.size && !ONLY.has(coll)) return;
  if (!byColl.has(coll)) byColl.set(coll, new Map());
  const m = byColl.get(coll);
  for (const [id, d] of docs) {
    if (!m.has(id)) { m.set(id, d); testIds.add(id); }
  }
}
const idsOf = (m) => [...(m || new Map()).keys()];

console.log(`cleanup-test-data ${EXEC ? 'EXECUTE' : 'DRY-RUN'}${ONLY.size ? ' only=' + [...ONLY].join(',') : ''}`);

// A. direct TAG-prefix collections (canonical TAG field each)
const PREFIX_PLAN = [
  ['categories', 'name'], ['products', 'name'], ['suppliers', 'name'],
  ['customers', 'name'], ['warehouses', 'name'], ['locations', 'name'],
  ['purchase_requisitions', 'requestedBy'], ['supplier_invoices', 'supplierInvoiceNumber'],
  ['payments', 'counterpartyName'], ['customer_invoices', 'customerName'],
  ['stock_lots', 'lotNumber'], ['boms', 'name'], ['production_routings', 'name'],
  ['work_centers', 'name'], ['assets', 'assetTag'], ['spare_parts', 'name'],
  ['maintenance_work_orders', 'title'], ['quality_inspections', 'inspectorName'],
  ['ncrs', 'lotNumber'], ['mrp_planned_orders', 'productName'], ['mrp_results', 'productName'],
  // assets by NAME too: assetTag is auto-generated (AST-xxx, untagged) while
  // the name still carries the TAG.
  ['assets', 'name'],
];
for (const [coll, field] of PREFIX_PLAN) {
  const docs = await prefixDocs(coll, field);
  add(coll, docs);
  console.log(`${coll}.${field} IT*/UT*: ${docs.size}`);
}
// NCR/CAPA titles are TAG-led in module suites (e.g. 'UT0913 NCR'); their
// lotNumber/refs may be empty, so match titles too.
for (const coll of ['ncrs', 'capas']) {
  const docs = await prefixDocs(coll, 'title');
  const before = byColl.get(coll)?.size || 0;
  add(coll, docs);
  console.log(`${coll}.title IT*/UT*: ${docs.size} (new ${(byColl.get(coll)?.size || 0) - before})`);
}
// MRP plans from the pre-fix era have empty product linkage; their orderNumber
// format (PO-YYYYMMDD-NNN) is runner-exclusive, so match that prefix too.
{
  const docs = await prefixDocs('mrp_planned_orders', 'orderNumber', ['PO-20']);
  const ours = new Map([...docs].filter(([, d]) => /^PO-\d{8}-\d{3}$/.test(sval(d, 'orderNumber') || '')));
  const before = byColl.get('mrp_planned_orders')?.size || 0;
  add('mrp_planned_orders', ours);
  console.log(`mrp_planned_orders runner-format: ${ours.size} (new ${(byColl.get('mrp_planned_orders')?.size || 0) - before})`);
}

// B. MRP System requisitions (shared requestedBy; filter by planned-order notes)
{
  const docs = await eqDocs('purchase_requisitions', 'requestedBy', 'MRP System', 500);
  const ours = new Map([...docs].filter(([, d]) => /Planned order: PO-\d{8}-\d{3}/.test(sval(d, 'notes') || '')));
  add('purchase_requisitions', ours);
  console.log(`purchase_requisitions MRP System (test notes): ${ours.size}/${docs.size}`);
}

// C. mrp run ids from matched plans -> runs (doc fetch, few) + results by run
const mrpRunIds = new Set([...(byColl.get('mrp_planned_orders') || new Map()).values()].map((d) => sval(d, 'mrpRunId')).filter(Boolean));
for (const rid of mrpRunIds) {
  const d = await docById('mrp_runs', rid);
  if (d) add('mrp_runs', new Map([[rid, d]]));
}
console.log(`mrp_runs linked: ${byColl.get('mrp_runs')?.size || 0}`);
add('mrp_results', await inDocs('mrp_results', 'mrpRunId', [...mrpRunIds]));
console.log(`mrp_results by run: ${byColl.get('mrp_results')?.size || 0}`);

// D. chained collections (IN queries over collected ids)
const reqIds = idsOf(byColl.get('purchase_requisitions'));
const supIds = idsOf(byColl.get('suppliers'));
const custIds = idsOf(byColl.get('customers'));
const prodIds = idsOf(byColl.get('products'));
const bomIds = idsOf(byColl.get('boms'));
add('purchase_orders', await inDocs('purchase_orders', 'requisitionId', reqIds));
add('purchase_orders', await inDocs('purchase_orders', 'supplierId', supIds));
console.log(`purchase_orders by req/supplier: ${byColl.get('purchase_orders')?.size || 0}`);
const poIds = idsOf(byColl.get('purchase_orders'));
add('goods_receipts', await inDocs('goods_receipts', 'purchaseOrderId', poIds));
console.log(`goods_receipts by PO: ${byColl.get('goods_receipts')?.size || 0}`);
const grIds = idsOf(byColl.get('goods_receipts'));
add('quotations', await inDocs('quotations', 'customerId', custIds));
const quoteIds = idsOf(byColl.get('quotations'));
add('sales_orders', await inDocs('sales_orders', 'customerId', custIds));
add('sales_orders', await inDocs('sales_orders', 'quotationId', quoteIds));
console.log(`quotations/sales_orders: ${byColl.get('quotations')?.size || 0}/${byColl.get('sales_orders')?.size || 0}`);
const soIds = idsOf(byColl.get('sales_orders'));
add('deliveries', await inDocs('deliveries', 'salesOrderId', soIds));
const delIds = idsOf(byColl.get('deliveries'));
add('customer_invoices', await inDocs('customer_invoices', 'deliveryId', delIds));
add('production_orders', await inDocs('production_orders', 'bomId', bomIds));
add('production_orders', await inDocs('production_orders', 'productId', prodIds));
const orderIds = idsOf(byColl.get('production_orders'));
console.log(`production_orders: ${orderIds.length}`);
add('ncrs', await inDocs('ncrs', 'goodsReceiptId', grIds));
add('ncrs', await inDocs('ncrs', 'productionOrderId', orderIds));
const ncrIds = idsOf(byColl.get('ncrs'));
console.log(`ncrs total: ${ncrIds.length}`);
add('capas', await inDocs('capas', 'ncrId', ncrIds));
const woIds = idsOf(byColl.get('maintenance_work_orders'));
add('spare_part_usage', await inDocs('spare_part_usage', 'workOrderId', woIds));
add('stock_levels', await inDocs('stock_levels', 'productId', prodIds));
const whIds = idsOf(byColl.get('warehouses'));
add('stock_transfers', await inDocs('stock_transfers', 'sourceWarehouseId', whIds));
add('stock_transfers', await inDocs('stock_transfers', 'destinationWarehouseId', whIds));
const lotNums = [...new Set([...(byColl.get('stock_lots') || new Map()).values()].map((d) => sval(d, 'lotNumber')).filter(Boolean))];
add('serial_numbers', await inDocs('serial_numbers', 'lotNumber', lotNums));
console.log(`capas/usage/levels/transfers/serials: ${byColl.get('capas')?.size || 0}/${byColl.get('spare_part_usage')?.size || 0}/${byColl.get('stock_levels')?.size || 0}/${byColl.get('stock_transfers')?.size || 0}/${byColl.get('serial_numbers')?.size || 0}`);

// linkage pass: journals + movements over EVERYTHING collected so far
const allIds = [...testIds];
add('journal_entries', await inDocs('journal_entries', 'sourceDocumentId', allIds));
add('stock_movements', await inDocs('stock_movements', 'referenceId', allIds));
console.log(`journal_entries/stock_movements: ${byColl.get('journal_entries')?.size || 0}/${byColl.get('stock_movements')?.size || 0}`);

// E. PROBE-001 leftovers (explicit, untagged)
{
  const probes = await eqDocs('production_orders', 'orderNumber', 'PROBE-001', 10);
  add('production_orders', probes);
  const pid = idsOf(probes);
  if (pid.length) {
    add('journal_entries', await inDocs('journal_entries', 'sourceDocumentId', pid));
    add('stock_movements', await inDocs('stock_movements', 'referenceId', pid));
  }
  console.log(`PROBE-001 orders: ${pid.length}`);
}

// F. depreciation runs (small collection; local line filter by TAG assetTag)
{
  const runs = await listDocs('depreciation_runs', 200);
  const ours = new Map([...runs].filter(([, d]) => {
    const lines = d.fields?.lines?.arrayValue?.values || [];
    return lines.some((l) => /^(IT|UT)/.test(l.mapValue?.fields?.assetTag?.stringValue || ''));
  }));
  add('depreciation_runs', ours);
  const jeIds = [...ours.values()].map((d) => sval(d, 'journalEntryId')).filter(Boolean);
  if (jeIds.length) {
    for (const jid of jeIds) {
      const d = await docById('journal_entries', jid);
      if (d) add('journal_entries', new Map([[jid, d]]));
    }
  }
  console.log(`depreciation_runs: ${ours.size}/${runs.size}`);
}

// G. account_balances: derived cache, no report reads it — drop all
{
  const bals = await listDocs('account_balances', 1000);
  add('account_balances', bals);
  console.log(`account_balances (all, cache): ${bals.size}`);
}

// ---- summary + delete ------------------------------------------------------
let total = 0;
for (const [coll, m] of byColl) total += m.size;
console.log(`\nTOTAL matched: ${total} docs in ${byColl.size} collections`);
if (!EXEC) {
  console.log('DRY-RUN: re-run with --execute to delete.');
  process.exit(0);
}
if (total > 9000) {
  console.error(`ABORT: ${total} deletes exceed the 9000 safety cap. Narrow with --only.`);
  process.exit(1);
}
let deleted = 0, failed = 0;
for (const [coll, m] of byColl) {
  // batchWrite delete names are resource PATHS, not URLs.
  const names = [...m.keys()].map((id) => `projects/${sa.project_id}/databases/(default)/documents/${coll}/${id}`);
  for (let i = 0; i < names.length; i += 500) {
    const writes = names.slice(i, i + 500).map((name) => ({ delete: name }));
    const r = await fetch(`${base}/documents:batchWrite`, { method: 'POST', headers: H, body: JSON.stringify({ writes }) });
    if (!r.ok) {
      console.error(`  batchWrite ${coll} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
      failed += writes.length;
      continue;
    }
    deleted += writes.length;
  }
  console.log(`deleted ${m.size} from ${coll}`);
}
console.log(`\nDELETED ${deleted}, FAILED ${failed}`);
