// inventory-sweep-data.mjs — READ-ONLY data inventory of runner-made records.
//
// Answers one question, with evidence: which live Firestore records in the
// production project (elhamd-erp-b755a) were put there by the automated
// real-UI sweeps (scripts/real-ui-ops.mjs and the diag-*.mjs probes), and
// which records are genuine data that must survive untouched.
//
// Every record in every collection listed in src/constants/collections.ts is
// sorted into exactly one class:
//
//   RUNNER        carries a runner tag as a standalone token in a string field
//                  (e.g. name "UT8854 منتج", code "FINAL1P", "DIAG4048 منتج")
//   CASCADE       carries no tag of its own, but is a dependent of a RUNNER
//                  root along a documented reference edge
//   CASCADE_STOCK a quantity-bearing stock row for a runner product/warehouse
//                  (reported apart: it may hold real quantity data)
//   PRESERVE      everything else — genuine user data, seed data, config,
//                  users, roles, settings, fiscal periods, chart of accounts
//
// READ-ONLY BY CONSTRUCTION. There is no mutation path in this file: no
// `--execute` flag, no Firestore mutation endpoint (the only endpoints ever
// called are the OAuth token exchange, the query endpoint, and two GET
// shapes), no field-write verb, and no document-removal call. The single disk
// write is the local JSON report under %TEMP%. Only four network call sites
// exist in this file (token exchange, runQuery, collection list, doc read) —
// grep for any of the six Firestore mutation keywords and you get zero hits,
// which is the machine-checkable form of that guarantee.
//
// Usage:
//   node scripts/inventory-sweep-data.mjs             # build the inventory
//   node scripts/inventory-sweep-data.mjs --verify    # re-check it is not stale
//   node scripts/inventory-sweep-data.mjs --cap=500  # tighter read budget
//   node scripts/inventory-sweep-data.mjs --only=products,stock_levels
//   node scripts/inventory-sweep-data.mjs --out=<path> --results=<path>
//
// Tag families beyond the results file (diagnostic probes never wrote to
// results.jsonl) are matched by pattern, and every derived family is printed
// so the reviewer knows exactly what was matched.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- arguments
const argv = process.argv.slice(2);
const hasFlag = (n) => argv.includes(n);
const optOf = (n, d) => {
  const a = argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const VERIFY = hasFlag('--verify');
const RESULTS = path.resolve(optOf('results', path.join(os.tmpdir(), 'opencode', 'real-ops', 'results.jsonl')));
const OUT = path.resolve(optOf('out', path.join(os.tmpdir(), 'opencode', 'real-ops', 'sweep-data-inventory.json')));
const SCAN_CAP = Math.max(1, Number(optOf('cap', '2000')));
const ONLY = new Set((optOf('only', '') || '').split(',').map((s) => s.trim()).filter(Boolean));
const IN_CHUNK = 30;
const SAMPLES = 4;

// ---------------------------------------------------------------- transport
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
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)`;
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const docId = (d) => d.name.split('/').pop();

// field-value decoders
const sval = (doc, k) => doc.fields?.[k]?.stringValue ?? null;
const nval = (doc, k) => {
  const f = doc.fields?.[k];
  if (!f) return null;
  if (typeof f.doubleValue === 'number') return f.doubleValue;
  if (typeof f.integerValue === 'number') return f.integerValue;
  return null;
};
const arrVal = (doc, k) => doc.fields?.[k]?.arrayValue?.values ?? [];
const strOf = (v) => (v && typeof v.stringValue === 'string' ? v.stringValue : null);

// query endpoint (read-only)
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

// single-field range scan, used only as a safety net for collections whose
// scan hit the cap (narrow prefixes keep the result set small)
async function prefixDocs(coll, field, prefixes) {
  const out = new Map();
  for (const p of prefixes) {
    let offset = 0;
    for (;;) {
      const docs = await runStructured({
        from: [{ collectionId: coll }],
        where: and([ge(field, p), le(field, p + '\uffff')]),
        limit: 500, offset: offset || undefined,
      });
      for (const d of docs) out.set(docId(d), d);
      if (docs.length < 500) break;
      offset += 500;
    }
  }
  return out;
}

async function inDocs(coll, field, ids) {
  const out = new Map();
  const uniq = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < uniq.length; i += IN_CHUNK) {
    const slice = uniq.slice(i, i + IN_CHUNK);
    const docs = await runStructured({
      from: [{ collectionId: coll }],
      where: {
        fieldFilter: {
          field: { fieldPath: field },
          op: 'IN',
          value: { arrayValue: { values: slice.map((v) => ({ stringValue: v })) } },
        },
      },
      limit: 500,
    });
    for (const d of docs) out.set(docId(d), d);
  }
  return out;
}

async function listDocs(coll, limit) {
  const out = new Map();
  let pageToken;
  let truncated = false;
  do {
    const remaining = limit - out.size;
    if (remaining <= 0) { truncated = true; break; }
    const u = `${base}/documents/${coll}?pageSize=${Math.min(500, remaining)}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const r = await fetch(u, { headers: H }).then((x) => x.json());
    for (const d of r.documents || []) out.set(docId(d), d);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return { docs: out, truncated };
}

