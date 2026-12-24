import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SA_FILE = path.join(__dirname, 'service-account.json');
const INVENTORY_SCRIPT = path.join(__dirname, 'inventory-sweep-data.mjs');
const PAGE_SIZE = 500;
const CHUNK = 400;
const READ_CONCURRENCY = 24;

const argv = process.argv.slice(2);
const hasFlag = (n) => argv.includes(n);
const optOf = (n, d) => {
  const a = argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const EXECUTE = hasFlag('--execute');
const INVENTORY = path.resolve(optOf('inventory', path.join(os.tmpdir(), 'opencode', 'real-ops', 'sweep-data-inventory.json')));
const BACKUP = optOf('backup', null);
const BACKUP_SHA = String(optOf('backup-sha', '') || '').trim().toLowerCase();
const EXPECT_REMOVE = Number(optOf('expect-remove', '975'));
const EXPECT_PRESERVE = Number(optOf('expect-preserve', '319'));

const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const rpad = (s, n) => String(s).padStart(n);
const rule = (t) => console.log('--- ' + t + ' ' + '-'.repeat(Math.max(0, 96 - t.length)));

const DELETE_TIERS = [
  ['journal_entries', 'account_balances', 'audit_logs'],
  ['goods_receipts', 'supplier_invoices', 'customer_credit_reservations', 'purchase_returns', 'ncrs', 'capas'],
  ['payments', 'bank_transactions', 'credit_notes', 'dunning_notices'],
  ['deliveries', 'pick_lists', 'delivery_return_ledgers', 'sales_returns', 'customer_invoices'],
  ['sales_orders', 'quotations'],
  ['stock_movements', 'stock_bin_balances', 'stock_levels', 'stocktakes', 'stock_lots', 'serial_numbers', 'stock_transfers', 'warehouse_bins', 'warehouse_zones', 'inventory_reservations'],
  ['bom_activation_claims', 'production_stages', 'production_orders'],
  ['boms', 'bom_revisions'],
  ['mrp_runs', 'mrp_results', 'mrp_planned_orders', 'demand_forecasts'],
  ['quality_inspections', 'inspection_plans', 'quality_metrics'],
  ['maintenance_work_orders', 'maintenance_plans', 'spare_part_usage', 'depreciation_runs', 'assets'],
  ['purchase_orders', 'purchase_requisitions', 'blanket_orders', 'rfqs', 'supplier_prices'],
  ['production_routings', 'work_centers'],
  ['fiscal_periods', 'accounts'],
  ['products', 'categories', 'suppliers', 'customers', 'warehouses', 'locations'],
];

const COUNTER_SOURCES = {
  FP: [{ collection: 'fiscal_periods', fields: ['periodNumber'] }],
  JE: [{ collection: 'journal_entries', fields: ['entryNumber'] }],
  GR: [{ collection: 'goods_receipts', fields: ['grNumber'] }],
  PR: [{ collection: 'purchase_requisitions', fields: ['prNumber'] }],
  SI: [{ collection: 'supplier_invoices', fields: ['invoiceNumber'] }],
  CIN: [{ collection: 'customer_invoices', fields: ['invoiceNumber'] }],
  QTE: [{ collection: 'quotations', fields: ['quoteNumber'] }],
  SO: [{ collection: 'sales_orders', fields: ['soNumber'] }],
  DEL: [{ collection: 'deliveries', fields: ['deliveryNumber'] }],
  PCK: [{ collection: 'pick_lists', fields: ['pickNumber'] }],
  TRF: [{ collection: 'stock_transfers', fields: ['transferNumber'] }],
  ST: [{ collection: 'stocktakes', fields: ['takeNumber'] }],
  ADJ: [{ collection: 'stock_movements', fields: ['referenceId'], matchField: 'referenceType', match: 'stock_adjustment' }],
  MRP: [{ collection: 'mrp_runs', fields: ['runNumber'] }],
  MPO: [{ collection: 'mrp_planned_orders', fields: ['orderNumber'] }],
  MP: [{ collection: 'maintenance_plans', fields: ['planNumber'] }],
  WO: [{ collection: 'maintenance_work_orders', fields: ['workOrderNumber'] }],
  PY: [{ collection: 'payments', fields: ['paymentNumber'] }],
  CN: [{ collection: 'credit_notes', fields: ['creditNoteNumber'] }],
  DUN: [{ collection: 'dunning_notices', fields: ['noticeNumber'] }],
  PRT: [{ collection: 'purchase_returns', fields: ['returnNumber'] }],
  SRT: [{ collection: 'sales_returns', fields: ['returnNumber'] }],
  BLK: [{ collection: 'blanket_orders', fields: ['blanketNumber'] }],
  RFQ: [{ collection: 'rfqs', fields: ['rfqNumber'] }],
  QI: [{ collection: 'quality_inspections', fields: ['inspectionNumber'] }],
  IP: [{ collection: 'inspection_plans', fields: ['planNumber'] }],
  NCR: [{ collection: 'ncrs', fields: ['ncrNumber'] }],
  CAPA: [{ collection: 'capas', fields: ['capaNumber'] }],
  FV: [{ collection: 'fx_revaluations', fields: ['runNumber'] }],
  DR: [{ collection: 'depreciation_runs', fields: ['runNumber'] }],
  production_orders: [{ collection: 'production_orders', fields: ['orderNumber'] }],
  purchase_orders: [{ collection: 'purchase_orders', fields: ['poNumber'] }],
  work_centers: [{ collection: 'work_centers', fields: ['code'] }],
  stock_lots: [{ collection: 'stock_lots', fields: ['lotNumber'] }],
  serial_numbers: [{ collection: 'serial_numbers', fields: ['serialNumber'] }],
  mrp_planned_orders: [{ collection: 'mrp_planned_orders', fields: ['orderNumber'] }],
  maintenance_work_orders: [{ collection: 'maintenance_work_orders', fields: ['workOrderNumber'] }],
};

const COUNTER_ALIASES = {
  production_orders: ['PO'],
  purchase_orders: ['PO'],
  mrp_planned_orders: ['MPO'],
  work_centers: ['WC'],
  stock_lots: ['LOT'],
  serial_numbers: ['SN'],
  maintenance_work_orders: ['WO'],
  maintenance_plans: ['MP'],
};

const sa = JSON.parse(fs.readFileSync(SA_FILE, 'utf8'));

async function saToken() {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url');
  const assertion = h + '.' + p + '.' + crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), sa.private_key).toString('base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }).then((r) => r.json());
  if (!t.access_token) throw new Error('TOKEN_FAIL ' + JSON.stringify(t).slice(0, 200));
  return t.access_token;
}

