// Demo-data wipe: removes ALL docs from demo master collections + every
// dependent, keeping ONLY seeds (users, roles, accounts, accounting_settings,
// fiscal_periods, settings, document_counters) and audit history.
//
// Demo master (wiped whole): categories, products, suppliers, customers,
// warehouses, locations, purchase_requisitions, purchase_orders.
// Dependents (chained by id): quotations, sales_orders, deliveries,
// goods_receipts, supplier_invoices, customer_invoices, payments,
// production_orders, stock_levels, stock_movements, journal_entries,
// quality_inspections, ncrs, stock_lots.
// Plus: ALL depreciation journal entries (test-era; their runs are gone).
//
// Usage: node scripts/cleanup-demo-data.mjs            # DRY RUN
//        node scripts/cleanup-demo-data.mjs --execute   # delete
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXEC = process.argv.includes('--execute');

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
  if (!t.access_token) throw new Error('TOKEN_FAIL');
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
const eq = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { stringValue: v } } });
async function eqDocs(coll, field, value, limit = 500) {
  const out = new Map();
  let offset = 0;
  for (;;) {
    const docs = await runStructured({ from: [{ collectionId: coll }], where: eq(field, value), limit: Math.min(500, limit - offset), offset: offset || undefined });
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

const byColl = new Map();
const testIds = new Set();
function add(coll, docs) {
  if (!byColl.has(coll)) byColl.set(coll, new Map());
  const m = byColl.get(coll);
  for (const [id, d] of docs) {
    if (!m.has(id)) { m.set(id, d); testIds.add(id); }
  }
}
const idsOf = (m) => [...(m || new Map()).keys()];
const labelOf = (d) => sval(d, 'name') || sval(d, 'email') || sval(d, 'title') || sval(d, 'code') || sval(d, 'orderNumber') || sval(d, 'prNumber') || sval(d, 'poNumber') || '';

console.log(`cleanup-demo-data ${EXEC ? 'EXECUTE' : 'DRY-RUN'}`);
// A. whole demo-master collections
for (const coll of ['categories', 'products', 'suppliers', 'customers', 'warehouses', 'locations', 'purchase_requisitions', 'purchase_orders']) {
  const docs = await listDocs(coll, 1000);
  add(coll, docs);
  const sample = [...docs.values()].slice(0, 3).map(labelOf).join(' | ');
  console.log(`${coll}: ${docs.size} [${sample.slice(0, 90)}]`);
}
const supIds = idsOf(byColl.get('suppliers'));
const custIds = idsOf(byColl.get('customers'));
const prodIds = idsOf(byColl.get('products'));
const reqIds = idsOf(byColl.get('purchase_requisitions'));
const poIds = idsOf(byColl.get('purchase_orders'));
// B. dependents
add('quotations', await inDocs('quotations', 'customerId', custIds));
add('sales_orders', await inDocs('sales_orders', 'customerId', custIds));
const quoteIds = idsOf(byColl.get('quotations'));
add('sales_orders', await inDocs('sales_orders', 'quotationId', quoteIds));
const soIds = idsOf(byColl.get('sales_orders'));
add('deliveries', await inDocs('deliveries', 'salesOrderId', soIds));
const delIds = idsOf(byColl.get('deliveries'));
add('goods_receipts', await inDocs('goods_receipts', 'purchaseOrderId', poIds));
add('supplier_invoices', await inDocs('supplier_invoices', 'supplierId', supIds));
add('customer_invoices', await inDocs('customer_invoices', 'customerId', custIds));
add('customer_invoices', await inDocs('customer_invoices', 'deliveryId', delIds));
add('payments', await inDocs('payments', 'counterpartyId', [...supIds, ...custIds]));
add('production_orders', await inDocs('production_orders', 'productId', prodIds));
add('stock_levels', await inDocs('stock_levels', 'productId', prodIds));
add('quality_inspections', await inDocs('quality_inspections', 'productId', prodIds));
console.log(`dependents: quotes=${byColl.get('quotations')?.size || 0} so=${soIds.length} del=${delIds.length} gr=${byColl.get('goods_receipts')?.size || 0} sinv=${byColl.get('supplier_invoices')?.size || 0} cinv=${byColl.get('customer_invoices')?.size || 0} pay=${byColl.get('payments')?.size || 0} prodOrders=${byColl.get('production_orders')?.size || 0} levels=${byColl.get('stock_levels')?.size || 0} insp=${byColl.get('quality_inspections')?.size || 0}`);
// C. linkage: journals + movements over everything
add('journal_entries', await inDocs('journal_entries', 'sourceDocumentId', [...testIds]));
add('stock_movements', await inDocs('stock_movements', 'referenceId', [...testIds]));
console.log(`journals/movements: ${byColl.get('journal_entries')?.size || 0}/${byColl.get('stock_movements')?.size || 0}`);
// D. ALL depreciation journal entries (test-era runs are gone; format DR-*)
{
  const docs = await eqDocs('journal_entries', 'sourceDocumentType', 'depreciation', 2000);
  const before = byColl.get('journal_entries')?.size || 0;
  add('journal_entries', docs);
  console.log(`depreciation JEs: ${docs.size} (new ${(byColl.get('journal_entries')?.size || 0) - before})`);
}

let total = 0;
for (const [, m] of byColl) total += m.size;
console.log(`\nTOTAL matched: ${total} docs in ${byColl.size} collections`);
if (!EXEC) { console.log('DRY-RUN: re-run with --execute to delete.'); process.exit(0); }
if (total > 9000) { console.error(`ABORT: exceeds 9000 cap`); process.exit(1); }
let deleted = 0, failed = 0;
for (const [coll, m] of byColl) {
  const names = [...m.keys()].map((id) => `projects/${sa.project_id}/databases/(default)/documents/${coll}/${id}`);
  for (let i = 0; i < names.length; i += 500) {
    const writes = names.slice(i, i + 500).map((name) => ({ delete: name }));
    const r = await fetch(`${base}/documents:batchWrite`, { method: 'POST', headers: H, body: JSON.stringify({ writes }) });
    if (!r.ok) { console.error(`  batchWrite ${coll} HTTP ${r.status}`); failed += writes.length; continue; }
    deleted += writes.length;
  }
  console.log(`deleted ${m.size} from ${coll}`);
}
console.log(`\nDELETED ${deleted}, FAILED ${failed}`);