async function docById(coll, id) {
  const r = await fetch(`${base}/documents/${coll}/${id}`, { headers: H });
  if (r.status === 404) return null;
  const d = await r.json();
  return d && d.fields ? d : null;
}

// ---------------------------------------------------------------- utilities
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// console-safe: non-ASCII escaped so the report stays readable in any terminal
const safe = (s, n = 70) => {
  const t = String(s ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, n);
  return t.replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
};
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);

// walk every string in a doc (top-level field name kept for the evidence)
function walkStrings(fields, prefix = '', depth = 0, acc = []) {
  if (depth > 12 || acc.length > 4000) return acc;
  for (const [k, v] of Object.entries(fields || {})) {
    if (!v || typeof v !== 'object') continue;
    const p = prefix ? `${prefix}.${k}` : k;
    if (typeof v.stringValue === 'string') acc.push([p, v.stringValue]);
    else if (v.mapValue) walkStrings(v.mapValue.fields, p, depth + 1, acc);
    else if (v.arrayValue) {
      (v.arrayValue.values || []).forEach((el, i) => {
        if (el && typeof el === 'object') {
          if (typeof el.stringValue === 'string') acc.push([`${p}[${i}]`, el.stringValue]);
          else if (el.mapValue) walkStrings(el.mapValue.fields, `${p}[${i}]`, depth + 1, acc);
        }
      });
    }
  }
  return acc;
}

// ---------------------------------------------------------------- tag set
function loadTags(file) {
  if (!fs.existsSync(file)) {
    console.error(`inventory: no results file at ${file}`);
    process.exit(2);
  }
  const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const tags = new Set();
  let parsed = 0;
  for (const line of rows) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      parsed++;
      if (typeof o.tag === 'string' && /^[A-Z][A-Z0-9]{2,9}$/.test(o.tag)) tags.add(o.tag);
    } catch { /* malformed line — keep going */ }
  }
  return { tags: [...tags].sort(), rows: parsed, totalLines: rows.filter((l) => l.trim()).length };
}

// families for tags that may exist in Firestore but never reached results.jsonl
const TAG_FAMILIES = [
  { name: 'DIAG', pattern: 'DIAG\\d{4}', re: /(?<![A-Za-z0-9_])DIAG(\d{4})(?!\d)/g, label: (m) => `DIAG${m[1]}` },
];

function buildMatchers(tags) {
  const alternation = [...tags].sort((a, b) => b.length - a.length).map(esc).join('|');
  return new RegExp(`(?<![A-Za-z0-9_])(${alternation})`, 'g');
}

// token/prefix match, case-sensitive on purpose: the runner always writes the
// tag upper-case, and a missed match only leaves data behind (safe) whereas a
// loose match could take real data with it.
function matchText(text, litRe) {
  litRe.lastIndex = 0;
  const m = litRe.exec(text);
  if (m) return { tag: m[1], kind: 'sweep-tag' };
  for (const fam of TAG_FAMILIES) {
    fam.re.lastIndex = 0;
    const f = fam.re.exec(text);
    if (f) return { tag: fam.label(f), kind: `family:${fam.name}` };
  }
  return null;
}