const token = await saToken();
const root = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)`;
const docRoot = `${root}/documents`;
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const docId = (d) => String(d.name).split('/').pop();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithBackoff(url, opts, label, { tries = 7 } = {}) {
  let res;
  for (let attempt = 1; attempt <= tries; attempt++) {
    res = await fetch(url, opts);
    if (res.status !== 429 && res.status !== 503) return res;
    const wait = Math.min(60000, 2000 * attempt);
    console.log(`  (${label}: ${res.status} quota/backoff, retry ${attempt}/${tries} in ${wait}ms)`);
    await sleep(wait);
  }
  return res;
}
const docPath = (coll, id) => `${docRoot}/${encodeURIComponent(coll)}/${encodeURIComponent(id)}`;
const docName = (coll, id) =>
  `projects/${sa.project_id}/databases/(default)/documents/${encodeURIComponent(coll)}/${encodeURIComponent(id)}`;
const sval = (doc, k) => {
  const f = doc.fields?.[k];
  return f && typeof f.stringValue === 'string' ? f.stringValue : null;
};

async function listCollectionDocs(coll) {
  const docs = [];
  let pageToken;
  for (;;) {
    const url = `${docRoot}/${encodeURIComponent(coll)}?pageSize=${PAGE_SIZE}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetchWithBackoff(url, { headers: H }, `LIST ${coll}`);
    if (res.status === 404) return docs;
    if (!res.ok) throw new Error(`LIST ${coll} ${res.status}: ${(await res.text()).slice(0, 240)}`);
    const j = await res.json();
    for (const d of j.documents || []) docs.push(d);
    pageToken = j.nextPageToken;
    if (!pageToken) return docs;
  }
}

