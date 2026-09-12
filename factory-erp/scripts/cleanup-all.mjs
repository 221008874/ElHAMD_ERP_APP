// Full app-data wipe. Deletes EVERYTHING except the seeds required to run:
//   KEEP: accounts (chart), users/{owner only}, roles, accounting_settings,
//         fiscal_periods, settings, document_counters.
//   WIPE: all master data, transactions, journals, movements, quality,
//         assets, MRP, sales/procurement chains, balances cache, audit_logs,
//         notifications, documents. The approver test user is deleted too
//         (the runner re-bootstraps it on next run).
//
// Usage: node scripts/cleanup-all.mjs            # DRY RUN (counts only)
//        node scripts/cleanup-all.mjs --execute   # delete
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXEC = process.argv.includes('--execute');

const OWNER_UID = 'CRfdtRcyikTOpC9hYPjT37qjejj1';
const OWNER_EMAIL = 'ElhamdOwner@gmail.com';
// The approver's Firebase Auth account survives a Firestore wipe, so its doc
// must survive too — otherwise /api/users/create collides on re-bootstrap
// and the runner's second actor breaks. The runner recreates it if absent,
// but preserving it is cheaper and safer.
const APPROVER_UID = 'WETCryBprOdcKUdrV6kr58pACbQ2';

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

// Small collections first; audit_logs LAST (biggest, least important).
const WIPE_COLLS = [
  'categories', 'products', 'suppliers', 'customers', 'warehouses', 'locations',
  'purchase_requisitions', 'purchase_orders', 'goods_receipts',
  'supplier_invoices', 'customer_invoices', 'payments',
  'quotations', 'sales_orders', 'deliveries',
  'production_orders', 'production_routings', 'boms', 'work_centers',
  'mrp_runs', 'mrp_planned_orders', 'mrp_results',
  'quality_inspections', 'ncrs', 'capas',
  'assets', 'spare_parts', 'spare_part_usage', 'maintenance_work_orders',
  'maintenance_plans', 'depreciation_runs',
  'stock_levels', 'stock_movements', 'stock_lots', 'stock_transfers',
  'serial_numbers', 'warehouse_zones', 'warehouse_bins',
  'journal_entries', 'account_balances',
  'notifications', 'documents',
  'audit_logs',
];

async function listAll(coll, limit = 20000) {
  const out = new Map();
  let pageToken;
  do {
    const u = `${base}/documents/${coll}?pageSize=${Math.min(1000, limit - out.size)}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const r = await fetch(u, { headers: H }).then((x) => x.json());
    if (r.error) throw new Error(`${coll} list: ${r.error.status} ${String(r.error.message || '').slice(0, 120)}`);
    for (const d of r.documents || []) out.set(docId(d), d);
    pageToken = r.nextPageToken;
  } while (pageToken && out.size < limit);
  return out;
}

console.log(`cleanup-all ${EXEC ? 'EXECUTE' : 'DRY-RUN'}`);
const byColl = new Map();
for (const coll of WIPE_COLLS) {
  const docs = await listAll(coll);
  byColl.set(coll, docs);
  console.log(`${coll}: ${docs.size}`);
}
// users: everything except the owner + approver (Auth accounts persist)
{
  const users = await listAll('users');
  const victims = new Map([...users].filter(([id, d]) =>
    id !== OWNER_UID && id !== APPROVER_UID && d.fields?.email?.stringValue !== OWNER_EMAIL));
  const kept = [...users.keys()].filter((id) => !victims.has(id));
  byColl.set('users', victims);
  console.log(`users: ${victims.size} to delete, kept [${kept.join(', ')}]`);
}

let total = 0;
for (const [, m] of byColl) total += m.size;
console.log(`\nTOTAL matched: ${total} docs`);
if (!EXEC) { console.log('DRY-RUN: re-run with --execute to delete.'); process.exit(0); }
if (total > 20000) { console.error('ABORT: exceeds 20000 cap'); process.exit(1); }
let deleted = 0, failed = 0;
for (const [coll, m] of byColl) {
  if (!m.size) continue;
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
