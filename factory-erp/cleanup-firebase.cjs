const fs = require('fs');
const crypto = require('crypto');
const sa = JSON.parse(fs.readFileSync('scripts/service-account.json', 'utf8'));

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
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  }).then((r) => r.json());
  return t.access_token;
}

const s = (v) => (v && (v.stringValue ?? v.integerValue ?? v.doubleValue ?? v.booleanValue));

function isTestDoc(doc) {
  // TAG convention is UTnnnn / ITnnnn (any affixes: N-suffix, Q-LOT, emails).
  // Match the marker WITH its 4 digits — a bare 'UT' substring also hits
  // random Firestore auto-IDs (e.g. 'kUT9...', ~0.5% of docs), deleting live
  // production docs, while UT+4-digits in a random ID is ~1e-10 (negligible).
  const TAG_RE = /(UT|IT)\d{4}|uitest|approver@/i;
  const fields = doc.fields || {};
  for (const v of Object.values(fields)) {
    const str = v.stringValue ?? '';
    if (!str) continue;
    if (TAG_RE.test(str)) return true;
    if (str.includes('Approver')) return true;
  }
  // document id: same TAG rule (auto-IDs collide with bare 'UT').
  if (doc.name && /(UT|IT)\d{4}/.test(doc.name)) return true;
  return false;
}

async function deleteCollection(collectionId) {
  const token = await saToken();
  
  const q = {
    structuredQuery: {
      from: [{ collectionId }],
      limit: 500,
    },
  };
  
  const r = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(q) }
  ).then((r) => r.json());
  
  const docs = r.filter((x) => x.document).map((d) => d.document);
  if (docs.length === 0) return 0;
  
  const testDocs = docs.filter(isTestDoc);
  if (testDocs.length === 0) return 0;
  console.log(`  -> ${testDocs.length}/${docs.length} are test docs in ${collectionId}`);
  
  for (let i = 0; i < testDocs.length; i += 500) {
    const batch = testDocs.slice(i, i + 500);
    const writes = batch.map((d) => ({ delete: d.name }));
    await fetch(
      `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:batchWrite`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ writes }) }
    );
  }
  
  return testDocs.length;
}

async function main() {
  console.log('Starting Firebase cleanup...');
  
  const collections = [
    'users',
    'roles',
    'products',
    'suppliers',
    'customers',
    'warehouses',
    'locations',
    'categories',
    'stock_transfers',
    'stock_levels',
    'stock_movements',
    'stock_lots',
    'serial_numbers',
    'warehouse_zones',
    'warehouse_bins',
    'purchase_requisitions',
    'purchase_orders',
    'goods_receipts',
    'supplier_invoices',
    'customer_invoices',
    'payments',
    'journal_entries',
    'production_orders',
    'boms',
    'production_routings',
    'work_centers',
    'depreciation_runs',
    'maintenance_plans',
    'maintenance_work_orders',
    'spare_parts',
    'assets',
    'quotations',
    'sales_orders',
    'deliveries',
    'quality_inspections',
    'ncrs',
    'capas',
    'production_orders',
    'boms',
    'production_routings',
    'work_centers',
    'depreciation_runs',
    'maintenance_plans',
    'maintenance_work_orders',
    'spare_parts',
    'assets',
    'quotations',
    'sales_orders',
    'deliveries',
    'quality_inspections',
    'ncrs',
    'capas',
    'production_orders',
    'boms',
    'production_routings',
    'work_centers',
    'depreciation_runs',
    'maintenance_plans',
    'maintenance_work_orders',
    'spare_parts',
    'assets',
    'quotations',
    'sales_orders',
    'deliveries',
    'quality_inspections',
    'ncrs',
    'capas',
    'production_orders',
    'boms',
    'production_routings',
    'work_centers',
    'depreciation_runs',
    'maintenance_plans',
    'maintenance_work_orders',
    'spare_parts',
    'assets',
    'quotations',
    'sales_orders',
    'deliveries',
    'quality_inspections',
    'ncrs',
    'capas',
    'fiscal_periods',
    'accounts',
    'journal_entries',
    'account_balances',
    'audit_logs',
    'notifications',
    'documents',
    'settings',
    'users',
    'roles',
    'products',
    'suppliers',
    'customers',
    'warehouses',
    'locations',
    'categories',
  ];
  
  // Deduplicate
  const uniqueCollections = [...new Set(collections)];
  
  let totalDeleted = 0;
  for (const coll of uniqueCollections) {
    try {
      const deleted = await deleteCollection(coll);
      if (deleted > 0) {
        console.log(`Deleted ${deleted} docs from ${coll}`);
        totalDeleted += deleted;
      }
    } catch (e) {
      console.log(`Error cleaning ${coll}: ${e.message}`);
    }
  }
  
  console.log(`Total deleted: ${totalDeleted}`);
  console.log('Cleanup complete!');
}

main().catch(e => { console.error('ERR', e.message); process.exit(1); });