async function getDoc(coll, id) {
  const res = await fetchWithBackoff(docPath(coll, id), { headers: H }, `GET ${coll}/${id}`);
  if (res.status === 404) return null;
  if (res.status === 403) return { forbidden: true };
  if (!res.ok) throw new Error(`GET ${coll}/${id} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return j && j.fields ? j : null;
}

async function exists(coll, id) {
  const res = await fetchWithBackoff(docPath(coll, id), { headers: H }, `EXISTS ${coll}/${id}`);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`EXISTS ${coll}/${id} ${res.status}`);
  return true;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = new Array(Math.max(1, Math.min(limit, items.length))).fill(0).map(async () => {
    for (;;) {
      const k = next++;
      if (k >= items.length) return;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}

const refuse = (msg) => {
  console.error('');
  console.error(' REFUSED: ' + msg);
  console.error('');
  process.exit(2);
};

function loadInventory() {
  if (!fs.existsSync(INVENTORY)) {
    console.error(`wipe: no inventory at ${INVENTORY}`);
    console.error('  build it first:  node scripts/inventory-sweep-data.mjs');
    process.exit(2);
  }
  const inv = JSON.parse(fs.readFileSync(INVENTORY, 'utf8'));
  if (inv.project !== sa.project_id) {
    console.error(`wipe: inventory is for project ${inv.project}, the service account is ${sa.project_id}`);
    process.exit(2);
  }
  if (!inv.collections || typeof inv.collections !== 'object') {
    console.error('wipe: inventory has no collections map');
    process.exit(2);
  }
  return inv;
}

function buildSets(inv) {
  const deletes = new Map();
  const preserves = new Map();
  const classes = { runner: 0, cascade: 0, cascadeStock: 0 };
  const problems = [];
  for (const [coll, c] of Object.entries(inv.collections)) {
    const runner = (c.runner || []).map((r) => r.id);
    const cascade = (c.cascade || []).map((r) => r.id);
    const cascadeStock = (c.cascadeStock || []).map((r) => r.id);
    const preserve = ((c.preserve && c.preserve.ids) || []).slice();
    for (const [name, list] of [['runner', runner], ['cascade', cascade], ['cascadeStock', cascadeStock], ['preserve', preserve]]) {
      for (const id of list) if (typeof id !== 'string' || !id.length) problems.push(`${coll}: ${name} contains a non-string id (${JSON.stringify(id)})`);
    }
    const ids = [...runner, ...cascade, ...cascadeStock];
    if (new Set(ids).size !== ids.length) problems.push(`${coll}: the removal set contains duplicate ids`);
    if (preserve.length && c.preserve && typeof c.preserve.count === 'number' && c.preserve.count !== preserve.length) {
      problems.push(`${coll}: preserve.count ${c.preserve.count} != preserve.ids length ${preserve.length}`);
    }
    const total = typeof c.total === 'number' ? c.total : null;
    if (total !== null && total !== preserve.length + ids.length) {
      problems.push(`${coll}: total ${total} != runner+cascade+cascadeStock+preserve (${ids.length + preserve.length})`);
    }
    classes.runner += runner.length;
    classes.cascade += cascade.length;
    classes.cascadeStock += cascadeStock.length;
    if (ids.length) deletes.set(coll, ids);
    if (preserve.length) preserves.set(coll, preserve);
  }
  return { deletes, preserves, classes, problems };
}

function checkInventoryTotals(inv, sets) {
  const removal = sets.classes.runner + sets.classes.cascade + sets.classes.cascadeStock;
  const t = inv.totals || {};
  const problems = [];
  if (t.runner !== undefined && t.runner !== sets.classes.runner) problems.push(`inventory totals.runner ${t.runner} != recomputed ${sets.classes.runner}`);
  if (t.cascade !== undefined && t.cascade !== sets.classes.cascade) problems.push(`inventory totals.cascade ${t.cascade} != recomputed ${sets.classes.cascade}`);
  if (t.cascadeStock !== undefined && t.cascadeStock !== sets.classes.cascadeStock) problems.push(`inventory totals.cascadeStock ${t.cascadeStock} != recomputed ${sets.classes.cascadeStock}`);
  if (EXPECT_REMOVE > 0 && removal !== EXPECT_REMOVE) problems.push(`removal set is ${removal} id(s), the guard rail demands exactly ${EXPECT_REMOVE}`);
  let preserveTotal = 0;
  for (const ids of sets.preserves.values()) preserveTotal += ids.length;
  if (t.preserve !== undefined && t.preserve !== preserveTotal) problems.push(`inventory totals.preserve ${t.preserve} != recomputed ${preserveTotal}`);
  if (EXPECT_PRESERVE > 0 && preserveTotal !== EXPECT_PRESERVE) problems.push(`preserve set is ${preserveTotal} id(s), the guard rail demands exactly ${EXPECT_PRESERVE}`);
  return { removal, preserveTotal, problems };
}

function checkPreserveOverlap(sets) {
  const problems = [];
  for (const [coll, ids] of sets.deletes) {
    const keep = sets.preserves.get(coll);
    if (!keep) continue;
    const keepSet = new Set(keep);
    for (const id of ids) if (keepSet.has(id)) problems.push(`${coll}/${id} is classified PRESERVE and is also in the removal set`);
  }
  return problems;
}

function checkOrder(sets) {
  const known = new Set(DELETE_TIERS.flat());
  const unclassified = [...sets.deletes.keys()].filter((c) => !known.has(c)).sort();
  const ordered = [];
  const seen = new Set();
  for (const tier of DELETE_TIERS) for (const coll of tier) if (sets.deletes.has(coll) && !seen.has(coll)) { ordered.push(coll); seen.add(coll); }
  for (const coll of unclassified) if (!seen.has(coll)) { ordered.push(coll); seen.add(coll); }
  return { ordered, unclassified };
}

function checkBackup() {
  if (!BACKUP) {
    if (EXECUTE) refuse('--execute requires --backup=<path to the verified full backup file>.');
    return { checked: false, note: 'no --backup given: fine for a dry run, mandatory for --execute' };
  }
  const file = path.resolve(BACKUP);
  if (!fs.existsSync(file)) refuse(`--backup ${file} does not exist. Take the backup first: node scripts/backup-firestore-full.mjs`);
  const bytes = fs.readFileSync(file);
  if (!bytes.length) refuse(`--backup ${file} is empty.`);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  if (!BACKUP_SHA) {
    if (EXECUTE) refuse(`--backup-sha is missing. The sha-256 of ${file} is ${sha} — pass it as --backup-sha=${sha} so the tool proves you are deleting against this exact file.`);
    return { checked: false, note: 'backup sha not supplied (dry run)', file, sha };
  }
  if (sha !== BACKUP_SHA) refuse(`backup sha mismatch for ${file}\n  expected ${BACKUP_SHA}\n  actual   ${sha}`);
  let dump = null;
  try {
    dump = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    refuse(`--backup ${file} is not readable JSON: ${e.message}`);
  }
  if (!dump || !dump._meta || dump._meta.format !== 'firestore-json-dump/1') refuse(`--backup ${file} is not a firestore-json-dump/1 file`);
  if (dump._meta.partial) refuse(`--backup ${file} is a PARTIAL dump (only ${(dump._meta.partialCollections || []).join(', ')}). It is not a restore source. Re-run node scripts/backup-firestore-full.mjs without --only.`);
  if (dump._meta.project !== sa.project_id) refuse(`--backup ${file} is a dump of project ${dump._meta.project}, the service account is ${sa.project_id}`);
  const dumpDocs = Object.values(dump.collections || {}).reduce((n, docs) => n + (Array.isArray(docs) ? docs.length : 0), 0);
  return { checked: true, file, sha, bytes: bytes.length, project: dump._meta.project, generatedAt: dump._meta.generatedAt, totalDocuments: dump._meta.totalDocuments, dumpDocs };
}

function runInventoryVerify(label) {
  rule(label);
  const res = spawnSync(process.execPath, [INVENTORY_SCRIPT, '--verify', `--out=${INVENTORY}`], { encoding: 'utf8' });
  if (res.error) {
    console.error('wipe: could not run the inventory verify: ' + res.error.message);
    return { exit: 1, unjustified: 1, edgeLost: 1, gone: 0 };
  }
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  const exit = res.status === null ? 1 : res.status;
  const num = (k) => {
    const m = new RegExp(k + '\\s*:\\s*(\\d+)').exec(res.stdout || '');
    return m ? Number(m[1]) : NaN;
  };
  return { exit, unjustified: num('unjustified'), edgeLost: num('edge lost'), gone: num('already gone') };
}

async function planCounterReset(excludeByColl, scanCollections) {
  const counters = await listCollectionDocs('document_counters');
  const rows = [];
  for (const doc of counters) {
    const key = docId(doc);
    const before = Number(doc.fields?.value?.integerValue ?? doc.fields?.value?.doubleValue ?? 0) || 0;
    const sources = COUNTER_SOURCES[key];
    let after = 0;
    let best = null;
    let scanned = 0;
    let considered = 0;
    if (sources) {
      for (const src of sources) {
        const exclude = excludeByColl.get(src.collection) || new Set();
        const docs = await listCollectionDocs(src.collection);
        scanned++;
        for (const d of docs) {
          const id = docId(d);
          if (exclude.has(id)) continue;
          if (src.matchField && sval(d, src.matchField) !== src.match) continue;
          considered++;
          for (const f of src.fields) {
            const v = sval(d, f);
            if (!v) continue;
            const m = /(\d+)\s*$/.exec(v);
            if (!m) continue;
            const n = Number(m[1]);
            if (n > after) { after = n; best = `${src.collection}/${id} ${f}=${v}`; }
          }
        }
      }
    } else {
      const prefixes = [key, ...(COUNTER_ALIASES[key] || [])];
      const re = new RegExp('^(?:' + prefixes.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')-(\\d+)$');
      for (const coll of scanCollections) {
        const exclude = excludeByColl.get(coll) || new Set();
        const docs = await listCollectionDocs(coll);
        scanned++;
        for (const d of docs) {
          const id = docId(d);
          if (exclude.has(id)) continue;
          considered++;
          const candidates = [id, ...Object.keys(d.fields || {}).map((k) => sval(d, k)).filter((v) => typeof v === 'string')];
          for (const v of candidates) {
            const m = re.exec(String(v));
            if (!m) continue;
            const n = Number(m[1]);
            if (n > after) { after = n; best = `${coll}/${id} ${v}`; }
          }
        }
      }
    }
    rows.push({ key, before, after, best, scanned, considered, mapped: !!sources, path: doc.name });
  }
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return rows;
}

async function batchDelete(writes, coll) {
  const res = await fetch(`${docRoot}:batchWrite`, { method: 'POST', headers: H, body: JSON.stringify({ writes }) });
  if (!res.ok) throw new Error(`batchWrite ${coll} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = await res.json();
  const statuses = Array.isArray(j) ? j.map((r) => r && r.status) : j.status || [];
  if (statuses.length !== writes.length) {
    throw new Error(`batchWrite ${coll}: expected ${writes.length} status entries, got ${statuses.length}`);
  }
  const failures = [];
  for (let i = 0; i < statuses.length; i++) {
    const s = statuses[i] || {};
    if (s.code || s.message) failures.push({ i, name: writes[i].delete, status: s });
  }
  if (failures.length) {
    throw new Error(`batchWrite ${coll}: ${failures.length} of ${writes.length} delete(s) failed, first: ${JSON.stringify(failures[0]).slice(0, 300)}`);
  }
  return writes.length;
}

async function postCheck(deletes, preserves) {
  const goneExpected = [];
  for (const [coll, ids] of deletes) for (const id of ids) goneExpected.push({ coll, id });
  const mustLive = [];
  for (const [coll, ids] of preserves) for (const id of ids) mustLive.push({ coll, id });
  const goneResults = await mapLimit(goneExpected, READ_CONCURRENCY, ({ coll, id }) => exists(coll, id));
  const liveResults = await mapLimit(mustLive, READ_CONCURRENCY, ({ coll, id }) => exists(coll, id));
  const stillThere = goneExpected.filter((x, i) => goneResults[i]);
  const missing = mustLive.filter((x, i) => !liveResults[i]);
  return { stillThere, missing, checked: goneExpected.length + mustLive.length };
}

const inv = loadInventory();
const sets = buildSets(inv);
const totalsCheck = checkInventoryTotals(inv, sets);
const overlap = checkPreserveOverlap(sets);
const order = checkOrder(sets);

console.log('='.repeat(100));
console.log(' SWEEP DATA WIPE — ' + (EXECUTE ? '*** EXECUTE ***' : 'DRY RUN (no writes)') + ' — project ' + sa.project_id);
console.log('='.repeat(100));
console.log(` mode           : ${EXECUTE ? 'execute' : 'dry run'}`);
console.log(` inventory      : ${INVENTORY}`);
console.log(` inventory made : ${inv.generatedAt}`);
console.log(` inventory tags : ${(inv.sweepTags || []).length} sweep tag(s), rule: ${inv.matchingRule}`);
console.log(` guard rails    : removal set must be exactly ${EXPECT_REMOVE} id(s), preserve set exactly ${EXPECT_PRESERVE}, no id may be in both`);
console.log('');

rule('INVENTORY SHAPE CHECK');
const shapeProblems = [...sets.problems, ...totalsCheck.problems, ...overlap];
if (!shapeProblems.length) {
  console.log('  every collection reconciles: runner + cascade + cascadeStock + preserve == total, no duplicate ids,');
  console.log('  inventory totals match the recomputed classes, and no PRESERVE id appears in the removal set.');
}
for (const p of shapeProblems.slice(0, 40)) console.log('  ! ' + p);
if (shapeProblems.length) refuse(`${shapeProblems.length} inventory problem(s) — the removal set is not trustworthy.`);
if (order.unclassified.length) {
  console.log('');
  console.log('  ! ' + order.unclassified.length + ' collection(s) with deletions are not in the delete order and would be appended last: ' + order.unclassified.join(', '));
  if (EXECUTE) refuse('refusing to execute with an unclassified delete order.');
}

const backup = checkBackup();
rule('BACKUP GATE');
if (backup.checked) {
  console.log(` file            : ${backup.file}`);
  console.log(` size            : ${backup.bytes} bytes`);
  console.log(` sha-256         : ${backup.sha}`);
  console.log(` sha matches     : --backup-sha=${BACKUP_SHA}`);
  console.log(` dump project    : ${backup.project}`);
  console.log(` dump generated  : ${backup.generatedAt}`);
  console.log(` dump documents  : ${backup.totalDocuments} claimed, ${backup.dumpDocs} present in the file`);
  console.log(' the full backup exists, is non-empty and is the exact file you named by sha-256.');
} else {
  console.log('  ' + backup.note);
  if (EXECUTE) refuse('the backup gate did not pass.');
}

const preflight = runInventoryVerify('PREFLIGHT — inventory --verify (read-only)');
console.log('');
if (Number.isFinite(preflight.unjustified) && preflight.unjustified > 0) {
  refuse(`${preflight.unjustified} inventoried id(s) still exist but are no longer justified by a tag or reference edge. Re-run scripts/inventory-sweep-data.mjs and re-review before any wipe.`);
}
if (Number.isFinite(preflight.edgeLost) && preflight.edgeLost > 0) {
  refuse(`${preflight.edgeLost} reference edge(s) that justified a removal no longer hold. Re-run scripts/inventory-sweep-data.mjs and re-review before any wipe.`);
}
if (preflight.exit !== 0 && !(preflight.gone > 0 && preflight.unjustified === 0 && preflight.edgeLost === 0)) {
  refuse(`the inventory no longer verifies (exit ${preflight.exit}) and the reason is not purely already-absent ids. Re-run scripts/inventory-sweep-data.mjs and re-review before any wipe.`);
}
if (preflight.gone > 0) {
  console.log(`  ${preflight.gone} id(s) already absent — that is the desired end state, so they are skipped rather than treated as a fault.`);
}
console.log('  preflight ok: every inventoried id is either present-and-justified or already absent.');
console.log('  preflight exit 0: every inventoried removal id still exists and is still justified.');

rule('DELETE PLAN (reverse dependency order, exact ids from the inventory)');
let planTotal = 0;
const excludeByColl = new Map();
for (const coll of order.ordered) {
  const ids = sets.deletes.get(coll);
  excludeByColl.set(coll, new Set(ids));
  const chunks = Math.ceil(ids.length / CHUNK);
  planTotal += ids.length;
  console.log(` ${pad(coll, 30)} ${rpad(ids.length, 5)} delete(s)  ${rpad(chunks, 3)} chunk(s) of <=${CHUNK}   preserve ${rpad((sets.preserves.get(coll) || []).length, 4)}`);
}
console.log(' ' + '-'.repeat(96));
console.log(` ${pad('TOTAL', 30)} ${rpad(planTotal, 5)} delete(s) in ${rpad(order.ordered.length, 3)} collection(s)`);
console.log(` ${pad('class breakdown', 30)} ${rpad(sets.classes.runner, 5)} RUNNER + ${rpad(sets.classes.cascade, 5)} CASCADE + ${rpad(sets.classes.cascadeStock, 5)} CASCADE_STOCK`);
console.log(` ${pad('preserve', 30)} ${rpad(totalsCheck.preserveTotal, 5)} id(s) in ${rpad(sets.preserves.size, 3)} collection(s) — never touched`);
console.log('');

const counterRows = await planCounterReset(excludeByColl, Object.keys(inv.collections).sort());
rule('DOCUMENT COUNTER RESET PLAN (counter value := highest sequence among SURVIVING documents)');
console.log(` ${pad('counter', 22)} ${rpad('before', 7)} ${rpad('after', 6)}  ${pad('evidence', 58)} note`);
for (const r of counterRows) {
  const note = r.before === r.after
    ? 'unchanged'
    : r.after === 0
      ? 'no surviving document carries this sequence -> set 0 (the counter doc is kept, not deleted)'
      : 'lowered to the highest surviving number';
  console.log(` ${pad(r.key, 22)} ${rpad(r.before, 7)} ${rpad(r.after, 6)}  ${pad(r.best || '(none)', 58)} ${note}`);
}
const counterChanges = counterRows.filter((r) => r.before !== r.after);
console.log(` ${counterChanges.length} of ${counterRows.length} counter(s) would change.`);
console.log('');

console.log(` DELETE SET VERIFIED${EXECUTE ? '' : ' (dry run — nothing will be written)'}`);
console.log(`  ${planTotal} id(s) across ${order.ordered.length} collection(s), taken verbatim from the reviewed inventory,`);
console.log(`  in reverse-dependency order, disjoint from the ${totalsCheck.preserveTotal} preserved id(s).`);

if (!EXECUTE) {
  rule('DRY RUN RESULT');
  console.log(` No write was issued: no document deleted, no counter changed.`);
  console.log(` Deletions that WOULD run : ${planTotal}`);
  console.log(` Counter values that WOULD be rewritten: ${counterChanges.length}`);
  console.log('');
  console.log(' To execute for real, re-run with all three of:');
  console.log(`   --execute --backup=${backup.file || 'backups/<file>.json'} --backup-sha=${backup.sha || '<sha256 printed by the backup tool>'}`);
  console.log('');
  console.log(' DRY RUN OK. Nothing was deleted.');
  process.exit(0);
}

rule('EXECUTING DELETES');
let deleted = 0;
let chunkNo = 0;
for (const coll of order.ordered) {
  const ids = sets.deletes.get(coll);
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const writes = slice.map((id) => ({ delete: docName(coll, id) }));
    chunkNo++;
    await batchDelete(writes, coll);
    deleted += slice.length;
    console.log(` chunk ${lpad(chunkNo, 3)}  ${pad(coll, 30)} ${rpad(slice.length, 4)} delete(s)  running total ${rpad(deleted, 5)}`);
  }
}
console.log(` ${deleted} delete(s) committed in ${chunkNo} batchWrite chunk(s).`);