// The justification recorded for a doc must be STABLE across reads: the REST
// list and REST get endpoints do not return a document's fields in the same
// key order, so "first match wins" would make the same doc justify itself
// with a different tag on every run. Collect every hit and pick the same one
// every time (lowest field path, then lowest tag).
function matchDoc(doc, litRe) {
  const hits = [];
  for (const [field, text] of walkStrings(doc.fields)) {
    const hit = matchText(text, litRe);
    if (hit) hits.push({ ...hit, field: field.split(/[.[]/)[0], snippet: safe(text, 70) });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => (a.field < b.field ? -1 : a.field > b.field ? 1 : a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  return hits[0];
}

// ---------------------------------------------------------------- collections
function loadCollections() {
  const file = path.join(ROOT, 'src', 'constants', 'collections.ts');
  const src = fs.readFileSync(file, 'utf8');
  const list = [...src.matchAll(/^\s*[A-Z0-9_]+:\s*'([a-z0-9_]+)',/gm)].map((m) => m[1]);
  return { list, file };
}
// named in the brief but absent from collections.ts (no such live collection)
const SPEC_ONLY = ['inventory_sequences'];

// ---------------------------------------------------------------- state
// coll -> { runner:Map, cascade:Map, cascadeStock:Map, unmatched:Set, cache:Map,
//            truncated:bool, scanned:bool }
// `unmatched` holds every scanned id that carried no tag at scan time. PRESERVE
// is derived from it at report time, so a doc that a later cascade pass marks
// moves out of PRESERVE by construction instead of being counted twice.
const state = new Map();

function ensure(coll) {
  if (!state.has(coll)) {
    state.set(coll, {
      runner: new Map(), cascade: new Map(), cascadeStock: new Map(), unmatched: new Set(),
      cache: new Map(), truncated: false, scanned: false,
    });
  }
  return state.get(coll);
}
const idsOf = (coll, cls) => {
  const st = state.get(coll);
  if (!st) return [];
  if (cls === 'all') return [...st.runner.keys(), ...st.cascade.keys(), ...st.cascadeStock.keys()];
  if (cls === 'runner') return [...st.runner.keys()];
  if (cls === 'cascade') return [...st.cascade.keys()];
  return [...st.cascadeStock.keys()];
};
const markedIds = (coll) => idsOf(coll, 'all');
// PRESERVE = scanned, untagged, and not claimed by any cascade edge.
const preserveIds = (coll) => {
  const st = state.get(coll);
  if (!st) return [];
  const marked = new Set(markedIds(coll));
  return [...st.unmatched].filter((id) => !marked.has(id));
};
// the true document count of a collection = every doc we actually read for it
const totalOf = (coll) => {
  const st = state.get(coll);
  return st ? st.cache.size : 0;
};
const allMarkedIds = () => {
  const s = new Set();
  for (const c of state.keys()) for (const id of markedIds(c)) s.add(id);
  return [...s];
};

function addCascade(coll, doc, edge, isStock) {
  const st = ensure(coll);
  const id = docId(doc);
  st.cache.set(id, doc);
  const bucket = isStock ? st.cascadeStock : st.cascade;
  const prev = bucket.get(id);
  if (prev) {
    if (!prev.edges.some((e) => e.to === edge.to && e.field === edge.field && e.kind === edge.kind)) prev.edges.push(edge);
    return false;
  }
  const rec = { id, edges: [edge] };
  if (isStock) rec.quantity = nval(doc, 'quantity');
  bucket.set(id, rec);
  return true;
}

// ================================================================ INVENTORY
async function runInventory() {
  const { tags, totalLines } = loadTags(RESULTS);
  const litRe = buildMatchers(tags);
  const prefixes = [...new Set(tags.map((t) => t.slice(0, 2)).concat(TAG_FAMILIES.map((f) => f.name.slice(0, 2))))].sort();
  const { list: colls, file: collFile } = loadCollections();
  const all = ONLY.size ? colls.filter((c) => ONLY.has(c)) : [...colls, ...SPEC_ONLY];

  console.log('='.repeat(100));
  console.log(' SWEEP DATA INVENTORY (read-only) — project ' + sa.project_id);
  console.log('='.repeat(100));
  console.log(` tag source  : ${RESULTS}`);
  console.log(`               ${totalLines} rows -> ${tags.length} distinct sweep tags`);
  console.log(` families    : ${TAG_FAMILIES.map((f) => f.name + ' (pattern ' + f.pattern + ')').join(', ')}`);
  console.log(` collections : ${colls.length} from ${path.relative(ROOT, collFile)}` + (SPEC_ONLY.length ? ` + ${SPEC_ONLY.length} spec-only (${SPEC_ONLY.join(', ')})` : ''));
  console.log(` scan cap    : ${SCAN_CAP} docs/collection (bounded pages; Spark-plan read budget)`);
  console.log(` tag prefixes for the truncated-collection safety net: ${prefixes.join(' ')}`);
  console.log(` tags        : ${tags.join(' ')}`);
  console.log('');

  // ---- phase 1: classification sweep -------------------------------------
  // A collection whose scan hits the cap may hide tagged docs past the cap, so
  // before anything is classified as PRESERVE, probe the range-queryable label
  // fields with narrow tag prefixes and fold those hits in first.
  const NET_FIELDS = {
    audit_logs: [],
    journal_entries: ['description', 'entryNumber'],
    notifications: ['title', 'message', 'link'],
    documents: ['title', 'name', 'fileName'],
    stock_movements: ['notes', 'referenceType'],
    account_balances: ['accountName', 'accountCode'],
    default: ['name', 'code', 'title', 'description', 'notes'],
  };
  async function netScan(coll, lit, pre) {
    const fields = NET_FIELDS[coll] ?? NET_FIELDS.default;
    const out = new Map();
    if (!fields.length) {
      console.log(` [net] ${coll}: no range-queryable text field carries the tag (it sits in a nested map) —` +
        ' beyond-cap detection relies on the reference edges only');
      return out;
    }
    for (const f of fields) {
      try {
        for (const doc of (await prefixDocs(coll, f, pre)).values()) {
          const hit = matchDoc(doc, lit);
          if (hit) out.set(docId(doc), hit);
        }
      } catch (e) {
        console.log(` [net] ${coll}.${f}: ${e.message.slice(0, 90)}`);
      }
    }
    if (out.size) console.log(` [net] ${coll}: ${out.size} tagged doc(s) recovered beyond the scan cap`);
    return out;
  }

  console.log('--- PHASE 1  classification sweep ' + '-'.repeat(72));
  for (const coll of all) {
    const st = ensure(coll);
    if (ONLY.size && !ONLY.has(coll)) { st.scanned = true; continue; }
    const { docs, truncated } = await listDocs(coll, SCAN_CAP);
    st.truncated = truncated;
    st.scanned = true;
    const beyond = truncated ? await netScan(coll, litRe, prefixes) : new Map();
    for (const doc of docs.values()) {
      const id = docId(doc);
      st.cache.set(id, doc);
      const hit = beyond.get(id) || matchDoc(doc, litRe);
      if (hit) st.runner.set(id, hit);
      else st.unmatched.add(id);
    }
    const line =
      ` ${pad(coll, 26)} total ${lpad(docs.size, 5)}  scanned ${lpad(docs.size, 5)}` +
      `  RUNNER ${lpad(st.runner.size, 4)}  untagged ${lpad(st.unmatched.size, 5)}` +
      (truncated ? '  [TRUNCATED at cap]' : '');
    console.log(line);
  }

  // ---- phase 2: reference cascade ----------------------------------------
  console.log('');
  console.log('--- PHASE 2  reference cascade ' + '-'.repeat(74));
  let edgeNotes = 0;
  const note = (t, f, from, n, isNew) => {
    edgeNotes++;
    console.log(`   ${pad(t, 26)}.${pad(f, 22)} <- ${pad(from.join('+'), 30)}: ${lpad(n, 4)} hit(s), ${lpad(isNew, 4)} newly marked`);
  };
  const errNote = (t, f, from, msg) => {
    edgeNotes++;
    console.log(`   ${pad(t, 26)}.${pad(f, 22)} <- ${pad(from.join('+'), 30)}: ERR ${msg.slice(0, 70)}`);
  };

  // in-query edge: field on the target holds an id from a source collection
  async function inEdge(to, field, from, isStock = false) {
    const ids = [...new Set(from.flatMap((c) => markedIds(c)))];
    if (!ids.length) return;
    let hits;
    try {
      hits = await inDocs(to, field, ids);
    } catch (e) {
      errNote(to, field, from, e.message);
      return;
    }
    let isNew = 0;
    for (const doc of hits.values()) {
      const id = docId(doc);
      const st = state.get(to);
      if (st && (st.runner.has(id) || st.cascade.has(id) || st.cascadeStock.has(id))) continue;
      if (addCascade(to, doc, { kind: 'in', to, field, from }, isStock)) isNew++;
    }
    if (hits.size) note(to, field, from, hits.size, isNew);
  }

  // by-field edge: read a string field on the source docs, then read that
  // id straight out of the target collection
  async function byFieldEdge(to, field, from) {
    const links = new Set();
    for (const c of from) {
      const st = state.get(c);
      if (!st) continue;
      for (const id of markedIds(c)) {
        const doc = st.cache.get(id);
        const v = doc ? sval(doc, field) : null;
        if (v) links.add(v);
      }
    }
    if (!links.size) return;
    let n = 0, isNew = 0;
    for (const lid of links) {
      const doc = await docById(to, lid);
      if (!doc) continue;
      n++;
      const st = state.get(to);
      if (st && (st.runner.has(lid) || st.cascade.has(lid) || st.cascadeStock.has(lid))) continue;
      if (addCascade(to, doc, { kind: 'byField', to, field, from, link: lid })) isNew++;
    }
    if (n) note(to, field, from, n, isNew);
  }

  const PASSES = [
    // P1 — master-data dependents
    ['P1', [
      ['stock_levels', 'productId', ['products'], true],
      ['stock_levels', 'warehouseId', ['warehouses'], true],
      ['stock_bin_balances', 'productId', ['products'], true],
      ['stock_bin_balances', 'warehouseId', ['warehouses'], true],
      ['stock_movements', 'productId', ['products'], false],
      ['stock_movements', 'warehouseId', ['warehouses'], false],
      ['stock_transfers', 'sourceWarehouseId', ['warehouses'], false],
      ['stock_transfers', 'destinationWarehouseId', ['warehouses'], false],
      ['stock_transfers', 'productId', ['products'], false],
      ['inventory_reservations', 'productId', ['products'], false],
      ['inventory_reservations', 'salesOrderId', ['sales_orders'], false],
      ['stock_lots', 'productId', ['products'], false],
      ['serial_numbers', 'productId', ['products'], false],
      ['stocktakes', 'productId', ['products'], true],
      ['stocktakes', 'warehouseId', ['warehouses'], true],
      ['warehouse_zones', 'warehouseId', ['warehouses'], false],
      ['warehouse_bins', 'zoneId', ['warehouse_zones'], false],
      ['warehouse_bins', 'warehouseId', ['warehouses'], false],
      ['locations', 'warehouseId', ['warehouses'], false],
      ['supplier_prices', 'supplierId', ['suppliers'], false],
      ['supplier_prices', 'productId', ['products'], false],
      ['boms', 'productId', ['products'], false],
      ['bom_revisions', 'bomId', ['boms'], false],
      ['mrp_planned_orders', 'productId', ['products'], false],
      ['demand_forecasts', 'productId', ['products'], false],
      ['inspection_plans', 'productId', ['products'], false],
      ['quality_metrics', 'productId', ['products'], false],
      ['quality_inspections', 'productId', ['products'], false],
      ['maintenance_plans', 'assetId', ['assets'], false],
      ['maintenance_work_orders', 'assetId', ['assets'], false],
      ['depreciation_runs', 'assetId', ['assets'], false],
      ['blanket_orders', 'supplierId', ['suppliers'], false],
      ['blanket_orders', 'customerId', ['customers'], false],
      ['rfqs', 'supplierId', ['suppliers'], false],
      ['rfqs', 'customerId', ['customers'], false],
      ['customer_credit_reservations', 'customerId', ['customers'], false],
      ['spare_part_usage', 'sparePartId', ['spare_parts'], false],
      ['spare_part_usage', 'productId', ['products'], false],
      ['spare_part_usage', 'workOrderId', ['maintenance_work_orders'], false],
    ]],
    // P2 — procurement chain
    ['P2', [
      ['purchase_orders', 'requisitionId', ['purchase_requisitions'], false],
      ['purchase_orders', 'purchaseOrderId', ['purchase_requisitions'], false],
      ['purchase_orders', 'supplierId', ['suppliers'], false],
      ['goods_receipts', 'purchaseOrderId', ['purchase_orders'], false],
      ['purchase_returns', 'purchaseOrderId', ['purchase_orders'], false],
      ['purchase_returns', 'goodsReceiptId', ['goods_receipts'], false],
      ['supplier_invoices', 'purchaseOrderId', ['purchase_orders'], false],
      ['supplier_invoices', 'goodsReceiptId', ['goods_receipts'], false],
    ]],
    // P3 — production chain
    ['P3', [
      ['production_orders', 'productId', ['products'], false],
      ['production_orders', 'bomId', ['boms'], false],
      ['production_orders', 'salesOrderId', ['sales_orders'], false],
      ['production_stages', 'productionOrderId', ['production_orders'], false],
      ['ncrs', 'goodsReceiptId', ['goods_receipts'], false],
      ['ncrs', 'productionOrderId', ['production_orders'], false],
      ['ncrs', 'productId', ['products'], false],
      ['ncrs', 'lotNumber', ['stock_lots'], false],
      ['capas', 'ncrId', ['ncrs'], false],
      ['capas', 'productId', ['products'], false],
    ]],
    // P4 — sales chain
    ['P4', [
      ['quotations', 'customerId', ['customers'], false],
      ['sales_orders', 'customerId', ['customers'], false],
      ['sales_orders', 'quotationId', ['quotations'], false],
      ['sales_orders', 'quoteId', ['quotations'], false],
      ['deliveries', 'salesOrderId', ['sales_orders'], false],
      ['pick_lists', 'salesOrderId', ['sales_orders'], false],
      ['pick_lists', 'deliveryId', ['deliveries'], false],
      ['delivery_return_ledgers', 'deliveryId', ['deliveries'], false],
      ['delivery_return_ledgers', 'salesOrderId', ['sales_orders'], false],
      ['sales_returns', 'salesOrderId', ['sales_orders'], false],
      ['sales_returns', 'deliveryId', ['deliveries'], false],
      ['customer_invoices', 'salesOrderId', ['sales_orders'], false],
      ['customer_invoices', 'deliveryId', ['deliveries'], false],
      ['credit_notes', 'customerInvoiceId', ['customer_invoices'], false],
      ['credit_notes', 'invoiceId', ['customer_invoices'], false],
      ['dunning_notices', 'customerInvoiceId', ['customer_invoices'], false],
      ['dunning_notices', 'invoiceId', ['customer_invoices'], false],
      ['payments', 'invoiceId', ['customer_invoices', 'supplier_invoices'], false],
      ['payments', 'allocations.invoiceId', ['customer_invoices', 'supplier_invoices'], false],
      ['payments', 'customerInvoiceId', ['customer_invoices'], false],
      ['payments', 'supplierInvoiceId', ['supplier_invoices'], false],
      ['bank_transactions', 'matchedPaymentId', ['payments'], false],
    ]],
    // P5 — MRP
    ['P5', [
      ['mrp_results', 'productId', ['products'], false],
    ]],
  ];

  for (const [name, edges] of PASSES) {
    console.log(` ${name}:`);
    const before = edgeNotes;
    for (const [to, field, from, isStock] of edges) await inEdge(to, field, from, isStock);
    // mrp_runs is reached by reading a link field off the plans/results
    if (name === 'P5') await byFieldEdge('mrp_runs', 'mrpRunId', ['mrp_planned_orders', 'mrp_results']);
    if (!edgeNotes - before) console.log('   (no edge produced a hit)');
  }

  // P6 — accounting: journals over every marked id, then the balance cache rows
  console.log(' P6:');
  {
    const sources = [...state.keys()].filter((c) => state.get(c).runner.size || state.get(c).cascade.size || state.get(c).cascadeStock.size);
    await inEdge('journal_entries', 'sourceDocumentId', sources, false);
    await inEdge('journal_entries', 'reversesEntryId', ['journal_entries'], false);
    await inEdge('journal_entries', 'sourceDocumentId', ['depreciation_runs'], false);
    await byFieldEdge('journal_entries', 'journalEntryId', ['depreciation_runs']);

    // account_balances rows are the composite `${accountId}_${periodId}` cache
    // rows of the journal entries above; they may also hold real balances, so
    // they are reported apart, exactly like the stock rows.
    const jeSt = state.get('journal_entries');
    const links = new Map();
    if (jeSt) {
      for (const [id, rec] of [...jeSt.cascade, ...jeSt.runner]) {
        const doc = jeSt.cache.get(id);
        if (!doc) continue;
        const periodId = sval(doc, 'periodId');
        if (!periodId) continue;
        for (const line of arrVal(doc, 'lines')) {
          const accountId = strOf(line?.mapValue?.fields?.accountId);
          if (!accountId) continue;
          links.set(`${accountId}_${periodId}`, { fromJe: id });
        }
      }
    }
    let n = 0, isNew = 0;
    for (const [lid, meta] of links) {
      const doc = await docById('account_balances', lid);
      if (!doc) continue;
      n++;
      const st = state.get('account_balances');
      if (st && (st.runner.has(lid) || st.cascade.has(lid) || st.cascadeStock.has(lid))) continue;
      if (addCascade('account_balances', doc, { kind: 'composite', to: 'account_balances', from: ['journal_entries'], field: 'accountId_periodId', link: lid, viaJe: meta.fromJe }, true)) isNew++;
    }
    if (n) note('account_balances', 'accountId_periodId', ['journal_entries'], n, isNew);
  }

  // P7 — observability: audit trail and notifications referencing marked ids
  console.log(' P7:');
  {
    const sources = [...state.keys()];
    await inEdge('audit_logs', 'resourceId', sources, false);

    // notifications have no resourceId; a runner notification mentions the
    // runner record in its title/message/link text.
    const st = state.get('notifications');
    if (st) {
      const marked = new Set(allMarkedIds());
      let isNew = 0;
      for (const [id, doc] of st.cache) {
        if (st.runner.has(id) || st.cascade.has(id) || st.cascadeStock.has(id)) continue;
        const refs = walkStrings(doc.fields)
          .map(([, t]) => t)
          .flatMap((t) => [...marked].filter((m) => t.includes(m)));
        if (!refs.length) continue;
        if (addCascade('notifications', doc, { kind: 'textRef', to: 'notifications', from: ['*'], link: refs[0] })) isNew++;
      }
      if (isNew) note('notifications', 'text reference', ['*'], isNew, isNew);
    }
    await inEdge('documents', 'sourceDocumentId', sources, false);
    await inEdge('documents', 'relatedDocumentIds', sources, false);
  }

  // ---- phase 3: report ---------------------------------------------------
  const warnings = [];
  const totals = { runner: 0, cascade: 0, cascadeStock: 0, preserve: 0, total: 0 };
  const outCollections = {};

  console.log('');
  console.log('--- PHASE 3  per-collection classification ' + '-'.repeat(62));
  for (const coll of state.keys()) {
    const st = state.get(coll);
    if (!st.scanned) continue;
    const keep = preserveIds(coll);
    const total = totalOf(coll);
    totals.runner += st.runner.size;
    totals.cascade += st.cascade.size;
    totals.cascadeStock += st.cascadeStock.size;
    totals.preserve += keep.length;
    totals.total += total;
    const suspect = st.runner.size + st.cascade.size + st.cascadeStock.size;
    console.log(
      ` ${pad(coll, 26)} total ${lpad(total, 5)} | RUNNER ${lpad(st.runner.size, 4)}` +
      ` CASCADE ${lpad(st.cascade.size, 4)} CASCADE_STOCK ${lpad(st.cascadeStock.size, 4)}` +
      ` PRESERVE ${lpad(keep.length, 5)}` + (st.truncated ? '  [SCAN CAPPED]' : ''),
    );
    const show = (label, map, fmt) => {
      const items = [...map.entries()].slice(0, SAMPLES);
      for (const [id, v] of items) console.log(`      ${pad(label, 14)} ${pad(id, 26)} ${fmt(v)}`);
      if (map.size > SAMPLES) console.log(`      ${pad('', 14)} ... and ${map.size - SAMPLES} more`);
    };
    if (st.runner.size) show('RUNNER', st.runner, (v) => `[${v.tag} via ${v.kind}] ${v.field} = "${v.snippet}"`);
    if (st.cascade.size) show('CASCADE', st.cascade, (v) => v.edges.map((e) => e.field).join(','));
    if (st.cascadeStock.size) show('CASCADE_STOCK', st.cascadeStock, (v) => `qty=${v.quantity ?? 'n/a'} via ${v.edges.map((e) => e.field).join(',')}`);
    if (keep.length) {
      const ids = keep.slice(0, SAMPLES);
      console.log(`      ${pad('PRESERVE', 14)} ${ids.join(', ')}${keep.length > SAMPLES ? ` ... and ${keep.length - SAMPLES} more` : ''}`);
    }
    if (suspect > 0 && keep.length > 0 && suspect >= keep.length) {
      warnings.push(`${coll}: ${suspect} runner-made doc(s) vs only ${keep.length} preserved doc(s) — the majority of this collection is sweep data; check for over-matching before any removal.`);
    }
    if (suspect > 0 && keep.length === 0) {
      warnings.push(`${coll}: 100% runner-made (${suspect} doc(s), nothing preserved) — plausible for a runner-only collection, but confirm before any removal.`);
    }
    if (st.truncated) {
      warnings.push(`${coll}: the scan hit the ${SCAN_CAP}-doc cap, so PRESERVE is a lower bound and tagged docs past the cap may be invisible${coll === 'audit_logs' ? ' (the tag sits in the nested `details` map, which cannot be range-scanned — linkage by resourceId still applies)' : ''}.`);
    }
    outCollections[coll] = {
      total,
      scannedUpTo: st.truncated ? SCAN_CAP : total,
      truncated: st.truncated,
      runner: [...st.runner].map(([id, v]) => ({ id, tag: v.tag, kind: v.kind, field: v.field, snippet: v.snippet })),
      cascade: [...st.cascade].map(([id, v]) => ({ id, edges: v.edges })),
      cascadeStock: [...st.cascadeStock].map(([id, v]) => ({ id, quantity: v.quantity ?? null, edges: v.edges })),
      preserve: { count: keep.length, ids: keep },
    };
  }

  console.log('');
  console.log('--- TOTALS ' + '-'.repeat(88));
  console.log(`  RUNNER         ${lpad(totals.runner, 6)}   (tag carried in the record itself)`);
  console.log(`  CASCADE        ${lpad(totals.cascade, 6)}   (dependent of a runner root, no tag)`);
  console.log(`  CASCADE_STOCK  ${lpad(totals.cascadeStock, 6)}   (quantity-bearing rows for runner products/warehouses — review separately)`);
  console.log(`  PRESERVE       ${lpad(totals.preserve, 6)}   (genuine data, seed data, config, users, roles, settings, periods, chart)`);
  console.log(`  TOTAL          ${lpad(totals.total, 6)}   across ${Object.keys(outCollections).length} collections`);
  console.log(`  removal set    ${lpad(totals.runner + totals.cascade + totals.cascadeStock, 6)}   (RUNNER + CASCADE + CASCADE_STOCK)`);

  console.log('');
  console.log('--- WARNINGS (human look required) ' + '-'.repeat(63));
  if (!warnings.length) console.log('  none');
  for (const w of warnings) console.log('  ! ' + w);

  const payload = {
    tool: 'inventory-sweep-data',
    mode: 'inventory',
    readOnly: true,
    generatedAt: new Date().toISOString(),
    project: sa.project_id,
    resultsFile: RESULTS,
    collectionsSource: path.relative(ROOT, collFile),
    specOnlyCollections: SPEC_ONLY,
    scanCap: SCAN_CAP,
    sweepTags: tags,
    tagFamilies: TAG_FAMILIES.map((f) => ({ name: f.name, pattern: f.pattern })),
    matchingRule: 'case-sensitive token/prefix match: a tag must start the string or follow a non [A-Za-z0-9_] character; a code suffix after the tag is allowed (FINAL1P, UTDROPP)',
    totals,
    warnings,
    collections: outCollections,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log('');
  console.log(`JSON inventory written to ${OUT}`);
  console.log('No records were removed. This tool has no removal path; review the JSON, then author a separate wipe.');
  return 0;
}

// ================================================================ VERIFY
async function runVerify() {
  if (!fs.existsSync(OUT)) {
    console.error(`inventory: no inventory at ${OUT} — run without --verify first`);
    process.exit(2);
  }
  const inv = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  const litRe = buildMatchers(inv.sweepTags || []);
  console.log('='.repeat(100));
  console.log(' SWEEP DATA INVENTORY — VERIFY (read-only) — project ' + inv.project);
  console.log('='.repeat(100));
  console.log(` inventory : ${OUT}`);
  console.log(` generated : ${inv.generatedAt}`);
  console.log(` tags      : ${(inv.sweepTags || []).length} sweep tags + ${(inv.tagFamilies || []).map((f) => f.name).join(', ')}`);
  console.log(` rule      : ${inv.matchingRule}`);
  console.log('');

  let gone = 0, unjustified = 0, lostEdge = 0, ok = 0, errs = 0;
  const problems = [];
  const edgeMemo = new Map();

  for (const [coll, c] of Object.entries(inv.collections || {})) {
    // --- RUNNER: still exists and still carries its tag
    for (const r of c.runner || []) {
      let doc = null;
      try { doc = await docById(coll, r.id); } catch (e) { errs++; problems.push(`${coll}/${r.id}: read failed ${e.message.slice(0, 60)}`); continue; }
      if (!doc) { gone++; problems.push(`${coll}/${r.id}: no longer exists (was ${r.tag} via ${r.field})`); continue; }
      const hit = matchDoc(doc, litRe);
      if (!hit) { unjustified++; problems.push(`${coll}/${r.id}: still present but no longer matches any tag (was ${r.tag} via ${r.field} = "${r.snippet}")`); continue; }
      if (hit.tag !== r.tag) { unjustified++; problems.push(`${coll}/${r.id}: now matches ${hit.tag}, inventory says ${r.tag} — re-review`); continue; }
      ok++;
    }
    // --- CASCADE / CASCADE_STOCK: still exists and the edge still holds
    for (const rec of [...(c.cascade || []), ...(c.cascadeStock || [])]) {
      let doc = null;
      try { doc = await docById(coll, rec.id); } catch (e) { errs++; problems.push(`${coll}/${rec.id}: read failed ${e.message.slice(0, 60)}`); continue; }
      if (!doc) { gone++; problems.push(`${coll}/${rec.id}: no longer exists (was cascade via ${rec.edges.map((e) => e.field).join(',')})`); continue; }
      let held = false;
      for (const e of rec.edges) {
        try {
          if (e.kind === 'in') {
            const ids = (e.from || []).flatMap((src) => [
              ...((inv.collections[src]?.runner) || []).map((x) => x.id),
              ...((inv.collections[src]?.cascade) || []).map((x) => x.id),
              ...((inv.collections[src]?.cascadeStock) || []).map((x) => x.id),
            ]);
            if (!ids.length) continue;
            // one IN sweep per distinct edge, shared by every entry it covers —
            // without this the 80 audit-log entries would repeat the same
            // 34 chunked queries 80 times over
            const key = `${e.to}|${e.field}|${e.from.join(',')}`;
            if (!edgeMemo.has(key)) edgeMemo.set(key, await inDocs(e.to, e.field, ids));
            if (edgeMemo.get(key).has(rec.id)) { held = true; break; }
          } else if (e.kind === 'byField' || e.kind === 'composite') {
            const back = await docById(e.to, e.link);
            if (back) { held = true; break; }
          } else if (e.kind === 'textRef') {
            const strings = walkStrings(doc.fields).map(([, t]) => t).join(' | ');
            if (strings.includes(e.link)) { held = true; break; }
          }
        } catch (er) { errs++; problems.push(`${coll}/${rec.id}: edge ${e.to}.${e.field} check failed ${er.message.slice(0, 60)}`); }
      }
      if (!held) { lostEdge++; problems.push(`${coll}/${rec.id}: still present but no reference edge holds any more (was ${rec.edges.map((e) => e.to + '.' + e.field).join(',')})`); continue; }
      ok++;
    }
  }

  console.log(` checked        : ${ok + gone + unjustified + lostEdge} inventory entries (${errs} read error(s))`);
  console.log(` still valid    : ${ok}`);
  console.log(` already gone   : ${gone}`);
  console.log(` unjustified    : ${unjustified}   (present but the tag no longer matches)`);
  console.log(` edge lost      : ${lostEdge}   (present but the reference edge no longer holds)`);
  console.log('');
  if (problems.length) {
    console.log('--- PROBLEMS (the inventory is stale for these entries) ' + '-'.repeat(41));
    for (const p of problems) console.log('  ! ' + p);
  } else {
    console.log('--- PROBLEMS ' + '-'.repeat(79));
    console.log('  none — every inventoried id still exists and still matches its justification.');
  }
  const bad = gone + unjustified + lostEdge + errs;
  console.log('');
  console.log(bad
    ? `VERIFY FAILED: ${bad} entr(ies) need a human look before any wipe.`
    : 'VERIFY OK: the inventory is current. No records were removed by this tool.');
  return bad ? 1 : 0;
}

process.exit(VERIFY ? await runVerify() : await runInventory());