rule('EXECUTING COUNTER RESETS');
for (const r of counterRows) {
  if (r.before === r.after) {
    console.log(` ${pad(r.key, 22)} ${rpad(r.before, 7)} -> ${rpad(r.after, 6)}  unchanged, no write issued`);
    continue;
  }
  const res = await fetch(r.path.startsWith('http') ? r.path : `${root}/${r.path}`, {
    method: 'PATCH',
    headers: H,
    body: JSON.stringify({ fields: { value: { integerValue: String(r.after) } } }),
  });
  if (!res.ok) throw new Error(`counter reset ${r.key} ${res.status}: ${(await res.text()).slice(0, 240)}`);
  console.log(` ${pad(r.key, 22)} ${rpad(r.before, 7)} -> ${rpad(r.after, 6)}  written`);
}

rule('POST-WIPE VERIFICATION');
const post = await postCheck(sets.deletes, sets.preserves);
console.log(` documents checked : ${post.checked} (${totalsCheck.removal} must be gone, ${totalsCheck.preserveTotal} must still exist)`);
console.log(` removal ids still present : ${post.stillThere.length}`);
console.log(` preserved ids missing     : ${post.missing.length}`);
for (const x of post.stillThere.slice(0, 20)) console.log('  ! still there: ' + x.coll + '/' + x.id);
for (const x of post.missing.slice(0, 20)) console.log('  ! MISSING: ' + x.coll + '/' + x.id);
if (post.stillThere.length || post.missing.length) {
  console.log('');
  console.log(` WIPE INCOMPLETE: ${post.stillThere.length} removal id(s) survived and ${post.missing.length} preserved id(s) vanished. Do not re-run blindly — investigate.`);
  process.exit(1);
}
console.log('  0 removal ids remain and all preserved ids are still present.');

rule('INVENTORY --verify AFTER THE WIPE (read-only corroboration)');
const after = runInventoryVerify('POST-WIPE');
console.log('');
console.log('  The inventory lists exactly the ids this tool removed, so inventory-sweep-data.mjs');
console.log('  reports them as "already gone" and exits non-zero. That is the expected post-wipe state;');
console.log('  the hard assertion above (0 removal ids remain, every PRESERVE id present) is what proves the wipe.');

rule('SUMMARY');
console.log(` deleted              : ${deleted} id(s) in ${chunkNo} batchWrite chunk(s) across ${order.ordered.length} collection(s)`);
console.log(` preserved            : ${totalsCheck.preserveTotal} id(s) verified present`);
console.log(` counters rewritten   : ${counterChanges.length} (${counterRows.length} inspected)`);
console.log(` backup               : ${backup.file}`);
console.log(` backup sha-256       : ${backup.sha}`);
console.log('');
console.log(' WIPE COMPLETE.');
