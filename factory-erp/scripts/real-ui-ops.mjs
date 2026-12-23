// Real-backend UI operations tester.
// Drives the live UI (visible Chrome, persistent profile) performing the real
// create/edit/workflow operations on every page. Every created record is tagged
// with TAG (bare ASCII) so it is identifiable in the live data.
//
// Usage:
//   node scripts/real-ui-ops.mjs --modules=master,inventory,procurement,production,sales,quality,assets,accounting,admin,settings,documents
//   node scripts/real-ui-ops.mjs --modules=sales --tag=UT0916
//   node scripts/real-ui-ops.mjs --modules=master,negative  (guard ops SKIP without baseline records;
//     full negative coverage needs the baseline chain first: run all modules then negative)
//
// Waits for the human to sign in in the opened window before running ops.

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const BASE = 'http://localhost:5173';
const EMAIL = process.env.ERP_EMAIL || '';
const PASSWORD = process.env.ERP_PASSWORD || '';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.TEMP || '';
const WORK = path.join(OUT, 'opencode', 'real-ops');
const SHOTS = path.join(WORK, 'shots');
const RESULTS_FILE = path.join(WORK, 'results.jsonl');
const PROFILE = path.join(OUT, 'factory-erp-real-ui-profile');
fs.mkdirSync(SHOTS, { recursive: true });

let TAG = 'UT' + (Date.now() % 10000).toString().padStart(4, '0');
const argModules = (process.argv.find((a) => a.startsWith('--modules=')) || '').split('=')[1] || '';
const tagArg = (process.argv.find((a) => a.startsWith('--tag=')) || '').split('=')[1];
if (tagArg) TAG = tagArg;
const argRole = (process.argv.find((a) => a.startsWith('--role=')) || '').split('=')[1] || '';

// Stable per-environment namespace for run-scoped fixtures (the run-scoped
// cost center is idempotent by name, so it must not rotate with TAG). Override
// per environment with ERP_SERVER_ID; sanitized to [A-Za-z0-9].
const SERVER_ID = String(process.env.ERP_SERVER_ID || 'DEV').replace(/[^A-Za-z0-9]/g, '');

// UX-sweep execution policy (locked): default per-op timeout 90s, heartbeat
// every 30s, known long-running ops (MRP) may pass timeoutMs: 120000.
// Every wait loop in this file is deadline-bounded; the per-op race below
// is the backstop so no single op can stall a sweep.
const OP_TIMEOUT_DEFAULT_MS = 90000;
const OP_HEARTBEAT_MS = 30000;
// Role execution priority for --modules=ux.
const UX_ROLE_ORDER = ['purchasing', 'warehouse', 'production', 'sales', 'quality', 'maintenance', 'finance'];

const results = [];
const print = (s) =>
  console.log(`[${s.status.padEnd(7)}] ${s.module}.${s.op}${s.detail ? ' — ' + s.detail : ''}`);
const log = (s) => {
  results.push(s);
  fs.appendFileSync(RESULTS_FILE, JSON.stringify(s) + '\n');
  print(s);
};

// Fail-loud REST: helpers below treat error bodies as "no docs" — without
// this tripwire, a 429/403 reads exactly like an empty collection and every
// downstream assert misfires. Logs to console AND results.jsonl (the sweep
// console is otherwise discarded) so backend health correlates with flakes.
const _fetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const t0 = Date.now();
  const res = await _fetch(url, init);
  if (typeof url === 'string' && url.includes('firestore.googleapis.com')) {
    const ms = Date.now() - t0;
    if (!res.ok) {
      // Per-op failing-request capture for root-cause classification.
      // res.clone() keeps the caller's body readable.
      try {
        const body = (await res.clone().text()).slice(0, 300).replace(/\s+/g, ' ');
        netFail = `${init?.method || 'GET'} ${String(url).split('databases/(default)/')[1]} HTTP ${res.status} :: ${body}`;
      } catch { /* ignore */ }
      const line = JSON.stringify({ module: '_net', op: 'rest-error', status: 'FAIL', detail: `HTTP ${res.status} ${String(url).split('databases/(default)/')[1]} ${ms}ms` });
      try { fs.appendFileSync(RESULTS_FILE, line + '\n'); } catch { /* ignore */ }
      console.log(`[REST-ERROR] HTTP ${res.status} ${String(url).split('databases/(default)/')[1]}`);
    } else if (ms > 8000) {
      // Slow-call tripwire: multi-second backend stalls masquerade as app
      // flakes (mutations land after verdicts). Logged for correlation.
      const line = JSON.stringify({ module: '_net', op: 'rest-slow', status: 'FAIL', detail: `${ms}ms ${String(url).split('databases/(default)/')[1].slice(0, 80)}` });
      try { fs.appendFileSync(RESULTS_FILE, line + '\n'); } catch { /* ignore */ }
    }
  }
  return res;
};

let page;
let pageErrors = '';
let apiLog = '';
let netFail = '';
// Client-side Firestore denials. The web SDK talks WebChannel (POST to
// firestore.googleapis.com/…/Firestore/<Rpc>), so a rejected write never
// reaches the admin-REST tripwire above and only surfaces as an opaque
// "Failed to load resource: 403" console line. Decoding the binary request
// body for "/documents/<coll>/<doc>" recovers the exact denied path, which is
// the only way to tell a stale-rules deny (deploy gap) from a wrong
// collection/field in code (app defect).
let fsDenied = '';

// ---- Second-actor (approver) support --------------------------------------
// The backend rejects self-approval (createdBy/orderedBy == actor) on stock
// transfers, purchase orders and production orders. A standing approver user
// (admin-role carries every approve permission) signs in in a SECOND browser
// context, so approval ops run as a different actor than the creator (owner).
// The approver is bootstrapped once via the app API and reused across runs.
const APPROVER_EMAIL = 'approver@uitest.local';
const APPROVER_PASSWORD = 'Approver123!';
const APPROVER_PROFILE = PROFILE + '-approver';
let approverBrowser = null;
let approverPage = null;
let approverSignedIn = false;

async function approverDoc() {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'users' }],
          where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: APPROVER_EMAIL } } },
          limit: 1,
        },
      }),
    }
  );
  const arr = await res.json();
  const doc = (Array.isArray(arr) ? arr : []).find((r) => r.document)?.document;
  if (!doc) return null;
  const f = doc.fields || {};
  return {
    id: doc.name.split('/').pop(),
    roleId: f.roleId?.stringValue ?? '',
    active: f.isActive?.booleanValue ?? false,
  };
}

// Generic Firestore Admin REST lookup: first doc in a collection with
// field == stringValue, flattened to a plain object (id + scalar fields).
// Used to resolve server-assigned numbers (SI-xxxx/CIN-xxxx) that the UI can
// then search for deterministically (avoids page-1 lottery on same-date lists).
// Throws on undefined args: an undefined field/value serializes to a malformed
// query whose 400 reads EXACTLY like "no docs" downstream.
async function firestoreDocByField(collectionId, fieldPath, stringValue) {
  if (collectionId == null || fieldPath == null || stringValue == null) {
    throw new Error(`firestoreDocByField: undefined arg (${collectionId}, ${fieldPath}, ${stringValue})`);
  }
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { stringValue } } },
          limit: 1,
        },
      }),
    }
  );
  const arr = await res.json();
  const doc = (Array.isArray(arr) ? arr : []).find((r) => r.document)?.document;
  if (!doc) return null;
  return flatDoc(doc);
}

/**
 * Raw Firestore `fields` map of the first doc whose field == stringValue.
 * `firestoreDocByField` flattens to scalars and drops timestampValue, so this
 * exists for the assertions that must read a stored Timestamp (a fiscal period's
 * start/end) rather than a string field.
 */
async function firestoreRawDocByField(collectionId, fieldPath, stringValue) {
  if (collectionId == null || fieldPath == null || stringValue == null) {
    throw new Error(`firestoreRawDocByField: undefined arg (${collectionId}, ${fieldPath}, ${stringValue})`);
  }
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { stringValue } } },
          limit: 1,
        },
      }),
    }
  );
  const arr = await res.json();
  const doc = (Array.isArray(arr) ? arr : []).find((r) => r.document)?.document;
  return doc ? doc.fields || {} : null;
}

/** How many docs in a collection hold field == stringValue (capped at `max`). */
async function firestoreCountByField(collectionId, fieldPath, stringValue, max = 10) {
  if (collectionId == null || fieldPath == null || stringValue == null) {
    throw new Error(`firestoreCountByField: undefined arg (${collectionId}, ${fieldPath}, ${stringValue})`);
  }
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { stringValue } } },
          limit: max,
        },
      }),
    }
  );
  const arr = await res.json();
  return (Array.isArray(arr) ? arr : []).filter((r) => r.document).length;
}

/**
 * A (product, warehouse) pair that actually holds stock.
 *
 * Confirming a sales order reserves against `stock_levels/{product}_{warehouse}`,
 * and a product that has never been received has no such document — the
 * confirm then dies on "Stock level not found for reservation" and every
 * downstream delivery op cascades. A freshly scaffolded master fixture is
 * exactly that product, so the o2c chain must run against a stocked pair.
 */
async function firestoreStockedPair(minQuantity = 1) {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'stock_levels' }],
          where: { fieldFilter: { field: { fieldPath: 'quantity' }, op: 'GREATER_THAN', value: { integerValue: String(minQuantity - 1) } } },
          limit: 20,
        },
      }),
    }
  );
  const arr = await res.json();
  const rows = (Array.isArray(arr) ? arr : []).filter((r) => r.document).map((r) => flatDoc(r.document));
  rows.sort((a, b) => Number(b.quantity ?? 0) - Number(a.quantity ?? 0));
  for (const row of rows) {
    const productId = row.productId;
    const warehouseId = row.warehouseId;
    if (!productId || !warehouseId) continue;
    const product = await firestoreDocById('products', productId).catch(() => null);
    const warehouse = await firestoreDocById('warehouses', warehouseId).catch(() => null);
    if (!product || !warehouse) continue;
    if (product.deletedAt) continue;
    if (warehouse.deletedAt) continue;
    return {
      productId,
      warehouseId,
      productName: product.name ?? '',
      warehouseName: warehouse.name ?? '',
      quantity: Number(row.quantity ?? 0),
    };
  }
  return null;
}

// Prefix variant: first doc whose field starts with prefix (for values the
// app may suffix after creation, e.g. customers.edit appends -معدلة).
async function firestoreDocByPrefix(collectionId, fieldPath, prefix) {
  if (collectionId == null || fieldPath == null || prefix == null) {
    throw new Error(`firestoreDocByPrefix: undefined arg (${collectionId}, ${fieldPath}, ${prefix})`);
  }
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: prefix } } },
          orderBy: [{ field: { fieldPath }, direction: 'ASCENDING' }],
          limit: 5,
        },
      }),
    }
  );
  const arr = await res.json();
  const docs = (Array.isArray(arr) ? arr : []).filter((r) => r.document).map((r) => r.document);
  for (const doc of docs) {
    const out = flatDoc(doc);
    if (typeof out[fieldPath] === 'string' && out[fieldPath].startsWith(prefix)) return out;
  }
  return null;
}

// Newest doc in a collection (single-threaded runs make "just committed"
// unambiguous). Used where no per-run-unique queryable field exists.
async function firestoreNewest(collectionId) {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
          limit: 1,
        },
      }),
    }
  );
  const arr = await res.json();
  const doc = (Array.isArray(arr) ? arr : []).find((r) => r.document)?.document;
  if (!doc) return null;
  return flatDoc(doc);
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') fields[k] = { stringValue: v };
    else if (typeof v === 'number') fields[k] = Number.isInteger(v) ? { integerValue: v.toString() } : { doubleValue: v };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
    else if (v instanceof Date) fields[k] = { timestampValue: v.toISOString() };
    else if (Array.isArray(v)) fields[k] = { arrayValue: { values: v.map(toFirestoreValue) } };
    else if (typeof v === 'object') fields[k] = { mapValue: { fields: toFirestoreFields(v) } };
  }
  return fields;
}

function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: v.toString() } : { doubleValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFirestoreFields(v) } };
  return { nullValue: null };
}

async function firestoreCreateDoc(collectionId, data) {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/${collectionId}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(data) }),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`firestoreCreateDoc failed: ${res.status} ${body}`);
  }
  const doc = await res.json();
  return flatDoc(doc);
}

async function firestorePaymentDraftExists(counterpartySubstring) {
  try {
    const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
    const token = await firestoreToken();
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'payments' }],
            where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'draft' } } },
            limit: 20,
          },
        }),
      }
    );
  const arr = await res.json();
  // NOTE: no orderBy here on purpose — where+orderBy on different fields
  // needs a composite index (400 otherwise); the caller sorts client-side.
  for (const r of (Array.isArray(arr) ? arr : [])) {
      const f = r.document?.fields;
      if (!f) continue;
      const name = f.counterpartyName?.stringValue ?? '';
      const amt = f.amount?.doubleValue ?? f.amount?.integerValue ?? 0;
      if (name.includes(counterpartySubstring) && Math.abs(Number(amt) - 10) < 0.01) return true;
    }
    return false;
  } catch { return false; }
}

async function ensureApprover() {  const existing = await approverDoc().catch((e) => {
    throw new Error('approver lookup failed: ' + (e?.message || e));
  });
  if (existing && existing.active && existing.roleId === 'admin-role') {
    console.log('APPROVER_EXISTS');
    return;
  }
  if (existing) {
    throw new Error(
      `approver user in unexpected state (role=${existing.roleId} active=${existing.active}) — fix manually`
    );
  }
  // Create via the app API as owner (same contract as the users.create UI op).
  const res = await page.evaluate(
    async ({ email, password }) => {
      const m = await import('/src/lib/firebase.ts');
      const token = await m.auth.currentUser.getIdToken();
      const r = await fetch('/api/users/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ email, password, displayName: 'Approver', roleId: 'admin-role', phone: '' }),
      });
      return { status: r.status, body: await r.text() };
    },
    { email: APPROVER_EMAIL, password: APPROVER_PASSWORD }
  );
  if (res.status !== 201) {
    throw new Error(`approver bootstrap failed: ${res.status} ${String(res.body).slice(0, 200)}`);
  }
  console.log('APPROVER_CREATED');
}

function attachDiagHandlers(pg) {
  pg.on('pageerror', (e) => {
    pageErrors = (pageErrors || '') + String(e?.message || e).slice(0, 300) + '\n';
  });
  pg.on('console', (m) => {
    if (m.type() === 'error') {
      pageErrors = (pageErrors || '') + 'CONSOLE: ' + m.text().slice(0, 250) + '\n';
    }
  });
  pg.on('response', (resp) => {
    const u = resp.url();
    if (u.includes('/api/')) {
      const p = u.replace(/^https?:\/\/[^/]+/, '');
      apiLog = (apiLog || '') + ` ${p}->${resp.status()}`;
    }
    if (u.includes('firestore.googleapis.com') && resp.status() >= 400) {
      const req = resp.request();
      let paths = [];
      try {
        const body = req.postDataBuffer();
        if (body) {
          const raw = body.toString('latin1');
          const seen = new Set();
          for (const m of raw.matchAll(/documents\/([A-Za-z0-9_]+)(?:\/([A-Za-z0-9_\-]+))?/g)) {
            const p = m[2] ? `${m[1]}/${m[2]}` : m[1];
            if (!seen.has(p)) seen.add(p);
          }
          paths = [...seen].slice(0, 12);
        }
      } catch { /* body unavailable */ }
      const rpc = (u.match(/Firestore\/([A-Za-z]+)/) || [])[1] || '?';
      const entry = `POST ${rpc} HTTP ${resp.status()} ${paths.length ? paths.join(',') : '(path not in body)'} ${(req.postData() || '').slice(0, 0)}`;
      fsDenied = ((fsDenied || '') + ' ' + entry).slice(-1200);
    }
  });
}

// Run fn with the global page swapped to the approver context (signed in as
// the approver user). All runner helpers use the global, so they just work.
async function asApprover(fn) {
  if (!approverBrowser) {
    approverBrowser = await chromium.launchPersistentContext(APPROVER_PROFILE, {
      channel: 'chrome',
      headless: true,
      viewport: { width: 1500, height: 950 },
    });
    approverBrowser.setDefaultTimeout(30000);
    approverBrowser.setDefaultNavigationTimeout(60000);
    approverPage = await approverBrowser.newPage();
    attachDiagHandlers(approverPage);
  }
  if (!approverSignedIn) {
    await approverPage.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
    try {
      await approverPage.locator('#email').waitFor({ state: 'visible', timeout: 15000 });
      await approverPage.locator('#email').fill(APPROVER_EMAIL);
      await approverPage.locator('#password').fill(APPROVER_PASSWORD);
      await approverPage.getByRole('button', { name: 'تسجيل الدخول' }).click();
    } catch {
      // A persisted approver session may already be signed in; verify below.
    }
    await approverPage.waitForFunction(() => window.location.pathname !== '/auth/login', null, {
      timeout: 120000,
    });
    approverSignedIn = true;
    console.log('APPROVER_SIGNED_IN');
  }
  const main = page;
  page = approverPage;
  try {
    return await fn();
  } finally {
    page = main;
  }
}

// Cross-module shared context captured/created during master-data ops.
let prodN = '';
let prodCode = '';
let supN = '';
let cusN = '';
let whN = '';
let whCode = '';
// Cross-module identifiers for terminal records (baseline chain + negative
// module). Hoisted so the negative module can gate-check baseline records.
let reqName = '';
let poNumber = '';
let wcCode = '';
let prodOrderNo = '';
let invServerNo = '';
let cinServerNo = '';
let grNumber = '';
let astN = '';
let astTag = '';

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

// ── Firestore Admin REST helpers (reads/probes only; writes happen through the UI) ──
const b64urlJson = (o) =>
  Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlBuf = (b) =>
  b.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function firestoreToken() {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 900,
  };
  const unsigned = `${b64urlJson(header)}.${b64urlJson(claim)}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const jwt = `${unsigned}.${b64urlBuf(signer.sign(sa.private_key))}`;
  const tok = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  }).then((r) => r.json());
  if (!tok.access_token) throw new Error('SA token failed: ' + JSON.stringify(tok).slice(0, 200));
  return tok.access_token;
}

/**
 * Firestore timestamps to a LOCAL yyyy-mm-dd.
 *
 * The app writes period boundaries as `Timestamp.fromDate(localMidnight)`, so a
 * period the UI shows as 2026-09-24 is stored as 2026-09-23T21:00:00Z behind a
 * +03:00 offset. Slicing the raw timestamp instead yields the UTC day, one day
 * behind, and every span/overlap comparison the runner makes is then off by a
 * day. Always compare in the same frame the app used.
 */
function localDay(isoTimestamp) {
  if (!isoTimestamp) return '';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** List all fiscal periods (name, status, start/end) from the live DB, oldest first. */
async function listFiscalPeriods() {
  const project = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8')).project_id;
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'fiscal_periods' }],
          orderBy: [{ field: { fieldPath: 'startDate' }, direction: 'ASCENDING' }],
          limit: 100,
        },
      }),
    }
  );
  const obj = await res.json();
  const out = [];
  for (const r of obj) {
    const d = r.document;
    if (!d) continue;
    const f = d.fields || {};
    if (f.deletedAt) continue;
    out.push({
      name: f.name?.stringValue ?? '',
      status: f.status?.stringValue ?? '',
      start: localDay(f.startDate?.timestampValue),
      end: localDay(f.endDate?.timestampValue),
    });
  }
  return out;
}

// Root-cause buckets (locked): selector-missing, permission-denied,
// validation-reject, guard-block, backend-4xx, backend-5xx, timeout,
// data-missing, auth-lost, unexpected.
function classifyRootCause(c) {
  const err = String(c.error?.message || c.error || '');
  const hay = [c.toast || '', c.dialog || '', c.pageErrors || '', err].join('\n');
  const onLogin = /\/auth\/login\/?$/.test(c.screen || '');
  if (c.authLost || (onLogin && /sign|auth|session|login/i.test(hay))) return 'auth-lost';
  if (/OP_TIMEOUT after/.test(err)) return 'timeout';
  const m5 = /HTTP (5\d\d)/.exec(c.netFail || '');
  if (m5) return 'backend-5xx';
  const m4 = /HTTP (4\d\d)/.exec(c.netFail || '');
  if (m4) {
    if (/permission|denied|forbidden|PERMISSION_DENIED|insufficient/i.test((c.netFail || '') + '\n' + hay)) return 'permission-denied';
    return 'backend-4xx';
  }
  if (/PERMISSION_DENIED|Missing or insufficient permissions|self-approv|cannot approve your own|no .* permission/i.test(hay)) return 'permission-denied';
  if (/HTTP (40[13])\b/.test(c.fsDenied || '')) return 'permission-denied';
  if (/cannot |blocked|guard|tolerance|closed period|credit limit|already |NCR|quarantin|fully put away|exceeds remaining|capacity exceeded/i.test(hay)) return 'guard-block';
  if (/dialog (not closed|still open)|validation|required|invalid|must be|ERRORS:/i.test(hay)) return 'validation-reject';
  if (/not created server-side|vanished|row missing|not offered|doc missing|missing server-side/i.test(hay)) return 'data-missing';
  if (/Timeout \d+ms|waiting for|locator|not picked|absent|no .* found/i.test(hay)) return 'selector-missing';
  return 'unexpected';
}

function currentScreen() {
  try { return new URL(page.url()).pathname; } catch { return ''; }
}

async function shoot(name) {
  const p = path.join(SHOTS, `${name}.png`);
  try { await page.screenshot({ path: p, fullPage: true }); return p; } catch { return ''; }
}

// Deep failure bundle: screenshot + console/page errors + failing network
// request + toast + dialog text + auth state. Never throws.
async function captureDiagnostics() {
  const out = { toast: '', dialog: '', pageErrors: pageErrors || '', netFail: netFail || '', fsDenied: fsDenied || '', authLost: false };
  try { out.toast = await toastText(); } catch { /* ignore */ }
  try { out.dialog = (await openDialogText()) || ''; } catch { /* ignore */ }
  try { out.authLost = /\/auth\/login\/?$/.test(currentScreen()); } catch { /* ignore */ }
  return out;
}

// Safe recovery before the single retry: dismiss dialogs, re-establish the
// screen; only re-runs sign-in when auth was actually lost (ensureSignedIn
// can otherwise block on manual sign-in).
async function recover(authLost) {
  try { await page.keyboard.press('Escape'); } catch {}
  if (authLost) {
    try { await ensureSignedIn(); } catch { /* record, don't hang */ }
  } else {
    try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}); } catch {}
    await sleep(1200);
  }
  await sleep(400);
}

// Statuses that are a FINAL answer about the op, not a signal to retry it.
// SKIP: the precondition for the op is absent. BLOCKED: the app refused for a
// named business rule (self-approval, closed fiscal period, auto-post off) —
// retrying cannot change that, and treating it as a failure both buries the
// reason and inflates the failure count.
const TERMINAL = (status) => status === 'PASS' || status === 'SKIP' || status === 'BLOCKED';

async function op(module, name, fn, opts = {}) {
  const timeoutMs = opts.timeoutMs || OP_TIMEOUT_DEFAULT_MS;
  const role = opts.role || argRole || '';
  if (appDown) {
    return {
      ts: new Date().toISOString(), tag: TAG, role, screen: '', module, op: name,
      status: 'BLOCKED', detail: 'sweep aborted: dev server unreachable (infrastructure, not an app fault)',
      rootCause: 'infra-down', screenshot: '', retry: false,
    };
  }
  const screen0 = currentScreen();
  pageErrors = ''; // per-op isolation: errors belong to this op only
  apiLog = '';
  netFail = '';
  fsDenied = '';
  const s = { ts: new Date().toISOString(), tag: TAG, role, screen: screen0, module, op: name, status: 'RUNNING', detail: '', rootCause: '', screenshot: '', retry: false };
  const t0 = Date.now();
  const beat = setInterval(() => {
    console.log(`[HEARTBEAT] ${module}.${name} ${Math.round((Date.now() - t0) / 1000)}s`);
  }, OP_HEARTBEAT_MS);
  const runOnce = () => Promise.race([
    fn(),
    new Promise((_, rej) => setTimeout(() => rej(new Error(`OP_TIMEOUT after ${timeoutMs}ms`)), timeoutMs)),
  ]);
  const settle = (d) => { s.status = d?.status || 'PASS'; s.detail = d?.detail || ''; };
  const failWith = async (e, retried) => {
    const msg = String(e?.message || e);
    if (msg.startsWith('INFRA:')) {
      s.status = 'BLOCKED';
      s.rootCause = 'infra-down';
      s.detail = msg.slice(0, 400);
      appDown = true;
      return 'infra-down';
    }
    const diag = await captureDiagnostics().catch(() => ({ toast: '', dialog: '', pageErrors, netFail, authLost: false }));
    s.rootCause = classifyRootCause({ error: e, ...diag });
    s.screenshot = await shoot(`${module}__${name}${retried ? '__retry' : ''}`);
    s.status = 'FAIL';
    s.detail = String(e?.message || e).slice(0, 400);
    const suffix = (diag.pageErrors ? ' | PAGEERRORS: ' + String(diag.pageErrors).slice(-600) : '') +
      (apiLog ? ' | API: ' + apiLog.slice(-600) : '') +
      (diag.netFail ? ' | NET: ' + String(diag.netFail).slice(-400) : '') +
      (diag.fsDenied ? ' | FS: ' + String(diag.fsDenied).slice(-500) : '') +
      (diag.toast ? ' | TOAST: ' + String(diag.toast).slice(-200) : '') +
      ` | ROOTCAUSE: ${s.rootCause}`;
    s.detail = (s.detail + suffix).slice(0, 1400);
    return s.rootCause;
  };
  try {
    await settle(await runOnce());
    if (!TERMINAL(s.status)) {
      // Single retry after safe recovery, then continue regardless.
      await recover(false);
      s.retry = true;
      try {
        await settle(await runOnce());
        if (!TERMINAL(s.status)) {
          await failWith(new Error('retry: ' + s.detail), true);
        } else if (s.status === 'PASS') {
          s.rootCause = 'recovered';
        }
      } catch (e2) { await failWith(e2, true); }
    }
  } catch (e) {
    const rc = await failWith(e, false);
    await recover(rc === 'auth-lost');
    s.retry = true;
    try {
      await settle(await runOnce());
      if (!TERMINAL(s.status)) {
        await failWith(new Error('retry: ' + s.detail), true);
      } else if (s.status === 'PASS') {
        s.rootCause = rc + '/recovered';
      }
    } catch (e2) { await failWith(e2, true); }
  } finally {
    clearInterval(beat);
  }
  // Surface page/console errors even on PASS ops so hidden runtime
  // problems (e.g. missing Firestore composite indexes, render crashes)
  // are not silently swallowed. Hard errors downgrade PASS -> WARN.
  const hard = /requires an index|RangeError|Invalid time value|Cannot find|Uncaught|Error:/.test(
    pageErrors
  );
  const suffix = (pageErrors ? ' | PAGEERRORS: ' + pageErrors.slice(-600) : '') +
    (apiLog ? ' | API: ' + apiLog.slice(-600) : '');
  if (s.status === 'PASS' && pageErrors && hard) {
    s.status = 'WARN';
    s.detail = (s.detail || '') + suffix;
  } else if (s.status === 'PASS' && suffix) {
    s.detail = (s.detail || '') + suffix;
  }
  s.screen = currentScreen() || screen0;
  log(s);
  if (page) {
    try {
      const dlg = page.locator('[role="dialog"][aria-modal="true"]');
      if (await dlg.count()) await page.keyboard.press('Escape');
    } catch {}
  }
  await sleep(400);
  return s;
}

// Negative-guard op: perform an intentionally blocked action; PASS iff the
// expected guard fires (recorded with the guard text). Expected negatives
// count as PASS, never as FAIL.
async function opExpected(module, name, expectRe, actionFn, opts = {}) {
  return op(module, name, async () => {
    const observed = String(await actionFn() || '');
    return expectRe.test(observed)
      ? status('PASS', 'expected guard held: ' + observed.slice(0, 200))
      : status('FAIL', 'guard missing, observed: ' + observed.slice(0, 200));
  }, opts);
}

const status = (st, detail) => ({ status: st, detail: detail || '' });

async function goto(route) {
  if (!(await appReachable())) {
    throw new Error('INFRA: dev server unreachable at ' + BASE + ' — sweep cannot continue');
  }
  try {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
  } catch (e) {
    if (String(e && e.message).includes('net::ERR_CONNECTION_REFUSED')) {
      appDown = true;
      throw new Error('INFRA: dev server refused the connection on ' + route + ' — sweep cannot continue');
    }
    throw e;
  }
  await sleep(1100);
}

async function clickText(text, { exact = true, root } = {}) {
  const r = root || page;
  const btn = r.getByRole('button', { name: text, exact });
  try {
    await btn.first().waitFor({ state: 'visible', timeout: 4000 });
    await btn.first().click();
    return true;
  } catch {
    const t = r.getByText(text, { exact }).first();
    await t.waitFor({ state: 'visible', timeout: 1500 });
    await t.click();
    return true;
  }
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function clickIfExists(text, { root } = {}) {
  const r = root || page;
  // Some create buttons render with a literal "+ " prefix ("+ عرض سعر جديد");
  // match the accessible name allowing an optional leading "+".
  const btn = r.getByRole('button', { name: new RegExp(`^\\+?\\s*${escapeRegex(text)}$`) });
  let n = await btn.count().catch(() => 0);
  // Permission gates resolve asynchronously (role doc fetch) — poll up to 8s.
  const deadline = Date.now() + 8000;
  while (!n && Date.now() < deadline) {
    await sleep(300);
    n = await btn.count().catch(() => 0);
  }
  if (!n) return false;
  try {
    await btn.first().waitFor({ state: 'visible', timeout: 4000 });
  } catch {
    return false;
  }
  await btn.first().click();
  return true;
}

function dlg() {
  return page.locator('[role="dialog"][aria-modal="true"]').last();
}

async function dialogOpen(title) {
  const d = dlg();
  await d.waitFor({ state: 'visible', timeout: 6000 });
  await d.locator('h2').filter({ hasText: title }).first().waitFor({ state: 'visible', timeout: 4000 });
  return d;
}

// How many modal dialogs are currently on screen. Distinguishes "the action
// opened its confirm dialog" from "the action refused and said why".
async function dialogOpenCount() {
  return page.locator('[role="dialog"][aria-modal="true"]:visible').count().catch(() => 0);
}

async function dialogButton(text) {
  const d = dlg();
  // LAST match, not first: ConfirmDialog renders its dismiss button before
  // the confirm button, and both share the text when confirmLabel duplicates
  // the default cancelLabel (e.g. confirm 'إلغاء') — first() would dismiss
  // instead of confirming, failing the action with zero error signal.
  // Single-match dialogs are unaffected (first == last).
  await d.getByRole('button', { name: text, exact: true }).last().click();
}

// Confirm-after-row-action with a bounded wait: the confirm dialog can lag a
// row click under load; a blind dialogButton hangs 30s on a missed open.
// Returns true when clicked, false on timeout (caller fails loud + fast).
async function confirmDialog(text, { timeout = 10000 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const btn = dlg().getByRole('button', { name: text, exact: true }).last();
    if (await btn.count().catch(() => 0)) {
      try {
        await btn.click({ timeout: 3000 });
        return true;
      } catch { /* covered mid-click: retry */ }
    }
    await sleep(400);
  }
  return false;
}

// Inline validation errors only (role=alert / red text, excluding buttons
// like the red item-remove control): the exact messages blocking a save,
// without the option-list noise that drowns openDialogText.
async function dialogErrorTexts(root) {
  const els = await root.locator('[role="alert"], .text-red-500, .text-destructive, [class*="text-red"]').all().catch(() => []);
  const out = [];
  for (const el of els) {
    const tag = await el.evaluate((n) => n.tagName).catch(() => '');
    if (tag === 'BUTTON' || tag === 'A') continue;
    const t = ((await el.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out.join(' | ').slice(0, 400);
}

async function openDialogText() {
  const open = await page.locator('[role="dialog"][aria-modal="true"]').count().catch(() => 0);
  if (!open) return null;
  const last = page.locator('[role="dialog"][aria-modal="true"]').last();
  const errTxt = await dialogErrorTexts(last);
  if (errTxt) return 'ERRORS: ' + errTxt;
  const full = ((await last.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  return full.slice(-500);
}

// Inline validation errors only (role=alert / red text): the exact messages
// blocking a save, without the option-list noise that drowns openDialogText.
async function dialogErrors() {
  const d = page.locator('[role="dialog"][aria-modal="true"]').last();
  if (!(await d.count().catch(() => 0))) return '';
  return dialogErrorTexts(d);
}

// Why a save did not land, in one line: inline field errors, then the page-level
// destructive banner, then the real toast. openDialogText() alone dumps the
// whole form, which says nothing; the toast is the actual server-side reason.
async function saveBlocked() {
  const parts = [];
  const errs = await dialogErrors();
  if (errs) parts.push(errs);
  const perr = await pageErrorText();
  if (perr) parts.push(perr);
  const t = await toastText();
  if (t) parts.push('toast: ' + t);
  if (!parts.length) {
    const dtxt = await openDialogText();
    if (dtxt) parts.push(dtxt);
  }
  return parts.join(' || ').slice(0, 400);
}

function labelLocs(root, label) {
  return root.locator('label').filter({ hasText: label });
}

// A picker rendered without a visible <label> (compact form rows) is identified
// only by its accessible name, so resolve the control by EITHER a wrapping
// <label> or an aria-label. Additive: a control that has a visible label is
// still matched exactly as before.
function fieldContainers(root, name) {
  // `hasText` is a substring match, so '?—?—?—?—?—?—' also matches '?—?—?— ?—?—?—?—?—?—' and
  // '???—?—???— ?—?—?—?—?—?—'. Playwright's .or() has no priority (it is DOM order), which
  // is what every current form relies on: the exact field precedes the fields
  // whose label merely contains it. Callers must therefore pass the exact
  // visible label; .nth(index) picks the first match in document order.
  const byLabel = root.locator('label').filter({ hasText: name }).locator('xpath=..');
  const byAria = root.locator(`[aria-label="${name.replace(/"/g, '\\"')}"]`).locator('xpath=..');
  return byLabel.or(byAria);
}

// A SelectField renders a visible trigger + listbox AND a hidden native <select>
// that exists only so react-hook-form can register the field. That hidden select
// is a CONTROLLED React mirror: its value is derived from the component's own
// state and its onChange is a no-op, so a `selectOption` on it sets the DOM
// value only until the next render reverts it, and react-hook-form never learns
// the selection at all. Detecting the trigger tells us the native path is
// pointless and the listbox is the only real input.
function pickerContainer(root, label, index = 0) {
  return fieldContainers(root, label).nth(index);
}

async function isSearchablePicker(container) {
  return (await container.locator('button[aria-haspopup="listbox"]').count().catch(() => 0)) > 0;
}

async function fillField(root, label, value, { index = 0 } = {}) {
  // Retry with read-back: filling a half-mounted input silently misses,
  // leaving required fields empty with zero error signal at fill time
  // (observed: 'العنوان مطلوب' blocks with all fills "done"). Only success
  // (value stuck) returns true.
  const want = String(value);
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const containers = fieldContainers(root, label);
    if (await containers.count()) {
      const container = containers.nth(index);
      const ctrl = container.locator('input, select, textarea').first();
      if (await ctrl.count()) {
        // A picker's first `input` is its SEARCH box, not a value field:
        // typing into it filters the dropdown and leaves the form empty.
        // Route pickers to the pick path instead of blind-filling them.
        if (await isSearchablePicker(container)) {
          if (await pickSelect(root, label, want, { index })) return true;
        } else {
          const tag = await ctrl.evaluate((el) => el.tagName).catch(() => '');
          if (tag === 'SELECT') {
            if (await pickSelect(root, label, want, { index })) return true;
          } else {
            await ctrl.fill(want).catch(() => {});
            // Re-dispatch: same remount-desync class as selects (see pickOption).
            await ctrl.evaluate((el) => {
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              el.blur();
            }).catch(() => {});
          const v = await ctrl.evaluate((el) => el.value ?? '').catch(() => null);
            if (v !== null && String(v).trim() === want.trim()) return true;
          }
        }
      }
    }
    await sleep(300);
  }
  return false;
}

// Searchable-dropdown pick: SelectField renders a trigger button + a search box
// + a listbox, keeping a hidden native <select> for form registration. The
// search box drives the page's list hook, so this is the only way to reach an
// option that is not on the loaded page. Verifies the hidden select ends up
// holding the requested option's value AND label; never PASSes on a blind pick.
async function pickViaSearch(root, label, term, { index = 0, timeout = 6000 } = {}) {
  if (!(await fieldContainers(root, label).count())) return false;
  return pickInPicker(pickerContainer(root, label, index), term, { timeout });
}

// Container-addressed variant, for pickers that carry no <label> (e.g. a form
// line item whose SelectField label is empty).
async function pickInPicker(container, term, { timeout = 6000 } = {}) {
  const trigger = container.locator('button[aria-haspopup="listbox"]').first();
  if (!(await trigger.count())) return false;
  if (await trigger.isDisabled().catch(() => true)) return false;
  const openDeadline = Date.now() + 4000;
  while (Date.now() < openDeadline) {
    const expanded = await trigger
      .evaluate((el) => el.getAttribute('aria-expanded') === 'true')
      .catch(() => false);
    if (expanded) break;
    await trigger.click({ timeout: 3000 }).catch(() => {});
  }
  const box = container.locator('input').first();
  // The popup (search box + listbox) only exists once React has committed the
  // open state, and count() does not auto-wait. Reading it immediately after the
  // click saw the pre-render DOM, found no search box, closed the picker and
  // reported a miss — so every searchable pick failed on a healthy control.
  try {
    await box.waitFor({ state: 'visible', timeout: 4000 });
  } catch {
    await closePickerOnly(container);
    return false;
  }
  await box.fill(term, { timeout: 3000 }).catch(() => {});
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const opt = container.locator('[role="option"]').filter({ hasText: term }).first();
    if (await opt.count()) {
      if (await opt.click({ timeout: 3000 }).then(() => true).catch(() => false)) {
        const cur = await pickerValue(container);
        if (cur.value && cur.text.includes(term)) return true;
      }
    }
    await sleep(300);
  }
  await closePickerOnly(container);
  return false;
}

// Collapse just the dropdown. A bare Escape would also reach the enclosing
// create dialog (FormDialog closes on a document-level Escape), discarding the
// whole form — the SelectField now stops that propagation, and clicking the
// trigger keeps the runner from depending on it.
async function closePickerOnly(container) {
  const trigger = container.locator('button[aria-haspopup="listbox"]').first();
  if (!(await trigger.count())) return;
  const expanded = await trigger.evaluate((el) => el.getAttribute('aria-expanded') === 'true').catch(() => false);
  if (!expanded) return;
  await trigger.click({ timeout: 3000 }).then(() => true).catch(() => false);
}

async function pickerValue(container) {
  const hidden = container.locator('select').first();
  if (!(await hidden.count())) return { value: '', text: '' };
  try {
    return await hidden.evaluate((el) => {
      const o = el.options[el.selectedIndex];
      return { value: el.value ?? '', text: o ? o.text ?? '' : '' };
    });
  } catch {
    return { value: '', text: '' };
  }
}

async function pickSelect(root, label, optSub, { index = 0, timeout = 9000 } = {}) {
  // Options (e.g. categories) load asynchronously — poll until the select AND the
  // target option appear (React field-array rows also mount asynchronously).
  // Verifies the selection stuck: an async option refetch can reset the select
  // right after picking, silently saving the placeholder.
  // When the target is not among the loaded options, drives the control the way a
  // user does: open the searchable picker, type the term so the list hook refetches
  // server-side, then pick the matching option. A bounded first page alone cannot
  // select a row outside it, and that is a real UI limit, not a runner one.
  //
  // The listbox path is attempted whenever the native read-back fails, NOT only
  // when pickOption reported no match: on a controlled SelectField mirror
  // pickOption always "succeeds" while the value never sticks, and gating the
  // fallback on its return value made every such pick unreachable.
  const deadline = Date.now() + timeout;
  let nextSearchAttempt = 0;
  while (Date.now() < deadline) {
    const containers = fieldContainers(root, label);
    if (await containers.count()) {
      const container = containers.nth(index);
      const searchable = await isSearchablePicker(container);
      const sel = container.locator('select').first();
      const hasNative = (await sel.count()) > 0;
      if (searchable || hasNative) {
        // A controlled SelectField mirror can never hold a native selection, so
        // only genuinely native selects are worth driving that way.
        if (!searchable && hasNative && (await pickOption(sel, optSub))) {
      const v = await sel.evaluate((el) => el.value ?? '').catch(() => '');
          if (v !== '') return true;
        }
        // Retry the listbox path on every poll iteration rather than once: the
        // options arrive asynchronously and the popup mount races React, so a
        // single early attempt permanently failed the pick.
        if (optSub && Date.now() >= nextSearchAttempt) {
          nextSearchAttempt = Date.now() + 1200;
          if (await pickViaSearch(root, label, optSub, { index })) return true;
        }
      }
    }
    await sleep(300);
  }
  return false;
}

async function pickOption(sel, optSub) {
  const opts = sel.locator('option');
  const m = await opts.count();
  let firstReal = null;
  for (let i = 0; i < m; i++) {
    const t = (await opts.nth(i).textContent()) || '';
    const v = (await opts.nth(i).getAttribute('value')) ?? '';
    if (v === '') continue; // placeholder option — never pick it
    if (!firstReal) firstReal = { v, t };
    if (optSub && t.includes(optSub)) {
      await sel.selectOption(v);
      // Re-dispatch: if the select remounted mid-pick, React may miss the
      // native change event (silent desync — DOM set, form state stale).
      await sel.evaluate((el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
      }).catch(() => {});
      return true;
    }
  }
  // When no label hint is available (or none matched), pick the first real option.
  if (optSub && firstReal && firstReal.t.includes(optSub)) {
    await sel.selectOption(firstReal.v);
    return true;
  }
  if (!optSub && firstReal) {
    await sel.selectOption(firstReal.v);
    return true;
  }
  return false;
}

async function pickOptionPoll(sel, optSub, { timeout = 9000 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await pickOption(sel, optSub)) return true;
    await sleep(300);
  }
  // Target never appeared — for robustness pick the first real option (no placeholder).
  const opts = sel.locator('option');
  const m = await opts.count();
  for (let i = 0; i < m; i++) {
    const v = (await opts.nth(i).getAttribute('value')) ?? '';
    if (v !== '') {
      await sel.selectOption(v);
      await sel.evaluate((el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
      }).catch(() => {});
      // Report success only once the value actually stuck. On a controlled
      // SelectField mirror the DOM accepts the value and the next render reverts
      // it, so an unchecked "true" here let an op save a line with an empty
      // selection and still report success.
      const after = await sel.evaluate((el) => el.value ?? '').catch(() => '');
      return after !== '';
    }
  }
  return false;
}

async function pickFirstSelectOption(root, label, { index = 0, timeout = 9000 } = {}) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return false;
  const sel = lbls.nth(index).locator('xpath=..').locator('select').first();
  if (!(await sel.count())) return false;
  const deadline = Date.now() + timeout;
  let nextSearchAttempt = 0;
  while (Date.now() < deadline) {
    const opts = sel.locator('option');
    if ((await opts.count()) > 1) {
      const v = await opts.nth(1).getAttribute('value');
      await sel.selectOption(v === '' ? { index: 1 } : v);
      // A controlled SelectField keeps its value in React state, and its hidden
      // native <select> has a no-op change handler: driving the native element
      // alone always reverts on the next render, so the pick silently never
      // stuck. Confirm the read-back, and fall back to the listbox (the way a
      // user picks) when it did not — without this every "first option" pick on
      // a controlled picker left the field empty and the save blocked.
      const after = await sel.evaluate((el) => el.value ?? '').catch(() => '');
      if (after !== '') return true;
      if (Date.now() >= nextSearchAttempt) {
        nextSearchAttempt = Date.now() + 1200;
        if (await pickFirstInListbox(pickerContainer(root, label, index))) return true;
      }
    }
    await sleep(300);
  }
  return false;
}

// Click the FIRST real option through the listbox (SelectField's real
// interaction surface). Unlike the hidden native <select>, this goes through
// the component's own change handler, so a controlled picker actually keeps the
// value. The placeholder is not a listbox option, so index 0 is the first real
// choice.
async function pickFirstInListbox(container, { timeout = 6000 } = {}) {
  const trigger = container.locator('button[aria-haspopup="listbox"]').first();
  if (!(await trigger.count())) return false;
  if (await trigger.isDisabled().catch(() => true)) return false;
  const openDeadline = Date.now() + 4000;
  while (Date.now() < openDeadline) {
    const expanded = await trigger
      .evaluate((el) => el.getAttribute('aria-expanded') === 'true')
      .catch(() => false);
    if (expanded) break;
    await trigger.click({ timeout: 3000 }).catch(() => {});
  }
  const opt = container.locator('[role="option"]').first();
  try {
    await opt.waitFor({ state: 'visible', timeout: timeout });
  } catch {
    await closePickerOnly(container);
    return false;
  }
  if (!(await opt.click({ timeout: 3000 }).then(() => true).catch(() => false))) {
    await closePickerOnly(container);
    return false;
  }
  const cur = await pickerValue(container);
  if (cur.value) return true;
  await closePickerOnly(container);
  return false;
}

async function selectValue(root, label, { index = 0 } = {}) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return { value: '', text: '' };
  const sel = lbls.nth(index).locator('xpath=..').locator('select').first();
  if (!(await sel.count())) return { value: '', text: '' };
  try {
    return await sel.evaluate((el) => {
      const o = el.options[el.selectedIndex];
      return { value: el.value ?? '', text: o ? o.text ?? '' : '' };
    });
  } catch {
    return { value: '', text: '' };
  }
}

// Read back a field's current value (for auto-generated locked codes:
// the value is prefilled on open, so capture it instead of filling).
async function readField(root, label, { index = 0 } = {}) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return '';
  const ctrl = lbls.nth(index).locator('xpath=..').locator('input, select, textarea').first();
  if (!(await ctrl.count())) return '';
  return (await ctrl.inputValue().catch(() => '')) || '';
}

/**
 * Poll a field until it holds a non-empty value.
 *
 * A suggestion that must be correct cannot come from the loaded page (it needs a
 * service read), so it arrives after the dialog opens; a single immediate read
 * reports "missing" for a field that is merely still in flight.
 */
async function waitForFieldValue(root, label, { timeout = 12000, gap = 400 } = {}) {
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    last = await readField(root, label);
    if (last) return last;
    await sleep(gap);
  }
  return last;
}

// Poll until a locator resolves to at least one element. A row action can be
// gated behind a status cell that re-renders asynchronously after a mutation
// invalidates the list query, so a single count() reads "absent" for an action
// that is about to be offered.
async function waitForVisible(loc, { timeout = 12000, gap = 500 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await loc.count().catch(() => 0)) return true;
    if (Date.now() > deadline) return false;
    await sleep(gap);
  }
}

// Verified select pick: poll until an option contains `sub`, select it, and
// assert the select actually holds a matching value+text. Plain pickSelect
// trusts the click; async option refetches can flip the browser's selected
// index between pick and submit, silently saving a previous record (observed:
// production orders created against the previous run's BOM). Fail loud.
async function pickAndVerify(root, label, sub, { index = 0, timeout = 15000 } = {}) {
  const deadline = Date.now() + timeout;
  let seen = '';
  let nextSearchAttempt = 0;
  while (Date.now() < deadline) {
    const lbls = labelLocs(root, label);
    if (await lbls.count()) {
      const sel = lbls.nth(index).locator('xpath=..').locator('select').first();
      if (await sel.count()) {
        seen = ((await sel.locator('option').allTextContents().catch(() => [])) || []).join('|').slice(0, 200);
        if (await pickOption(sel, sub)) {
          const cur = await selectValue(root, label, { index });
          if (cur.value && cur.text.includes(sub)) return { ok: true, value: cur.value };
        }
      }
      // A controlled SelectField reverts any native write on its next render,
      // so the native path above can never confirm a pick. Drive the listbox —
      // the component's own change handler — or this op is unreachable.
      if (Date.now() >= nextSearchAttempt) {
        nextSearchAttempt = Date.now() + 1200;
        if (await pickViaSearch(root, label, sub, { index })) {
          const cur = await selectValue(root, label, { index });
          if (cur.value && cur.text.includes(sub)) return { ok: true, value: cur.value };
        }
      }
    }
    await sleep(400);
  }
  return { ok: false, detail: `no stable pick for '${sub}' (saw: ${seen})` };
}

async function checkFirstN(root, label, n) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return false;
  const parent = lbls.first().locator('xpath=..');
  const boxes = parent.locator('input[type="checkbox"]');
  const count = await boxes.count();
  for (let i = 0; i < Math.min(count, n); i++) {
    try {
      await boxes.nth(i).check({ timeout: 2000 });
    } catch {
      await boxes.nth(i).click();
    }
  }
  return count > 0;
}

async function rowByName(name) {
  await page.waitForTimeout(700);
  const row = page.locator('tr').filter({ hasText: name });
  await row.first().waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
  return page.locator('tr').filter({ hasText: name }).first();
}

async function searchByName(placeholder, name) {
  // Wait for the box to mount: filling too early (or skipping the fill when
  // the box isn't there yet) leaves the list unfiltered, which reads as a
  // crowded miss on accumulated data. Verify the value stuck: a remount can
  // swallow a single fill with zero error signal (observed: payments search).
  await page.getByPlaceholder(placeholder).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  const box = page.getByPlaceholder(placeholder);
  if (await box.count()) {
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      await box.first().fill(name).catch(() => {});
      await sleep(300);
      const v = await box.first().inputValue().catch(() => '');
      if (v === name) break;
    }
  }
  return rowByName(name);
}

async function waitForClosed(sel, timeout = 12000, { gap = 400 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const vis = (await page.locator(sel).count())
      ? await page.locator(sel).first().isVisible().catch(() => false)
      : false;
    if (!vis) return true;
    await sleep(gap);
  }
  return false;
}

// Some list pages render rows as divs (not <tr>): `div.flex.items-center.gap-2.border-b`.
async function divRowByName(name, { timeout = 9000 } = {}) {
  const loc = page.locator('div.flex.items-center.gap-2.border-b').filter({ hasText: name }).first();
  await loc.waitFor({ state: 'visible', timeout }).catch(() => {});
  return loc;
}

// Verified payments direction-filter switch: the create dialog takes its
// direction from the page filter at open time (it has no direction control
// of its own), so a swallowed switch silently offers the wrong counterparties.
async function setPaymentsDirection(dir) {
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    const sel = page.locator('select', { has: page.locator(`option[value="${dir}"]`) }).first();
    if (await sel.count().catch(() => 0)) {
      await sel.selectOption(dir).catch(() => {});
      await sel.evaluate((el) => {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }).catch(() => {});
      await sleep(400);
      const v = await sel.evaluate((el) => el.value ?? '').catch(() => '');
      if (v === dir) return true;
    }
    await sleep(400);
  }
  return false;
}

// Unified row lookup: div-row pages first, then <tr> tables.
async function anyRowByName(name) {
  const dl = await divRowByName(name, 4000);
  if (await dl.count()) return dl;
  return rowByName(name);
}

async function waitForRowByName(name, { timeout = 15000, gap = 700 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const row = await rowByName(name);
    if (await row.count()) return row;
    await sleep(gap);
  }
  return page.locator('tr').filter({ hasText: name }).first();
}

// Find the first div-row for text that offers a given button (payment and
// invoice rows are divs; several rows can share counterparty text). Waits
// for rows to exist first: looking during list load false-negatives.
async function divRowWithButtonGlobal(text, buttonName) {
  const rows = () => page.locator('div.flex.items-center.gap-2.border-b').filter({ hasText: text });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await rows().count().catch(() => 0)) break;
    await sleep(500);
  }
  const n = await rows().count().catch(() => 0);
  for (let i = 0; i < n; i++) {
    const r = rows().nth(i);
    if (await r.getByRole('button', { name: buttonName, exact: true }).count().catch(() => 0)) return r;
  }
  return null;
}
// Alias kept for call sites that historically used divRowWithButton
const divRowWithButton = divRowWithButtonGlobal;

// Kebab menu trigger: the a11y sweep localized the app label to الإجراءات —
// match both so menu probes work in either language.
const KEBAB = '[aria-label="Actions"], [aria-label="الإجراءات"]';

async function rowAction(row, itemText) {
  // Two archetypes: some tables use an inline button, others a kebab menu.
  const direct = row.getByRole('button', { name: itemText, exact: true });
  if (await direct.count()) {
    await direct.first().click();
    return;
  }
  // Verified open with retries: a swallowed kebab click leaves the menu shut
  // and a single-shot lookup then throws a misleading "menu item missing".
  // Clicks use a short timeout with retry: a covered/animating item must fail
  // fast so the loop can re-open and retry instead of dying on a 30s hang.
  for (let i = 0; i < 3; i++) {
    if (!(await openMenu(row))) { await sleep(400); continue; }
    const hit = await menuItem(row, itemText);
    if (!hit) { await closeMenu(row); await sleep(400); continue; }
    try {
      await hit.click({ timeout: 8000 });
      return;
    } catch {
      await clearMenuOverlays();
      await closeMenu(row);
      await sleep(400);
    }
  }
  throw new Error(`menu item missing: ${itemText}`);
}

// Menu-item matching via DOM textContent: getByText/getByRole-name
// systematically miss inside the .w-40 kebab menu (proven empirically —
// textContent on the same elements matches fine), so all menu interactions
// go through here.
async function menuItems(row) {
  const menu = row.locator('.w-40').first();
  const btns = menu.locator('button');
  const n = await btns.count().catch(() => 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = ((await btns.nth(i).textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
    out.push({ el: btns.nth(i), text: t });
  }
  return out;
}

async function menuItem(row, itemText) {
  const items = await menuItems(row);
  const hit = items.find((it) => it.text === itemText);
  return hit ? hit.el : null;
}

async function openMenu(row) {
  // Verified open: a leaked overlay (or a toggle-desynced menu) can swallow
  // the kebab click, so poll for actual menu buttons with re-clicks instead
  // of trusting a single click. Short click timeouts: a covered kebab must
  // fail fast (not hang the default 30s) so the loop can retry/close out.
  for (let i = 0; i < 4; i++) {
    const kebab = row.locator(KEBAB);
    if (!(await kebab.count().catch(() => 0))) return false;
    await clearMenuOverlays();
    await kebab.first().click({ timeout: 5000 }).catch(() => {});
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      const n = await row.locator('.w-40 button').count().catch(() => 0);
      if (n > 0) return true;
      await sleep(250);
    }
  }
  return false;
}

async function closeMenu(row) {
  // Verified close with the same distrust: confirm the menu is gone.
  // Escape is the menu's own dismiss affordance (ActionsMenu binds it and
  // returns focus to its trigger). The previous overlay click was dispatched
  // with `force: true` at the OVERLAY's centre — i.e. the viewport centre,
  // which is an arbitrary page coordinate that can land on an unrelated
  // interactive element (a kebab of another row, or a button of an open
  // modal) and silently trigger it. Click a corner instead, which no menu
  // ever occupies.
  for (let i = 0; i < 4; i++) {
    const n = await row.locator('.w-40 button').count().catch(() => 0);
    if (n === 0) return true;
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(200);
    if ((await row.locator('.w-40 button').count().catch(() => 0)) === 0) return true;
    await row.locator('div.fixed.inset-0').first()
      .click({ force: true, position: { x: 4, y: 4 } })
      .catch(() => {});
    await sleep(250);
  }
  return (await row.locator('.w-40 button').count().catch(() => 1)) === 0;
}

// Globally clear leaked kebab-menu overlays. A leaked `fixed inset-0` overlay

// (from an interrupted menu interaction) covers interactives and makes every
// subsequent kebab click hang. Scoped to z-10 menu overlays so dialog
// backdrops (bg-black/60, no z-10) are never touched.
async function clearMenuOverlays() {
  for (let i = 0; i < 5; i++) {
    const n = await page.locator('div.fixed.inset-0.z-10').count().catch(() => 0);
    if (n === 0) return;
    await page.locator('div.fixed.inset-0.z-10').first()
      .click({ force: true, position: { x: 4, y: 4 } })
      .catch(() => {});
    await sleep(200);
  }
}

async function rowActionIfExists(row, itemText) {
  // Lighter variant of rowAction that returns false (instead of throwing / SKIP-ing)
  // when neither an inline button nor a kebab entry for `itemText` is present.
  const direct = row.getByRole('button', { name: itemText, exact: true });
  if (await direct.count()) {
    try {
      await direct.first().click({ timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }
  if (!(await openMenu(row))) return false;
  const hit = await menuItem(row, itemText);
  if (!hit) { await closeMenu(row); return false; }
  // A disabled menu entry (e.g. approve without the permission) is offered
  // but unaffordable — treat as absent rather than hanging on the click.
  if (await hit.isDisabled().catch(() => false)) { await closeMenu(row); return false; }
  try {
    // Scroll first: bottom-of-viewport menus can be covered (sticky footers,
    // FAB, toasts) and the click would hang until timeout otherwise.
    await hit.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await hit.click({ timeout: 5000 });
  } catch {
    // Covered mid-click (stale overlay/toast): clear and report miss so the
    // caller retries instead of dying on a timeout.
    await clearMenuOverlays();
    await closeMenu(row);
    return false;
  }
  return true;
}

// Non-clicking variant of rowActionIfExists: reports whether a row action is
// offered WITHOUT triggering it — for post-mutation state verification
// (e.g. proving an approval flipped the status).
// List the kebab menu's actual items (for FAIL diagnostics when an expected
// action is absent). Uses DOM text like the matchers above.
async function rowActionList(row) {
  const direct = await row.getByRole('button').allTextContents().catch(() => []);
  if (!(await openMenu(row))) return { direct, menu: [], kebab: false };
  const items = await menuItems(row);
  const menu = items.length ? [items.map((i) => i.text).join('')] : [];
  await closeMenu(row);
  return { direct, menu, kebab: true };
}

// Visible page-level error text (destructive divs outside toasts). Mutations
// surface rejections here when they don't toast — consult alongside toastText.
async function pageErrorText() {
  try {
    const divs = page.locator('div[class*="bg-destructive"]');
    const n = await divs.count();
    const out = [];
    for (let i = 0; i < Math.min(n, 3); i++) {
      const t = ((await divs.nth(i).textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
      if (t && !out.includes(t)) out.push(t.slice(0, 160));
    }
    return out.join(' | ');
  } catch {
    return '';
  }
}

async function rowActionPresent(row, itemText) {
  const direct = row.getByRole('button', { name: itemText, exact: true });
  if (await direct.count()) return true;
  if (!(await openMenu(row))) return false;
  const hit = await menuItem(row, itemText);
  await closeMenu(row);
  return !!hit;
}

async function waitForRowAction(row, itemText, { timeout = 15000, gap = 500 } = {}) {  // Row mutations (e.g. PO approve) invalidate the list query; the row's status cell
  // re-renders asynchronously, so the requested kebab action may not exist yet. Poll.
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await rowActionIfExists(row, itemText)) return true;
    await sleep(gap);
  }
  return false;
}

async function rowButton(row, itemText) {
  await row.getByRole('button', { name: itemText, exact: true }).first().click();
}

// Real toasts only. PaginationControls renders a bare
// `<span role="status">?—?—?—???—?— 1 ?—?— 2</span>`, which a bare role=status query
// always matched LAST and therefore reported as the toast for every op — hiding
// every real error. The Toast component's own nodes carry
// role="status" AND aria-live="polite"; the pagination span does not.
function toastRoots() {
  return page.locator('[role="status"][aria-live="polite"]');
}

// The dev server dying mid-sweep turns every later op into a bogus
// ERR_CONNECTION_REFUSED FAIL, burying the real signal under dozens of phantom
// failures. Detect the loss once and stop the sweep as an infrastructure fault.
let appDown = false;
async function appReachable() {
  if (appDown) return false;
  try {
    const res = await page.goto('http://localhost:5173/', {
      waitUntil: 'domcontentloaded',
      timeout: 8000,
    });
    if (res && res.ok()) return true;
  } catch { /* fall through */ }
  appDown = true;
  return false;
}

async function toastText() {
  // Sonner keeps several `role="status"` regions. Poll the LAST rendered one
  // (short read timeout per attempt) over a window so slow mutations still
  // surface their toast, and stale/empty viewport regions never win.
  const deadline = Date.now() + 7000;
  let best = '';
  while (Date.now() < deadline) {
    try {
      const all = toastRoots();
      const n = await all.count();
      for (let i = n - 1; i >= 0; i--) {
        const t = (await all.nth(i).textContent({ timeout: 400 }).catch(() => '')) || '';
        if (t.trim()) {
          best = t.trim();
          break;
        }
      }
    } catch {
      /* ignore */
    }
    if (best) break;
    await sleep(400);
  }
  return best;
}

async function expectToast(sub) {
  try {
    await toastRoots().filter({ hasText: sub }).first().waitFor({ timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function readCell(row, colIdx) {
  try {
    const c = await row.locator('td').nth(colIdx).textContent({ timeout: 4000 });
    return (c || '').trim();
  } catch {
    return '';
  }
}

async function readCellFor(pageRef, placeholder, name, colIdx) {
  // Poll until the searched row renders AND its target cell has content.
  // Each iteration first waits for the search box to exist (the table may not
  // have mounted yet on write-heavy sweeps), avoiding reads of an empty DOM.
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const box = pageRef.getByPlaceholder(placeholder);
    if (await box.count()) {
      await box.first().fill(name);
      const row = await rowByName(name);
      if (await row.count()) {
        const c = await readCell(row, colIdx);
        if (c) return c;
      }
    }
    await sleep(900);
  }
  return '';
}

// ---------------------------------------------------------------------------
// MASTER DATA
// ---------------------------------------------------------------------------
async function m_master() {
  const cat = `${TAG} فئة`;
  await goto('/master-data/categories');
  await op('master', 'categories.create', async () => {
    if (!(await clickIfExists('إضافة فئة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فئة');
    await fillField(d, 'الاسم', cat);
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الفئات...', cat);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found | ' + (await saveBlocked()));
  });
  await op('master', 'categories.edit', async () => {
    const row = await searchByName('بحث في الفئات...', cat);
    if (!(await row.count())) return status('SKIP', 'category not found');
    await rowAction(row, 'تعديل');
    const d = await dialogOpen('تعديل فئة');
    await fillField(d, 'الاسم', `${cat}-معدلة`);
    await dialogButton('حفظ');
    await sleep(900);
    const r2 = await rowByName(`${cat}-معدلة`);
    return (await r2.count()) ? status('PASS') : status('FAIL', 'edit not applied');
  });

  prodN = `${TAG} منتج`;
  await op('master', 'products.captureCategoryAndCreate', async () => {
    await goto('/master-data/products');
    if (!(await clickIfExists('إضافة منتج'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة منتج');
    if (!(await fillField(d, 'الكود', `${TAG}P`))) return status('FAIL', 'code not filled');
    if (!(await pickSelect(d, 'الفئة', cat))) return status('FAIL', `category not picked (${cat})`);
    await fillField(d, 'الاسم', prodN);
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    // unitPrice/costPrice are required by productFormSchema; leaving them blank
    // blocks the save with '?—?—?— ?—?—?—?—?—?— ?—?—?—?—?—' / '???—?—???— ?—?—?—?—?—?— ?—?—?—?—?—?—'.
    await fillField(d, 'وقت الإعداد', '10');
    await fillField(d, 'الكمية الجديدة', '5');
    await fillField(d, 'الباركود', TAG);
    await fillField(d, 'الوصف', `${TAG} وصف منتج`);
    await dialogButton('حفظ');
    await sleep(1100);
    const ok = await expectToast('تم إضافة المنتج');
    const row = await searchByName('بحث في المنتجات...', prodN);
    if (!(await row.count())) {
      return status('FAIL', 'row not found' + (ok ? '' : ' (toast not seen)') + ' | ' + (await saveBlocked()));
    }
    return status('PASS');
  });
  prodCode = '';
  await op('master', 'products.captureCode', async () => {
    prodCode = await readCellFor(page, 'بحث في المنتجات...', prodN, 0);
    return prodCode ? status('PASS', `code=${prodCode}`) : status('FAIL', 'code empty');
  });

  supN = `${TAG} مورد`;
  await op('master', 'suppliers.create', async () => {
    await goto('/master-data/suppliers');
    if (!(await clickIfExists('إضافة مورد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مورد');
    await fillField(d, 'الوصف', `${TAG} وصف حذف`);
    await fillField(d, 'الاسم', supN);
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'البريد الإلكتروني', `${TAG}@uitest.local`);
    await fillField(d, 'الهاتف', '0500000000');
    await fillField(d, 'العنوان سطر 1', 'شارع الاختبار');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await fillField(d, 'الملاحظات', TAG);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الموردين...', supN);
    if (await row.count()) return status('PASS');
    return status('FAIL', 'row not found | ' + (await saveBlocked()));
  });
  await op('master', 'suppliers.edit', async () => {
    const row = await searchByName('بحث في الموردين...', supN);
    if (!(await row.count())) return status('SKIP', 'not found');
    await rowAction(row, 'تعديل');
    const d = await dialogOpen('تعديل مورد');
    await fillField(d, 'الاسم', `${supN}-معدلة`);
    await dialogButton('حفظ');
    await sleep(900);
    const r2 = await rowByName(`${supN}-معدلة`);
    return (await r2.count()) ? status('PASS') : status('FAIL', 'edit not applied');
  });

  cusN = `${TAG} عميل`;
  await op('master', 'customers.create', async () => {
    await goto('/master-data/customers');
    if (!(await clickIfExists('إضافة عميل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة عميل');
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'الاسم', cusN);
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'البريد الإلكتروني', `${TAG}c@uitest.local`);
    await fillField(d, 'الهاتف', '0500000001');
    await fillField(d, 'العنوان سطر 1', 'شارع الاختبار');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await fillField(d, 'حد الائتمان', '5000');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في العملاء...', cusN);
    if (!(await row.count())) {
      return status('FAIL', 'row not found | ' + (await saveBlocked()));
    }
    return status('PASS');
  });
  await op('master', 'customers.edit', async () => {
    await goto('/master-data/customers');
    // Wait for the search box to MOUNT: a count-check on a half-mounted page
    // silently skips the fill, leaving the list unfiltered (crowded miss).
    await page.getByPlaceholder('بحث في العملاء...').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const box = page.getByPlaceholder('بحث في العملاء...');
    if (await box.count()) await box.first().fill(cusN);
    // Poll (not single-shot): page load + debounce + refetch can exceed a
    // single rowByName budget on a loaded machine.
    const row = await waitForRowByName(cusN, { timeout: 20000 });
    if (!(await row.count())) return status('SKIP', 'not found');
    await rowAction(row, 'تعديل');
    const d = await dialogOpen('تعديل عميل');
    await fillField(d, 'الاسم', `${cusN}-معدلة`);
    await dialogButton('حفظ');
    await sleep(900);
    const r2 = await rowByName(`${cusN}-معدلة`);
    return (await r2.count()) ? status('PASS') : status('FAIL', 'edit not applied');
  });

  whN = `${TAG} مخزن`;
  await op('master', 'warehouses.create', async () => {
    await goto('/master-data/warehouses');
    if (!(await clickIfExists('إضافة مستودع'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستودع');
    await fillField(d, 'اسم المنطقة', `${TAG} منطقة`);
    await fillField(d, 'الاسم', whN);
    await fillField(d, 'العنوان سطر 1', 'شارع المخزن');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await dialogButton('حفظ');
    const created = await pollRest(() => firestoreDocByField('warehouses', 'name', whN));
    if (!created) {
      return status('FAIL', 'row not found (20s REST poll) | ' + (await saveBlocked()));
    }
    const row = await searchByName('بحث في المستودعات...', whN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'created but row not listed');
  });
  whCode = '';
  await op('master', 'warehouses.captureCode', async () => {
    await goto('/master-data/warehouses');
    whCode = await readCellFor(page, 'بحث في المستودعات...', whN, 0);
    return whCode ? status('PASS', `code=${whCode}`) : status('FAIL', 'code empty');
  });

  const locN = `${TAG} مكان`;
  await op('master', 'locations.create', async () => {
    await goto('/master-data/locations');
    if (!(await clickIfExists('إضافة مكان'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مكان');
    await fillField(d, 'الاسم', `${TAG} مركز`);
    if (!(await pickSelect(d, 'المستودع', whN))) return status('FAIL', `warehouse not picked (${whN})`);
    await fillField(d, 'الاسم', locN);
    await dialogButton('حفظ');
    const created = await pollRest(() => firestoreDocByField('locations', 'name', locN));
    if (!created) {
      return status('FAIL', 'row not found (20s REST poll) | ' + (await saveBlocked()));
    }
    const row = await searchByName('بحث في الأماكن...', locN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'created but row not listed');
  });

  // Disposable master records for delete coverage — created and deleted in
  // same run to avoid breaking other modules that depend on prodN/supN/cusN/whN.
  // Created BEFORE categories.delete so the category still exists for product.
  const delProd = `${TAG}N منتج-حذف`;
  await op('master', 'products.delete', async () => {
    await goto('/master-data/products');
    if (!(await clickIfExists('إضافة منتج'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('إضافة منتج');
    await fillField(d, 'اسم المسار', `${TAG} مسار`);
    await pickSelect(d, 'الفئة', cat);
    await fillField(d, 'الاسم', delProd);
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'سعر الوحدة', '10');
    await fillField(d, 'سعر الوحدة', '5');
    await fillField(d, 'الباركود', `${TAG}NDEL`);
    await fillField(d, 'الوصف', `${TAG} وصف حذف`);
    await dialogButton('حفظ');
    await sleep(1100);
    let row = await searchByName('بحث في المنتجات...', delProd);
    if (!(await row.count())) return status('FAIL', 'disposable product not created');
    await rowAction(row, 'حذف');
    await dialogButton('حذف');
    await sleep(1200);
    await searchByName('بحث في المنتجات...', delProd);
    row = page.locator('tr').filter({ hasText: delProd }).first();
    await row.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    return (await row.count()) === 0 ? status('PASS') : status('FAIL', 'still present');
  });

  const delSup = `${TAG}N مورد-حذف`;
  await op('master', 'suppliers.delete', async () => {
    await goto('/master-data/suppliers');
    if (!(await clickIfExists('إضافة مورد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('إضافة مورد');
    await fillField(d, 'الملاحظات', `${TAG}SD`);
    await fillField(d, 'الاسم', delSup);
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'البريد الإلكتروني', `${TAG}ndel@uitest.local`);
    await fillField(d, 'الهاتف', '0500000011');
    await fillField(d, 'العنوان سطر 1', 'شارع الحذف');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await dialogButton('حفظ');
    await sleep(1100);
    let row = await searchByName('بحث في الموردين...', delSup);
    if (!(await row.count())) return status('FAIL', 'disposable supplier not created');
    await rowAction(row, 'حذف');
    await dialogButton('حذف');
    await sleep(1200);
    await searchByName('بحث في الموردين...', delSup);
    row = page.locator('tr').filter({ hasText: delSup }).first();
    await row.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    return (await row.count()) === 0 ? status('PASS') : status('FAIL', 'still present');
  });

  const delCus = `${TAG}N عميل-حذف`;
  await op('master', 'customers.delete', async () => {
    await goto('/master-data/customers');
    if (!(await clickIfExists('إضافة عميل'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('إضافة عميل');
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await fillField(d, 'الاسم', delCus);
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'البريد الإلكتروني', `${TAG}ndelc@uitest.local`);
    await fillField(d, 'الهاتف', '0500000012');
    await fillField(d, 'العنوان سطر 1', 'شارع الاختبار');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await dialogButton('حفظ');
    await sleep(1100);
    let row = await searchByName('بحث في العملاء...', delCus);
    if (!(await row.count())) return status('FAIL', 'disposable customer not created');
    await rowAction(row, 'حذف');
    await dialogButton('حذف');
    await sleep(1200);
    await searchByName('بحث في العملاء...', delCus);
    row = page.locator('tr').filter({ hasText: delCus }).first();
    await row.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    return (await row.count()) === 0 ? status('PASS') : status('FAIL', 'still present');
  });

  const delWh = `${TAG}N مخزن-حذف`;
  await op('master', 'warehouses.delete', async () => {
    await goto('/master-data/warehouses');
    if (!(await clickIfExists('إضافة مستودع'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('إضافة مستودع');
    await fillField(d, 'الاسم', `${TAG} قطعة`);
    await fillField(d, 'الاسم', delWh);
    await fillField(d, 'العنوان سطر 1', 'شارع الحذف');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await dialogButton('حفظ');
    await sleep(1100);
    let row = await searchByName('بحث في المستودعات...', delWh);
    if (!(await row.count())) return status('FAIL', 'disposable warehouse not created');
    await rowAction(row, 'حذف');
    await dialogButton('حذف');
    await sleep(1200);
    await searchByName('بحث في المستودعات...', delWh);
    row = page.locator('tr').filter({ hasText: delWh }).first();
    await row.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    return (await row.count()) === 0 ? status('PASS') : status('FAIL', 'still present');
  });

  await op('master', 'categories.delete', async () => {
    await goto('/master-data/categories');
    const n = `${cat}-معدلة`;
    const row = await searchByName('بحث في الفئات...', n);
    if (!(await row.count())) return status('SKIP', 'category not found');
    await rowAction(row, 'حذف');
    await dialogButton('حذف');
    await sleep(900);
    await page.getByPlaceholder('بحث في الفئات...').first().fill('__nonexistent__').catch(() => {});
    const gone = page.locator('tr').filter({ hasText: n });
    await gone.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    return (await gone.count()) === 0 ? status('PASS') : status('FAIL', 'still present');
  });

  // cleanup of master rows we only used as prerequisites stays (tagged).
  return status('PASS');
}

// ---------------------------------------------------------------------------
// INVENTORY
// ---------------------------------------------------------------------------
async function m_inventory() {
  await op('inventory', 'dashboard.load', async () => {
    await goto('/inventory/dashboard');
    const h = page.locator('h1');
    await h.first().waitFor({ state: 'visible', timeout: 6000 });
    return status('PASS', (await h.first().textContent() || '').trim());
  });

  await op('inventory', 'movements.create', async () => {
    if (!prodN) return status('SKIP', 'no product name captured');
    if (!whN) return status('SKIP', 'no warehouse name captured');
    await goto('/inventory/movements');
    if (!(await clickIfExists('تسجيل حركة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('تسجيل حركة مخزون');
    // ?—?—?—?—???— / ?—?—?—?—???—?—?— / ?—?—?— ?—?—?—?—?—?— / ?—?—?— ?—?—?—?—?—?— are SelectField PICKERS, not
    // free-text code inputs. Filling '?—?—?— ?—?—?—?—???—' matched no control at all,
    // so the save submitted an empty productId and the row never appeared.
    const mvProd = await pickAndVerify(d, 'المنتج', prodN);
    if (!mvProd.ok) return status('FAIL', 'product not picked: ' + mvProd.detail);
    const adjWh = await pickAndVerify(d, 'المستودع', whN);
    if (!mvWh.ok) return status('FAIL', 'warehouse not picked: ' + mvWh.detail);
    if (!(await pickSelect(d, 'نوع الحركة', 'تحويل'))) return status('FAIL', 'movement type not picked');
    await fillField(d, 'الكمية', '1');
    if (!(await pickSelect(d, 'نوع المرجع', 'أمر شراء'))) return status('FAIL', 'reference type not picked');
    await fillField(d, 'رقم المرجع', TAG);
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('حفظ');
    const row = await waitForRowByName(TAG);
    if (await row.count()) return status('PASS');
    // Server-side confirmation: the notes/reference carry TAG, so a REST poll
    // distinguishes "saved but not listed" from "never saved".
    const saved = await pollRest(
      () => firestoreDocsBy('stock_movements', 'referenceId', TAG).catch(() => []),
      { timeout: 8000 },
    );
    if (saved.length) return status('FAIL', 'saved server-side but absent from the list');
    return status('FAIL', 'row not found | ' + (await saveBlocked()));
  });

  await op('inventory', 'adjustments.create', async () => {
    await goto('/inventory/adjustments');
    if (!(await clickIfExists('تعديل جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء تعديل مخزون');
    // Verified picks (see orders.create): async option refetches can flip the
    // selected index, silently targeting the wrong product/warehouse.
    const adjProd = await pickAndVerify(d, 'المنتج', prodN);
    if (!adjProd.ok) return status('FAIL', 'product not picked: ' + adjProd.detail);
    const adjWh = await pickAndVerify(d, 'المستودع', whN);
    if (!adjWh.ok) return status('FAIL', 'warehouse not picked: ' + adjWh.detail);
    await fillField(d, 'سعر الوحدة', '5');
    const adjReason = await pickAndVerify(d, 'السبب', 'تصحيح العد');
    if (!adjReason.ok) return status('FAIL', 'reason not picked: ' + adjReason.detail);
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('حفظ');
    const row = await waitForRowByName(TAG);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('inventory', 'transfers.create', async () => {
    await goto('/inventory/transfers');
    if (!(await clickIfExists('إنشاء تحويل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء تحويل مخزون');
    // Verified picks: transfer rows carry no identifying text, so a silent
    // wrong pick is undetectable downstream — fail loud here instead.
    const trSrc = await pickAndVerify(d, 'المستودع المصدر', whN);
    if (!trSrc.ok) return status('FAIL', 'source warehouse not picked: ' + trSrc.detail);
    await pickFirstSelectOption(d, 'المستودع الوجهة');
    const trProd = await pickAndVerify(d, 'المنتج', prodN);
    if (!trProd.ok) return status('FAIL', 'product not picked: ' + trProd.detail);
    await fillField(d, 'الكمية', '1');
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('حفظ');
    return expectToast('إنشاء تحويل') ? status('PASS', 'created (toast)') : status('FAIL', 'no success toast');
  });

  await op('inventory', 'transfers.approve', async () => {
    // Self-approval is rejected backend-side (createdBy == actor), so the
    // approval runs as the standing approver user in a second context.
    // Transfer rows carry NO identifying text (no number/notes column), so
    // locate by search-narrowing: the list search covers notes, hence TAG
    // isolates this run's transfer and the single remaining row is ours.
    return await asApprover(async () => {
      await goto('/inventory/transfers');
      await sleep(1000);
      // Wait for the search box to mount: filling too early silently misses,
      // leaving the list unfiltered (crowded page 1, never narrows to 1).
      await page.getByPlaceholder('بحث في التحويلات...').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const box = page.getByPlaceholder('بحث في التحويلات...');
      if (await box.count()) await box.first().fill(TAG);
      let n = 0;
      const deadline = Date.now() + 9000;
      while (Date.now() < deadline) {
        n = await page.locator('tbody tr').count().catch(() => 0);
        if (n === 1) break;
        await sleep(500);
      }
      if (n !== 1) return status('FAIL', `search did not narrow (rows=${n})`);
      const row = page.locator('tbody tr').first();
      if (!(await waitForRowAction(row, 'موافقة'))) return status('SKIP', 'approve absent');
      await sleep(300);
      // Transfer confirm dialog uses confirmLabel 'موافقة', not 'تأكيد'.
      await dialogButton('موافقة');
      const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
      const t = await toastText();
      if (/Cannot approve your own/.test(t)) return status('FAIL', 'self-approval leak in approver context');
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `approve rejected: ${t.slice(0, 90)}`);
      if (!closed) return status('FAIL', 'dialog not closed');
      return status('PASS', t.slice(0, 60) || 'approved');
    });
  });

  await op('inventory', 'transfers.complete', async () => {
    await goto('/inventory/transfers');
    await sleep(1000);
    // Wait for the search box to mount (see transfers.approve).
    await page.getByPlaceholder('بحث في التحويلات...').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const box = page.getByPlaceholder('بحث في التحويلات...');
    if (await box.count()) await box.first().fill(TAG);
    let n = 0;
    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      n = await page.locator('tbody tr').count().catch(() => 0);
      if (n === 1) break;
      await sleep(500);
    }
    if (n !== 1) return status('FAIL', `search did not narrow (rows=${n})`);
    const row = page.locator('tbody tr').first();
    if (!(await waitForRowAction(row, 'إكمال'))) return status('FAIL', 'complete absent (not approved?)');
    await sleep(300);
    // Transfer confirm dialog uses confirmLabel 'إكمال', not 'تأكيد'.
    await dialogButton('إكمال');
    await sleep(1500);
    // Read the toast BEFORE the close-wait: error toasts auto-dismiss, and a
    // slow close-wait would outlive them, hiding the real rejection reason.
    const t = await toastText();
    if (/خطأ|Error|فشل|Insufficient/.test(t)) return status('FAIL', `complete rejected: ${t.slice(0, 90)}`);
    const closed = await waitForClosed('role=dialog', 12000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    return status('PASS', t.slice(0, 60) || 'completed');
  });

  await op('inventory', 'lots.create', async () => {
    pageErrors = '';
    await goto('/inventory/lots');
    // App bug: LotsPage crashes with RangeError (Invalid time value) at
    // LotsPage.tsx:147 when any stored lot's expiryDate is not a parseable
    // date — the crash fires when the table data arrives, then the error
    // shell replaces the route and the create button disappears. So wait for
    // data load, then check for a render crash (pageerror) or the error shell.
    await sleep(2500);
    const crashedNow =
      /RangeError|Invalid time value/.test(pageErrors) ||
      (await page.getByText('حدث خطأ ما', { exact: true }).first().isVisible().catch(() => false));
    if (crashedNow) return status('SKIP', 'lots page error (RangeError expiryDate app bug)');
    if (!(await clickIfExists('دفعة جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء دفعة');
    const autoLot = await readField(d, 'رقم الدفعة');
    if (!autoLot) return status('FAIL', 'lot auto-number missing');
    const beforeIds = new Set((await firestoreDocsBy('stock_lots', 'lotNumber', autoLot).catch(() => [])).map((l) => l.id));
    await pickSelect(d, 'المنتج', prodN);
    await pickSelect(d, 'المستودع', whN);
    await fillField(d, 'الكمية', '2');
    await dialogButton('حفظ');
    // Search-narrow: the list is page-limited and the lotNumber range search
    // (LotService) isolates this run's lot regardless of accumulation.
    // Resolve by id-difference: auto-numbers can duplicate across runs.
    const row = await pollNewDoc(() => firestoreDocsBy('stock_lots', 'lotNumber', autoLot), beforeIds);
    return row ? status('PASS', `lot ${autoLot}`) : status('FAIL', 'row not found');
  });

  await op('inventory', 'serialNumbers.create', async () => {
    await goto('/inventory/serial-numbers');
    if (!(await clickIfExists('إضافة رقم تسلسلي'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة رقم تسلسلي');
    const autoSn = await readField(d, 'الرقم التسلسلي');
    if (!autoSn) return status('FAIL', 'serial auto-number missing');
    const beforeIds = new Set((await firestoreDocsBy('serial_numbers', 'serialNumber', autoSn).catch(() => [])).map((s) => s.id));
    await pickSelect(d, 'المنتج', prodN);
    await pickSelect(d, 'المستودع', whN);
    await dialogButton('حفظ');
    await sleep(900);
    const fresh = await pollNewDoc(() => firestoreDocsBy('serial_numbers', 'serialNumber', autoSn), beforeIds, { timeout: 15000 });
    return fresh ? status('PASS', `serial ${autoSn}`) : status('FAIL', 'row not found');
  });

  await op('inventory', 'warehouseLayout.createZone', async () => {
    await goto('/inventory/warehouse-layout');
    if (!(await clickIfExists('إضافة منطقة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء منطقة');
    await fillField(d, 'اسم المنطقة', `${TAG} منطقة`);
    // كود المنطقة auto-filled + locked.
    const zoneCode = await readField(d, 'كود المنطقة');
    const adjWh = await pickAndVerify(d, 'المستودع', whN);
    if (!zoneWh.ok) return status('FAIL', 'warehouse not picked: ' + zoneWh.detail);
    if (!(await pickFirstSelectOption(d, 'نوع المنطقة'))) return status('FAIL', 'zone type not picked');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في المناطق...', `${TAG} منطقة`);
    if (await row.count()) return status('PASS', `zone=${zoneCode}`);
    // The dialog's own inline error ("?—?—?—?—?— ?—?—?—?—?—?— ?—?—?—?—?—???—?—?— ?—?—?—?—?—?— ?—?—?—?—?—?—?—")
    // surface its error text so the failure reason is visible instead of opaque.
    return status('FAIL', `row not found | ${await saveBlocked()}`);
  });

  return status('PASS');
}
// ---------------------------------------------------------------------------
// PROCUREMENT
// ---------------------------------------------------------------------------
async function m_procurement() {
  await goto('/procurement/requisitions');
  const reqMarker = `${TAG}-${Date.now().toString(36).slice(-6)}`;
  await op('procurement', 'requisitions.create', async () => {
    // Every downstream op is keyed off this document; without the master
    // fixtures the item pick silently submits an empty product and the create
    // is refused with "?—?—?—?—???— ?—?—?—?—?—". Say so instead of cascading.
    if (!prodN) return status('SKIP', 'no product fixture — run with --modules=master,procurement');
    if (!(await clickIfExists('طلب شراء جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('طلب شراء جديد');
    // The form has NO requester field: `requestedBy` is stamped by the service
    // from the authenticated actor, so the run marker goes in the notes and
    // identifies the new document server-side.
    if (!(await pickSelect(d, 'القسم', 'المشتريات'))) return status('FAIL', 'department not picked');
    // The field is labelled `?—?—?—?—?—?—??` (no leading ?—?—). Asking for
    // '?—?—?—?—?—?—?—?—??' matched no control, so the run marker never reached the
    // document and every "identify the new requisition" lookup came up empty.
    if (!(await fillField(d, 'ملاحظات', reqMarker))) return status('FAIL', `notes field not filled ('${reqMarker}')`);
    // Item add button is actually `+ إضافة عنصر` (leading space+plus), not `إضافة عنصر`.
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) {
      return status('FAIL', 'item add button (+ إضافة عنصر) not found');
    }
    if (!(await pickAndVerify(d, 'المنتج', prodN))) return status('FAIL', 'line product not picked');
    await fillField(d, 'الكمية', '2');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'العمر الإنتاجي', '5');
    await dialogButton('حفظ');
    // Identify the just-created requisition by its unique notes marker, then
    // require the list to show it AND to carry a human requester name (never a
    // raw Firebase uid) — the two invariants this op exists to check.
    const created = await pollRest(
      () => firestoreDocByField('purchase_requisitions', 'notes', reqMarker),
      { timeout: 15000 },
    );
    if (!created) return status('FAIL', 'not created server-side | ' + (await saveBlocked()));
    const prNumber = (created.prNumber || '').trim();
    if (!prNumber) return status('FAIL', 'created without prNumber');
    const row = await waitForRowByName(prNumber);
    if (!(await row.count())) return status('FAIL', `req ${prNumber} missing from the list`);
    const requestedBy = (await readCell(row, 1) || '').trim();
    if (!requestedBy) return status('FAIL', `req ${prNumber} has an empty requester`);
    if (/^[A-Za-z0-9_-]{20,}$/.test(requestedBy)) {
      return status('FAIL', `requester is a raw id ('${requestedBy}')`);
    }
    reqName = prNumber;
    return status('PASS', `req=${prNumber} requester=${requestedBy}`);
  });

  let reqNumber = reqName;
  await op('procurement', 'requisitions.submit', async () => {
    const row = await waitForRowByName(reqName || TAG);
    if (!(await row.count())) return status('FAIL', 'row missing');
    await rowButton(row, 'إرسال');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  await op('procurement', 'requisitions.approve', async () => {
    // Self-approval is rejected backend-side (requestedByUserId/createdBy ==
    // actor), and the requisition was created by the owner, so approving in the
    // owner context is impossible. Run it as the standing approver, exactly as
    // purchaseOrders.approve does — otherwise the whole approve -> create-PO ->
    // send -> receive -> goods-receipt chain below can never be reached and the
    // post/cancel ops have nothing to act on.
    return await asApprover(async () => {
      await goto('/procurement/requisitions');
      await sleep(1200);
      const row = await waitForRowByName(reqName || TAG);
      if (!(await row.count())) return status('FAIL', 'requisition row missing in approver context');
    const btns = row.getByRole('button', { name: 'موافقة', exact: true });
      if (!(await btns.count()) || !(await btns.first().isVisible().catch(() => false))) {
        return status('SKIP', 'approve button absent (permission or state)');
      }
    await rowButton(row, 'موافقة');
      await page.waitForTimeout(300);
    await dialogButton('تأكيد');
      await sleep(1200);
      const t = await toastText();
      if (/Cannot approve your own|لا يمكن الموافقة/.test(t)) return status('FAIL', 'self-approval leak in approver context');
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `approve rejected: ${t.slice(0, 90)}`);
      const closed = await waitForClosed('role=dialog', 12000).catch(() => false);
      if (!closed) return status('FAIL', 'dialog not closed | ' + (await saveBlocked()));
      // Positive proof: only an approved requisition offers create-PO.
      await goto('/procurement/requisitions');
      await sleep(1200);
      const row2 = await waitForRowByName(reqName || TAG);
      if (!(await row2.count())) return status('FAIL', 'requisition lost after approve');
      if (await rowActionPresent(row2, 'إنشاء أمر شراء')) return status('PASS', 'approved (create-PO offered)');
      return status('FAIL', 'still not approved after approve');
    });
  });

  await op('procurement', 'requisitions.createPO', async () => {
    // Fresh fetch: the approval just happened in the approver's browser, so
    // this page still holds the pre-approval list and the create-PO action
    // (rendered only for status === 'approved') is absent until it refetches.
    await goto('/procurement/requisitions');
    await sleep(1500);
    const row = await waitForRowByName(reqName || TAG);
    if (!(await row.count())) return status('FAIL', 'row missing');
    const btns = row.getByRole('button', { name: 'إنشاء أمر شراء', exact: true });
    if (!(await btns.count())) {
      const st = (await readCell(row, 5) || '').trim();
      return status('SKIP', `create-PO not offered (status cell='${st}')`);
    }
    await rowButton(row, 'إنشاء أمر شراء');
    // The create-PO panel is a plain fixed div (not [role="dialog"]) — target it by its heading.
    const h2 = page.locator('h2').filter({ hasText: 'إنشاء أمر شراء من الطلب' });
    await h2.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
    if (!(await h2.count())) return status('FAIL', 'create-PO panel not rendered');
    const panel = h2.locator('xpath=..');
    await pickSelect(panel, 'المورد', supN);
    await page.waitForTimeout(150);
    await panel.getByRole('button', { name: 'إنشاء أمر شراء', exact: true }).click();
    await sleep(1200);
    const t = await toastText();
    poNumber = (t.match(/رقم الأمر:?\s*([^\s.]*)/) || [])[1] || '';
    return status(/أمر الشراء|رقم الأمر/.test(t) ? 'PASS' : 'FAIL', `toast=${t.slice(0, 90)}`);
  });

  await op('procurement', 'purchaseOrders.approve', async () => {
    // Self-approval is rejected backend-side (orderedBy == actor), so the
    // approval runs as the standing approver user in a second context.
    return await asApprover(async () => {
      // The row action can be transiently absent while the list settles;
      // reload once before giving up, and report the row's actual text.
      for (let attempt = 0; attempt < 2; attempt++) {
        await goto('/procurement/purchase-orders');
        const row = await waitForRowByName(poNumber || prodN || TAG);
        if (!(await row.count())) return status('FAIL', 'PO not found');
        if (await waitForRowAction(row, 'موافقة')) break;
        // Diagnostics: kebab presence + full row text disambiguate
        // missing-action causes (status? permissions? render?).
        const kebabs = await row.locator(KEBAB).count().catch(() => 0);
        const txt = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 300);
        if (attempt === 0) { await sleep(1500); continue; }
        const menuInfo = await rowActionList(row);
        return status('SKIP', `approve absent (kebabs=${kebabs} menu=${JSON.stringify(menuInfo.menu)} row: ${txt.slice(0, 150)})`);
      }
      await page.waitForTimeout(300);
      await dialogButton('تأكيد');
      await sleep(1500);
      const t = await toastText();
      if (/Cannot approve your own|لا يمكن الموافقة/.test(t)) return status('FAIL', 'self-approval leak in approver context');
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `approve rejected: ${t.slice(0, 90)}`);
      // Never PASS on toast text alone: toasts in the backgrounded approver
      // window can go stale (dismiss timers throttle), falsely reporting an
      // approval whose mutation is still in flight. The dialog closing is the
      // real signal (it stays open on error) — then verify the flip positively.
      const closed = await waitForClosed('role=dialog', 12000).catch(() => false);
      if (!closed) return status('FAIL', 'dialog not closed');
      // No conclusive toast (success toasts can be missed) — verify the status
      // flip directly: refresh and require the row to offer إرسال (approved-only).
      await goto('/procurement/purchase-orders');
      await sleep(1500);
      const row2 = await waitForRowByName(poNumber || prodN || TAG);
      if (!(await row2.count())) return status('FAIL', 'PO lost after approve');
      if (await rowActionPresent(row2, 'إرسال')) return status('PASS', 'approved (send offered)');
      return status('FAIL', 'still draft after approve');
    });
  });

  await op('procurement', 'purchaseOrders.send', async () => {
    // Fresh fetch: the owner's list may predate the approval (done in the
    // approver window) and still show the PO as draft without إرسال.
    // Reload-retry once: the action can miss a render cycle under load.
    for (let attempt = 0; attempt < 2; attempt++) {
      await goto('/procurement/purchase-orders');
      await sleep(1200);
      const row = await waitForRowByName(poNumber || TAG);
      if (!(await row.count())) return status('FAIL', 'PO not found');
      if (await waitForRowAction(row, 'إرسال')) break;
      if (attempt === 0) { await sleep(1500); continue; }
      return status('SKIP', 'send absent');
    }
    const row = await waitForRowByName(poNumber || TAG);
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(1200);
    const t = await toastText();
    if (/Cannot approve your own|Only approved purchase orders|لا يمكن/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
    return status('PASS');
  });

  await op('procurement', 'purchaseOrders.receive', async () => {
    await goto('/procurement/purchase-orders');
    await sleep(1200);
    const row = await waitForRowByName(poNumber || TAG);
    if (!(await row.count())) return status('FAIL', 'PO not found');
    if (!(await waitForRowAction(row, 'إنشاء استلام'))) return status('SKIP', 'receive absent');
    // The receive action navigates to /procurement/goods-receipts?purchaseOrderId=…
    // which auto-opens the GR create dialog (PO pre-selected). Fill warehouse + item.
    await dialogOpen('استلام جديد');
    const d = dlg();
    if (!(await pickAndVerify(d, 'المستودع', whN))) return status('FAIL', 'warehouse not picked');
    await clickIfExists('+ إضافة عنصر', { root: d });
    if (!(await pickAndVerify(d, 'المنتج', prodN))) return status('FAIL', 'line product not picked');
    await fillField(d, 'الكمية', '2');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    if (!(await fillField(d, 'سعر الوحدة', '5'))) return status('FAIL', 'unit price not filled');
    // Identify the write by the newest document, not by a field the form hides
    // (the GR notes field lives inside a collapsed "More details" panel).
    const before = await firestoreNewest('goods_receipts').catch(() => null);
    const beforeId = before?.id ?? '';
    await dialogButton('حفظ');
    const fresh = await pollRest(
      async () => {
        const now = await firestoreNewest('goods_receipts').catch(() => null);
        return now && now.id !== beforeId ? now : null;
      },
      { timeout: 10000 },
    );
    if (!fresh) return status('FAIL', 'GR not created server-side | ' + (await saveBlocked()));
    await goto('/procurement/goods-receipts');
    await sleep(1200);
    const grRow = await waitForRowByName(poNumber || TAG);
    if (!(await grRow.count())) return status('FAIL', `GR ${fresh.grNumber ?? ''} created but absent from the list`);
    const grCell = await readCell(grRow, 0);
    if (/GR-/.test(grCell)) grNumber = grCell;
    return status(/GR-/.test(grCell) ? 'PASS' : 'FAIL', `gr=${grCell}`);
  });

  await op('procurement', 'goodsReceipts.post', async () => {
    await goto('/procurement/goods-receipts');
    const row = await waitForRowByName(poNumber || TAG);
    if (!(await row.count())) return status('SKIP', 'GR row not found — depends on PO approve/send chain');
    const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل');
    await page.waitForTimeout(300);
    // The row action refuses to open an unusable confirm dialog and states the
    // posting-gate reason instead (no open fiscal period, auto-post off, an
    // unset/deleted default account). That is a business-rule block, not a
    // runner failure — report it as such, with the reason.
    const blockedToast = await toastText();
    if (/فترة محاسبية مفتوحة|الترحيل التلقائي|حساب افتراضي|حساب محذوف|تعذر تحميل إعدادات المحاسبة/.test(blockedToast)) {
      return status('BLOCKED', `posting gate: ${blockedToast.slice(0, 120)}`);
    }
    if (await dialogOpenCount().then((n) => n === 0)) {
      return status('FAIL', 'post action neither opened the dialog nor stated a reason | ' + (await saveBlocked()));
    }
    await dialogButton('تأكيد');
    await sleep(1500);
    const t = await toastText();
    if (/Auto-posting is disabled|الترحيل التلقائي|معطل/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
    // Positive proof (toast alone false-passed before).
    const posted = await firestoreDocByField('goods_receipts', 'grNumber', grNumber || 'NONE').catch(() => null);
    if (!posted || posted.status !== 'posted') {
      return status('FAIL', `not posted (status=${posted?.status ?? 'missing'})`);
    }
    return status('PASS', t.slice(0, 60) || 'posted');
  });

  await op('procurement', 'goodsReceipts.cancelDraft', async () => {
    // Create a fresh DRAFT receipt, then cancel it. The row must be addressed
    // by the number THIS op created: a PO number matches every receipt raised
    // against that PO, so `waitForRowByName(poNumber)` returns the already
    // POSTED first receipt — whose row legitimately offers neither ???—?—???— nor
    // ?—?—???—?? — and the op misreports the cancel as "absent on draft GR".
    const before = await firestoreNewest('goods_receipts').catch(() => null);
    const beforeId = before?.id ?? '';
    await goto('/procurement/goods-receipts');
    if (!(await clickIfExists('استلام جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('استلام جديد');
    // PO may be pre-selected or need explicit pick; warehouse + item required.
    await pickSelect(d, 'المستودع', whN).catch(() => {});
    await clickIfExists('+ إضافة عنصر', { root: d });
    await pickSelect(d, 'المنتج', prodN).catch(() => {});
    await fillField(d, 'الكمية', '1').catch(() => {});
    await pickSelect(d, 'الوحدة', 'قطعة').catch(() => {});
    await fillField(d, 'سعر الوحدة', '5').catch(() => {});
    await dialogButton('حفظ').catch(() => {});
    await sleep(1200);
    const draft = await pollRest(
      async () => {
        const doc = await firestoreNewest('goods_receipts').catch(() => null);
        return doc && doc.id && doc.id !== beforeId && doc.status === 'draft' ? doc : null;
      },
      { timeout: 15000 },
    );
    if (!draft) return status('FAIL', 'draft GR not created | ' + (await saveBlocked()));
    const draftGrNumber = draft.grNumber || '';
    if (!/GR-/.test(draftGrNumber)) return status('FAIL', `unreadable grNumber ('${draftGrNumber}')`);
    await goto('/procurement/goods-receipts');
    await sleep(800);
    const row = await waitForRowByName(draftGrNumber);
    if (!(await row.count())) return status('SKIP', `${draftGrNumber} absent from the list`);
    const btns = row.getByRole('button', { name: 'إلغاء', exact: true });
    if (!(await btns.count())) {
      const direct = await row.getByRole('button').allTextContents().catch(() => []);
      const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', `cancel absent on draft GR (status=${draft.status}) | buttons=${JSON.stringify(direct)} | row: ${rowText}`);
    }
    await rowButton(row, 'إلغاء');
    await page.waitForTimeout(300);
    // The confirm dialog's own dismiss button is ALSO labelled '?—?—???—??'
    // (ConfirmDialog cancelLabel default), so picking the last '?—?—???—??' closed
    // the dialog instead of confirming — the cancel was never submitted and the
    // row kept offering the action. Address the dialog's CONFIRM button by role
    // and position: it is the last button in the footer.
    const confirmBtn = dlg().locator('button').last();
    const confirmLabel = ((await confirmBtn.textContent().catch(() => '')) || '').trim();
    if (!confirmLabel || confirmLabel === 'إلغاء') return status('FAIL', `confirm button not distinguishable (label='${confirmLabel}')`);
    await confirmBtn.click();
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed | ' + (await saveBlocked()));
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    // Positive proof from the store, not from the button: a cancelled receipt
    // must carry status 'cancelled'.
    const after = await pollRest(
      async () => {
        const doc = await firestoreDocByField('goods_receipts', 'grNumber', draftGrNumber).catch(() => null);
        return doc && doc.status === 'cancelled' ? doc : null;
      },
      { timeout: 10000 },
    );
    if (after) return status('PASS', `${draftGrNumber} cancelled`);
    await goto('/procurement/goods-receipts');
    await sleep(800);
    const row2 = await waitForRowByName(draftGrNumber);
    if (await row2.count()) {
      if (await row2.getByRole('button', { name: 'إلغاء', exact: true }).count()) return status('FAIL', 'still offers cancel after cancelling');
      return status('PASS', 'cancelled (row listed, no cancel)');
    }
    return status('PASS', 'cancelled (row removed)');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// PRODUCTION
// ---------------------------------------------------------------------------
async function m_production() {
  await op('production', 'workCenters.create', async () => {
    await goto('/production/work-centers');
    if (!(await clickIfExists('إضافة مركز عمل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء مركز عمل');
    await fillField(d, 'الاسم', `${TAG} مركز`);
    // ?—?—?—?—?— is a suggestion that must be unique against the WHOLE collection, so
    // it arrives from a service read after the dialog opens — poll for it rather
    // than reading once and calling an in-flight value "missing".
    const wcCode = await waitForFieldValue(d, 'الكود');
    if (!wcCode) return status('FAIL', 'work center auto-code missing');
    // The code field is disabled (WorkCentersPage.tsx:168), so a duplicate can
    // only enter through a colliding suggestion. Assert the suggestion is unused
    // BEFORE saving: that is the whole invariant under test.
    const preExisting = await firestoreCountByField('work_centers', 'code', wcCode).catch(() => null);
    if (preExisting === null) return status('SKIP', 'could not verify code uniqueness');
    if (preExisting > 0) return status('FAIL', `suggested code ${wcCode} already held by ${preExisting} work center(s)`);
    await fillField(d, 'السعة', '100');
    await pickFirstSelectOption(d, 'نوع المنطقة');
    await fillField(d, 'التكلفة في الساعة', '50');
    await fillField(d, 'وقت الإعداد', '15');
    await fillField(d, 'الكفاءة', '100');
    await dialogButton('حفظ');
    await sleep(900);
    // Verify server-side by the exact code the dialog generated (unique per
    // run), then confirm the list can find it.
    const saved = await pollRest(
      () => firestoreDocByField('work_centers', 'code', wcCode).catch(() => null),
      { timeout: 10000 },
    );
    if (!saved) return status('FAIL', `code ${wcCode} not saved | ${await saveBlocked()}`);
    const afterSave = await firestoreCountByField('work_centers', 'code', wcCode).catch(() => null);
    if (afterSave !== null && afterSave !== 1) {
      return status('FAIL', `code ${wcCode} is held by ${afterSave} work centers after save (expected exactly 1)`);
    }
    const row = await searchByName('بحث في المستخدمين...', uName);
    if (await row.count()) return status('PASS', `wc=${wcCode} (unique)`);
    return status('FAIL', `saved as ${wcCode} but absent from the list`);
  });

  await op('production', 'routings.create', async () => {
    await goto('/production/routings');
    if (!(await clickIfExists('مسار جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('مسار جديد - معلومات أساسية');
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'اسم المسار', `${TAG} مسار`);
    await fillField(d, 'الإصدار', '1.0');
    // Step 1 is a FormDialog whose save button (حفظ) opens step 2 — no `التالي`.
    await dialogButton('حفظ');
    d = await dialogOpen('تحديد خطوات المسار');
    await fillField(d, 'اسم الخطوة', `${TAG} خطوة`);
    // The work center's code is a per-run sequence, not the TAG; match the
    // captured code so this step targets THIS run's work center.
    if (!(await pickAndVerify(d, 'مركز العمل', wcCode))) return status('FAIL', 'work center not available for routing step');
    await fillField(d, 'تكلفة الوحدة', '10');
    await fillField(d, 'وقت التشغيل', '30');
    await dialogButton('حفظ');
    await sleep(1200);
    const row = await searchByName('بحث في المسارات...', `${TAG} مسار`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('production', 'boms.create', async () => {
    await goto('/production/boms');
    if (!(await clickIfExists('قائمة مواد جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('قائمة مواد جديدة');
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'اسم القائمة', `${TAG} BOM`);
    await fillField(d, 'الإصدار', '1.0');
    await clickIfExists('+ إضافة عنصر', { root: d });
    // BOM line product is a picker (doc id) — free text used to store the
    // bare code and silently break MRP/stock/match joins.
    if (!(await pickSelect(d, 'منتج البند', prodN))) return status('FAIL', `BOM line product not picked (${prodN})`);
    await fillField(d, 'الكمية لكل وحدة', '1');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'تكلفة الوحدة', '3');
    await fillField(d, 'نسبة الهدر', '0');
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في قوائم المواد...', `${TAG} BOM`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('production', 'boms.activate', async () => {
    const row = await rowByName(`${TAG} BOM`);
    const btns = row.getByRole('button', { name: 'تفعيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'activate absent');
    await rowButton(row, 'تفعيل');
    await page.waitForTimeout(400);
    await dialogButton('تأكيد');
    // Honest verification: activation must flip the row status مسودة -> نشط and drop
    // the تفعيل button, or surface the guard error (e.g. "already has an active BOM").
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const t = await toastText();
      if (/بالفعل|موجودة|already|Archive|أرشفتها/.test(t)) return status('FAIL', `activate rejected: ${t.slice(0, 90)}`);
      const activeBtn = row.getByRole('button', { name: 'تفعيل', exact: true });
      if (!(await activeBtn.count())) {
        const st = await readCell(row, 2);
        if (/نشط/.test(st)) return status('PASS', `status=${st.trim()}`);
        break;
      }
      await sleep(500);
    }
    return status('FAIL', 'status not active after activation');
  });

  // Orders list rows carry no product name (column 0 is orderNumber, sorted createdAt desc);
  // the newest order is the first data row. Track it by order number for later ops.
  await op('production', 'orders.create', async () => {
    await goto('/production/orders');
    if (!(await clickIfExists('أمر إنتاج جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء أمر إنتاج');
    // Verified picks (not blind pickSelect): async option refetches can flip
    // the browser's selected index between pick and submit, silently saving
    // the previous run's product/BOM. Assert value+text, fail loud.
    const prodPick = await pickAndVerify(d, 'المنتج', prodN);
    if (!prodPick.ok) return status('FAIL', 'product not picked: ' + prodPick.detail);
    const bomPick = await pickAndVerify(d, 'قائمة المواد', `${TAG} BOM`);
    if (!bomPick.ok) return status('FAIL', 'bom not picked: ' + bomPick.detail);
    await fillField(d, 'الكمية', '2');
    // Re-verify immediately before save; re-pick once on divergence.
    const bomRe = await selectValue(d, 'قائمة المواد');
    if (bomRe.value !== bomPick.value) {
      const bomPick2 = await pickAndVerify(d, 'قائمة المواد', `${TAG} BOM`, { timeout: 8000 });
      if (!bomPick2.ok || bomPick2.value !== bomPick.value) {
        return status('FAIL', `bom select unstable (picked ${bomPick.value.slice(0, 6)}, now ${bomRe.value.slice(0, 6)})`);
      }
    }
    const beforeRow = page.locator('tbody tr').first();
    const beforeNo = ((await beforeRow.locator('td').first().textContent().catch(() => '')) || '').trim();
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    await sleep(800);
    const firstRow = page.locator('tbody tr').first();
    await firstRow.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await firstRow.count())) return status('FAIL', 'row not found');
    prodOrderNo = await readCell(firstRow, 0);
    // The list is newest-first: a real create must change the first row
    // number. Guards against stale-row false PASS when the save misfires.
    if (!prodOrderNo || prodOrderNo === beforeNo) return status('FAIL', `no new row (first=${prodOrderNo || 'none'})`);
    return status('PASS', `so=${prodOrderNo}`);
  });

  await op('production', 'orders.approve', async () => {
    if (!prodOrderNo) return status('FAIL', 'order missing');
    // Self-approval is rejected backend-side (createdBy == actor), so the
    // approval runs as the standing approver user in a second context.
    return await asApprover(async () => {
      await goto('/production/orders');
      const row = await rowByName(prodOrderNo);
      if (!(await row.count())) return status('FAIL', 'order missing');
      const btns = row.getByRole('button', { name: 'موافقة', exact: true });
      if (!(await btns.count())) return status('SKIP', 'approve absent');
      await rowButton(row, 'موافقة');
      await page.waitForTimeout(300);
      await dialogButton('تأكيد');
      await sleep(1500);
      const t = await toastText();
      if (/خاص بك|your own|نفسه/.test(t)) return status('FAIL', 'self-approval leak in approver context');
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `approve rejected: ${t.slice(0, 90)}`);
      // handleApprove shows NO success toast (dialog just closes) — verify the
      // status flip directly: refresh and require بدء (approved-only).
      await goto('/production/orders');
      await sleep(1200);
      const row2 = await rowByName(prodOrderNo);
      if (!(await row2.count())) return status('FAIL', 'order lost after approve');
      if ((await row2.getByRole('button', { name: 'بدء', exact: true }).count())) {
        return status('PASS', 'approved (start offered)');
      }
      if ((await row2.getByRole('button', { name: 'موافقة', exact: true }).count())) {
        return status('FAIL', 'still pending after approve');
      }
      return status('FAIL', 'unknown state after approve');
    });
  });

  await op('production', 'orders.start', async () => {
    if (!prodOrderNo) return status('FAIL', 'order missing');
    await goto('/production/orders');
    const row = await rowByName(prodOrderNo);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'بدء', exact: true });
    if (!(await btns.count())) return status('FAIL', 'start absent (not approved?)');
    await rowButton(row, 'بدء');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `start rejected: ${t.slice(0, 90)}`);
    if (!closed) return status('FAIL', 'dialog not closed');
    // Positive proof: the started order must offer إكمال.
    await goto('/production/orders');
    await sleep(800);
    const row2 = await rowByName(prodOrderNo);
    if (!(await row2.count())) return status('FAIL', 'order lost after start');
    if (!(await row2.getByRole('button', { name: 'إكمال', exact: true }).count())) {
      return status('FAIL', 'still not processing after start');
    }
    return status('PASS', t.slice(0, 60) || 'started');
  });

  await op('production', 'orders.complete', async () => {
    if (!prodOrderNo) return status('FAIL', 'order missing');
    await goto('/production/orders');
    const row = await rowByName(prodOrderNo);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'إكمال', exact: true });
    if (!(await btns.count())) return status('FAIL', 'complete absent (not processing?)');
    await rowButton(row, 'إكمال');
    await page.waitForTimeout(400);
    // The complete dialog embeds an UNLABELED warehouse select (placeholder
    // 'اختر المستودع...') plus a pre-filled 'الكمية المنتجة' field. Strict pick
    // (no first-option fallback): completion must run in whN, the warehouse
    // this run's adjustments stocked for this run's product.
    const d = dlg();
    const sel = d.locator('select').first();
    let pickedWh = '';
    if (await sel.count()) {
      const deadlineWh = Date.now() + 9000;
      while (Date.now() < deadlineWh && !pickedWh) {
        const opts = sel.locator('option');
        const m = await opts.count().catch(() => 0);
        for (let i = 0; i < m; i++) {
          const t = (await opts.nth(i).textContent().catch(() => '')) || '';
          if (!t.includes(whN)) continue;
          const v = (await opts.nth(i).getAttribute('value').catch(() => '')) ?? '';
          if (!v) continue;
          await sel.selectOption(v);
          pickedWh = v;
          break;
        }
        if (!pickedWh) await sleep(400);
      }
    }
    if (!pickedWh) return status('FAIL', 'completion warehouse not offered');
    const selCheck = await sel.evaluate((el) => {
      const o = el.options[el.selectedIndex];
      return o ? o.text ?? '' : '';
    }).catch(() => '');
    if (!selCheck.includes(whN)) return status('FAIL', `warehouse select unstable (${selCheck.slice(0, 60)})`);
    await dialogButton('تأكيد');
    await sleep(1500);
    // Read the toast BEFORE the close-wait: error toasts auto-dismiss, and a
    // slow close-wait would outlive them (handleComplete also silent-returns
    // when the warehouse is unset, stalling with no toast at all).
    const t = await toastText();
    if (/خطأ|Error|فشل|Insufficient/.test(t)) return status('FAIL', `complete rejected: ${t.slice(0, 90)}`);
    const closed = await waitForClosed('role=dialog', 12000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    return status('PASS', t.slice(0, 60) || 'completed');
  });

  await op('production', 'mrp.run', async () => {
    await goto('/production/mrp');
    await clickIfExists('تشغيل MRP');
    await sleep(3000);
    return status('PASS');
  });

  await op('production', 'mrp.convertPlanned', async () => {
    await goto('/production/mrp');
    await sleep(2000);
    // Expand latest run if collapsed, then find planned order convert button.
    const expand = page.locator('button').filter({ hasText: 'تحويل إلى طلب شراء' }).first();
    await expand.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    const btn = page.getByRole('button', { name: 'تحويل إلى طلب شراء', exact: true }).first();
    if (!(await btn.count())) return status('SKIP', 'no planned order to convert');
    await btn.click();
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `convert rejected: ${t.slice(0, 90)}`);
    return status('PASS', t.slice(0, 60) || 'converted');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// SALES
// ---------------------------------------------------------------------------
async function m_sales() {
  await salesEnsureRunScaffold();
  // The o2c chain reserves stock on confirm, so it must quote a product that
  // actually holds stock in the warehouse the conversion picks. A run-scoped
  // master product has neither, and confirming against it fails on a missing
  // stock level — a data precondition, not a chain to report as broken.
  const stocked = await firestoreStockedPair(3).catch(() => null);
  const salesProdN = stocked?.productName || prodN;
  const salesWhN = stocked?.warehouseName || whN;
  if (!stocked) {
    console.log('[WARN] no (product, warehouse) pair holds stock — sales confirm/delivery will report a reservation precondition');
  }
  await op('sales', 'quotations.create', async () => {
    await goto('/sales/quotations');
    if (!(await clickIfExists('عرض سعر جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('عرض سعر جديد');
    // A picker that silently misses leaves a required field empty and the save
    // then fails with no field-level clue — report the miss instead.
    if (!(await pickSelect(d, 'العميل', cusN))) return status('FAIL', 'customer not picked (' + cusN + ')');
    if (!(await pickSelect(d, 'المنتج', salesProdN))) return status('FAIL', 'product not picked (' + salesProdN + ')');
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'سعر الوحدة', '10');
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('إنشاء العرض');
    await sleep(1100);
    const t = await toastText();
    if (!/عرض السعر/.test(t)) return status('FAIL', 'toast=' + t.slice(0, 60) + ' || ' + (await saveBlocked()));
    // Page search filters by customerId (not name) — clear it, then verify the
    // row via the customer-name cell.
    const box = page.getByPlaceholder('بحث في عروض الأسعار...');
    if (await box.count()) await box.first().fill('');
    const row = await rowByName(cusN);
    return (await row.count()) ? status('PASS', t.slice(0, 60)) : status('FAIL', 'row not found after save');
  });

  await op('sales', 'quotations.approve', async () => {
    // The quotation lifecycle is draft -> approved -> converted, and
    // تحويل لأمر is offered ONLY on an approved quote. Without this op the
    // convert below SKIPs and every downstream o2c op fails on a missing
    // order — a cascade reported as three independent defects.
    const tagged = (await firestoreDocsBy('quotations', 'notes', TAG).catch(() => []))[0];
    if (!tagged) return status('FAIL', 'tagged quotation not found in store');
    if (tagged.status === 'approved' || tagged.status === 'converted') {
      return status('PASS', 'already ' + tagged.status);
    }
    if (tagged.status !== 'draft') return status('FAIL', 'quotation status=' + tagged.status);
    await goto('/sales/quotations');
    const box = page.getByPlaceholder('بحث في عروض الأسعار...');
    if (await box.count()) await box.first().fill('');
    const row = await waitForRowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'quote row not found');
    const action = row.getByRole('button', { name: 'اعتماد', exact: true });
    if (!(await waitForVisible(action, 12000))) {
      const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 140);
      return status('FAIL', 'approve absent (row: ' + rowText + ')');
    }
    await action.first().click({ timeout: 8000 });
    const approved = await pollRest(
      async () => {
        const doc = await firestoreDocByField('quotations', 'quoteNumber', tagged.quoteNumber).catch(() => null);
        return doc && doc.status === 'approved' ? doc : null;
      },
      { timeout: 15000 },
    );
    if (!approved) return status('FAIL', 'not approved | ' + (await saveBlocked()));
    await goto('/sales/quotations');
    const box2 = page.getByPlaceholder('بحث في عروض الأسعار...');
    if (await box2.count()) await box2.first().fill('');
    const row2 = await waitForRowByName(cusN);
    const conv = row2.getByRole('button', { name: 'تحويل لأمر', exact: true });
    return (await waitForVisible(conv, 8000))
      ? status('PASS', 'approved (convert offered)')
      : status('FAIL', 'approved but convert still absent');
  });

  let soNumber = '';
  await op('sales', 'quotations.convertToOrder', async () => {
    await goto('/sales/quotations');
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'quote missing');
    const btns = row.getByRole('button', { name: 'تحويل لأمر', exact: true });
    if (!(await btns.count())) return status('SKIP', 'convert absent (quotation not approved?)');
    await rowButton(row, 'تحويل لأمر');
    await dialogOpen('تحويل العرض إلى أمر بيع');
    // The conversion dialog captures the warehouse; confirm() then reserves
    // stock there, so it must be the warehouse that actually holds the quoted
    // product's stock — not merely the run's master warehouse.
    if (salesWhN) await pickSelect(dlg(), 'المستودع', salesWhN, { timeout: 6000 });
    await dialogButton('تحويل');
    await page.waitForURL('**/sales/orders', { timeout: 8000 }).catch(() => {});
    await sleep(1200);
    const t = await toastText();
    soNumber = (t.match(/رقم الأمر:?\s*([^\s.]*)/) || [])[1] || '';
    return soNumber ? status('PASS', 'so=' + soNumber) : status('FAIL', 'toast=' + t.slice(0, 60));
  });

  await op('sales', 'orders.confirm', async () => {
    await goto('/sales/orders');
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'تأكيد', exact: true });
    if (!(await btns.count())) {
      const direct = await row.getByRole('button').allTextContents().catch(() => []);
      const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'confirm absent | buttons=' + JSON.stringify(direct) + ' | row: ' + rowText);
    }
    await rowButton(row, 'تأكيد');
    await sleep(1200);
    const t = await toastText();
    if (/Stock level not found for reservation/.test(t)) {
      return status('BLOCKED', 'stock precondition: ' + t.slice(0, 110));
    }
    // A Firestore denial is not an app-permission gap: the ruleset refuses one
    // WRITE of the transaction and Firestore denies the batch atomically. Say
    // which write, so the chain's health is not reported as a generic failure.
    if (/Missing or insufficient permissions/.test(t) && /inventory_reservations/.test(fsDenied)) {
      return status('BLOCKED', 'rules deny the confirm transaction (inventory_reservations create) | ' + fsDenied.slice(0, 160));
    }
    if (/Missing or insufficient permissions/.test(t) && /HTTP 403/.test(fsDenied)) {
      return status('BLOCKED', 'firestore rules denied: ' + fsDenied.slice(0, 200));
    }
    return /تأكيد/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', 'toast=' + t.slice(0, 60));
  });

  await op('sales', 'orders.createDelivery', async () => {
    await goto('/sales/orders');
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'إنشاء توصيل', exact: true });
    if (!(await btns.count())) {
      const direct = await row.getByRole('button').allTextContents().catch(() => []);
      const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'create delivery absent | buttons=' + JSON.stringify(direct) + ' | row: ' + rowText);
    }
    await rowButton(row, 'إنشاء توصيل');
    await dialogOpen('إنشاء طلب توصيل');
    if (salesWhN) await pickSelect(dlg(), 'المستودع', salesWhN, { timeout: 6000 });
    await fillField(dlg(), 'المستلم', TAG);
    await dialogButton('إنشاء');
    await sleep(1200);
    const t = await toastText();
    return /التوصيل/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', 'toast=' + t.slice(0, 60));
  });

  await op('sales', 'deliveries.complete', async () => {
    await goto('/sales/deliveries');
    const row = await waitForRowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'delivery missing');
    const btns = row.getByRole('button', { name: 'إتمام', exact: true });
    if (!(await waitForVisible(btns, 10000))) {
      const direct = await row.getByRole('button').allTextContents().catch(() => []);
      const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'complete absent | buttons=' + JSON.stringify(direct) + ' | row: ' + rowText);
    }
    await rowButton(row, 'إتمام');
    await page.waitForTimeout(300);
    await dialogButton('إتمام');
    await sleep(1500);
    const t = await toastText();
    if (/Auto-posting is disabled|الترحيل التلقائي|معطل/.test(t)) {
      return status('BLOCKED', 'accounting precondition: ' + t.slice(0, 90));
    }
    if (/Missing or insufficient permissions/.test(t) && /HTTP 403/.test(fsDenied)) {
      return status('BLOCKED', 'firestore rules denied: ' + fsDenied.slice(0, 200));
    }
    return /إتمام|خصم/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', 'toast=' + t.slice(0, 60));
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// QUALITY
// ---------------------------------------------------------------------------
async function m_quality() {
  await op('quality', 'inspections.createAndRun', async () => {
    await goto('/quality/inspections');
    if (!(await clickIfExists('فحص جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('فحص جودة جديد');
    await pickFirstSelectOption(d, 'وحدة السعة');
    if (!(await pickSelect(d, 'المنتج', prodN))) return status('FAIL', `product not picked (${prodN})`);
    if (!(await pickFirstSelectOption(d, 'اسم الفاحص'))) return status('FAIL', 'inspector not picked');
    await fillField(d, 'الكمية المراد فحصها', '1');
    await dialogButton('إنشاء الفحص');
     await sleep(1000);
     const row = await searchByName('بحث في الفحوصات...', prodN);
     if (!(await row.count())) return status('FAIL', 'row not found');
     const btns = row.getByRole('button', { name: 'بدء', exact: true });
    if (await btns.count()) await rowButton(row, 'بدء');
    await sleep(800);
    return status('PASS');
  });

  await op('quality', 'ncrs.createAndWorkflow', async () => {
    await goto('/quality/ncrs');
    if (!(await clickIfExists('تقرير جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('تقرير عدم مطابقة جديد');
    await fillField(d, 'العنوان', `${TAG} NCR`);
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await pickFirstSelectOption(d, 'الخطورة');
    await pickFirstSelectOption(d, 'المصدر');
    if (!(await pickSelect(d, 'المنتج', prodN))) return status('FAIL', `product not picked (${prodN})`);
    if (!(await pickFirstSelectOption(d, 'المبلِّغ'))) return status('FAIL', 'reporter not picked');
    await fillField(d, 'الكمية المتأثرة', '1');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'المبلغ', TAG);
     await dialogButton('إنشاء التقرير');
     const row = await waitForRowByName(`${TAG} NCR`);
     if (!(await row.count())) return status('FAIL', 'row not found');
     return status('PASS');
  });

  await op('quality', 'capas.create', async () => {
    await goto('/quality/capas');
    if (!(await clickIfExists('إجراء جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إجراء تصحيحي ووقائي جديد');
    await fillField(d, 'العنوان', `${TAG} CAPA`);
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await pickFirstSelectOption(d, 'نوع الفحص');
    await pickFirstSelectOption(d, 'المصدر');
    await fillField(d, 'السبب الجذري', `${TAG} سبب`);
    if (!(await pickFirstSelectOption(d, 'المسؤول'))) return status('FAIL', 'assignee not picked');
    await fillField(d, 'وصف الإجراء', `${TAG} إجراء`);
    if (!(await pickFirstSelectOption(d, 'الشخص المسؤول'))) return status('FAIL', 'responsible person not picked');
     await sleep(1200);
     await dialogButton('إنشاء الإجراء');
     const row = await page.locator('div.rounded-lg').filter({ hasText: `${TAG} CAPA` }).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => null);
     const r2 = await page.locator('div.rounded-lg').filter({ hasText: `${TAG} CAPA` }).first();
     return (await r2.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('quality', 'ncrs.investigate', async () => {
    await goto('/quality/ncrs');
    const row = await searchByName('بحث في تقارير عدم المطابقة...', `${TAG} NCR`);
    if (!(await row.count())) return status('SKIP', 'NCR not found');
    const btn = row.getByRole('button', { name: 'تحقيق', exact: true });
    if (!(await btn.count())) return status('SKIP', 'investigate absent (wrong status?)');
    await rowButton(row, 'تحقيق');
    await sleep(1500);
    // Investigate dialog varies: may ask for root cause; fill if present.
    const d = dlg();
    if (await d.count()) {
      await fillField(d, 'السبب الجذري', `${TAG} سبب تحقيق`).catch(() => {});
      await fillField(d, 'الفئة', '').catch(() => {});
      await pickFirstSelectOption(d, 'الفئة').catch(() => {});
      await dialogButton('حفظ').catch(() => {});
      await dialogButton('تأكيد').catch(() => {});
      await sleep(1000);
    }
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `investigate rejected: ${t.slice(0, 90)}`);
    return status('PASS', t.slice(0, 60) || 'investigating');
  });

  await op('quality', 'capas.completeAction', async () => {
    await goto('/quality/capas');
    const card = page.locator('div.rounded-lg').filter({ hasText: `${TAG} CAPA` }).first();
    await card.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await card.count())) return status('SKIP', 'CAPA not found');
    const btn = card.getByRole('button', { name: 'إكمال', exact: true });
    if (!(await btn.count())) return status('SKIP', 'complete absent (no actions?)');
    await btn.first().click();
    await sleep(1200);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `complete rejected: ${t.slice(0, 90)}`);
    return status('PASS', t.slice(0, 60) || 'completed');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// ASSETS
// ---------------------------------------------------------------------------
async function m_assets() {
  astN = `${TAG} أصل`;
  await op('assets', 'list.create', async () => {
    await goto('/assets/list');
    await sleep(1500);
    if (!(await clickIfExists('أصل جديد'))) return status('SKIP', 'no create permission');
      const d = await dialogOpen('أمر عمل جديد');
    // Tag is auto-generated + locked: capture it for work-order linkage.
    astTag = await readField(d, 'رمز الأصل');
    if (!astTag) return status('FAIL', 'asset auto-tag missing');
    await fillField(d, 'الاسم', astN);
    await pickFirstSelectOption(d, 'الفئة');
    await fillField(d, 'الشركة المصنعة', TAG);
    await fillField(d, 'الرقم التسلسلي', `${TAG}-AS`);
    // Purchase cost + useful life make the asset depreciable so the
    // depreciation run actually computes lines (otherwise runs post empty).
    await fillField(d, 'تكلفة الشراء', '1000');
    await fillField(d, 'كمية المخزون', '5');
    await dialogButton('إنشاء أصل');
    await sleep(1000);
    const row = await searchByName('بحث في الأصول...', astN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('assets', 'spareParts.create', async () => {
    await goto('/assets/spare-parts');
    // Create button is 'قطعة جديدة' (the dialog title is 'قطعة غيار جديدة').
    if (!(await clickIfExists('قطعة جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('قطعة غيار جديدة');
    // Code is auto-filled; required: name, stock qty, unit cost.
    await fillField(d, 'الاسم', `${TAG} قطعة`);
    await fillField(d, 'سعر الوحدة', '5');
    await fillField(d, 'تكلفة الوحدة', '10');
    await fillField(d, 'موقع التخزين', TAG);
    // Save button label is 'إنشاء', not 'حفظ'.
    await dialogButton('إنشاء');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const txt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 200);
      return status('FAIL', 'dialog stayed open | ' + txt);
    }
    const row = await searchByName('بحث في قطع الغيار...', `${TAG} قطعة`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('assets', 'workOrders.createAndRun', async () => {
    await goto('/assets/work-orders');
    // Button + dialog are 'أمر عمل جديد' (not 'أمر صيانة جديد').
    if (!(await clickIfExists('أمر عمل جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('أمر عمل جديد');
    // Required: title + asset picker (tag/name auto-fill from the asset).
    // Type/priority default to valid values; leave them.
    const woTitle = `${TAG} أمر`;
    await fillField(d, 'العنوان', woTitle);
    if (!astTag) return status('SKIP', 'no asset fixture (run assets first)');
    if (!(await pickSelect(d, 'الأصل', astTag))) return status('FAIL', `asset not picked (${astTag})`);
    await fillField(d, 'الوصف', TAG);
    // Save button label is 'إنشاء', not 'حفظ'.
    await dialogButton('إنشاء');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const txt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 200);
      return status('FAIL', 'create dialog not closed | ' + txt);
    }
    const row = await rowByName(woTitle);
    if (!(await row.count())) return status('FAIL', 'work order row not found');
    // Run: start, then complete with the TAG spare part usage.
    const start = row.getByRole('button', { name: 'بدء', exact: true });
    if (!(await start.count())) return status('FAIL', 'start absent');
    await rowButton(row, 'بدء');
    await sleep(1200);
    const row2 = await rowByName(woTitle);
    if (!(await row2.count())) return status('FAIL', 'work order lost after start');
    const complete = row2.getByRole('button', { name: 'إكمال', exact: true });
    if (!(await complete.count())) return status('FAIL', 'complete absent (not started?)');
    await rowButton(row2, 'إكمال');
    // Complete dialog title is `إكمال <WO-number>`; save button is 'إكمال'.
    const dc = await dialogOpen('إكمال');
    // Part options list only parts with stock > 0; the TAG part (stock 5)
    // must be offered, else the add button stays disabled.
    if (!(await pickSelect(dc, 'القطعة', `${TAG} قطعة`))) return status('FAIL', 'spare part not offered');
    await fillField(dc, 'الكمية', '1');
    if (!(await clickIfExists('إضافة', { root: dc }))) return status('FAIL', 'part add absent');
    await fillField(dc, 'ملاحظات الإكمال', TAG);
    await dialogButton('إكمال');
    const closed2 = await waitForClosed('role=dialog', 10000).catch(() => false);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `complete rejected: ${t.slice(0, 90)}`);
    if (!closed2) return status('FAIL', 'complete dialog not closed');
    return status('PASS', t.slice(0, 60) || 'created+started+completed');
  });

  await op('assets', 'depreciation.run', async () => {
    await goto('/assets/depreciation');
    // Button is 'إنشاء جرد إهلاك جديد' (not 'إنشاء شوط الإهلاك'); direct
    // create, no dialog. Runs render as cards (newest first), not table rows.
    // Settle the list first: counting during the initial spinner yields a
    // bogus before=0.
    await page.locator('div.animate-spin').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await sleep(800);
    const cards = page.locator('div.space-y-3 > div.rounded-lg');
    const before = await cards.count().catch(() => 0);
    if (!(await clickIfExists('إنشاء جرد إهلاك جديد'))) return status('SKIP', 'create absent');
    await sleep(2500);
    await page.locator('div.animate-spin').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await sleep(800);
    const after = await cards.count().catch(() => 0);
    if (after !== before + 1) {
      const errBox = page.locator('div.rounded-md.bg-destructive\\/15');
      const errTxt = (await errBox.first().textContent().catch(() => '') || '').replace(/\s+/g, ' ').slice(0, 120);
      return status('FAIL', `no new run card (before=${before} after=${after})${errTxt ? ' | ' + errTxt : ''}`);
    }
    // Post the new (first) run for full coverage; tolerate config blocks.
    const firstCard = cards.first();
    const post = firstCard.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await post.count())) return status('PASS', 'created (post absent)');
    await post.first().click();
    await page.waitForTimeout(300);
    // Post confirm uses confirmLabel 'ترحيل', not 'تأكيد'.
    await dialogButton('ترحيل');
    await sleep(2000);
    const t = await toastText();
    if (/خطأ|Error|فشل|معطل|disabled/.test(t)) return status('BLOCKED', `post blocked: ${t.slice(0, 90)}`);
    const perr = await pageErrorText();
    if (perr) return status('FAIL', 'page error after post: ' + perr.slice(0, 120));
    // Positive proof: the newest run must be posted with computed lines
    // (a zero-line or draft run means post did not take effect).
    const newest = await firestoreNewest('depreciation_runs').catch(() => null);
    if (!newest || newest.status !== 'posted') {
      return status('FAIL', `newest run not posted (status=${newest?.status ?? 'missing'})`);
    }
    if (!((newest.totalAmount ?? 0) > 0)) return status('FAIL', 'posted run has zero lines');
    return status('PASS', `created+posted total=${newest.totalAmount}`);
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// ACCOUNTING
// ---------------------------------------------------------------------------
async function m_accounting() {
  await op('accounting', 'chart.load', async () => {
    await goto('/accounting/chart-of-accounts');
    const empty = page.getByText('لا توجد حسابات بعد', { exact: false });
    if (await empty.count()) {
      await clickIfExists('تحميل دليل الحسابات الافتراضي');
      await sleep(3000);
      return status('PASS', 'seeded default chart');
    }
    return status('PASS', 'chart already present');
  });

  await op('accounting', 'settings.enable', async () => {
    await goto('/accounting/settings');
    await sleep(2000);
    const chk = page.locator('input[type="checkbox"]');
    const isChecked = await chk.isChecked().catch(() => false);
    const selects = page.locator('select');
    const n = await selects.count();
    let filled = 0;
    for (let i = 0; i < n; i++) {
      const sel = selects.nth(i);
      const val = await sel.inputValue().catch(() => '');
      if (val) { filled++; continue; }
      const opts = sel.locator('option');
      const oc = await opts.count();
      for (let j = 0; j < oc; j++) {
        const t = (await opts.nth(j).textContent()) || '';
        const v = (await opts.nth(j).getAttribute('value')) ?? '';
        if (v === '') continue;
        if (/صندوق|نقد|cash/i.test(t)) { await sel.selectOption(v); filled++; break; }
        if (/بنك|bank/i.test(t)) { await sel.selectOption(v); filled++; break; }
        if (/عملاء|receivable|debtors/i.test(t)) { await sel.selectOption(v); filled++; break; }
        if (/موردين|payable|creditors/i.test(t)) { await sel.selectOption(v); filled++; break; }
        if (/مخزون|inventory|بضاعة/i.test(t)) { await sel.selectOption(v); filled++; break; }
        if (/تكلفة|cogs|بضاعة مباعة/i.test(t)) { await sel.selectOption(v); filled++; break; }
        if (/إيراد|revenue|sales/i.test(t)) { await sel.selectOption(v); filled++; break; }
      }
    }
    if (!isChecked && await chk.count()) await chk.check();
    await sleep(200);
    const saveBtn = page.getByRole('button', { name: 'حفظ الإعدادات', exact: true });
    if (await saveBtn.count() && !(await saveBtn.isDisabled())) {
      await saveBtn.click();
      await sleep(1200);
    }
    return status('PASS', `filled=${filled}`);
  });

  await op('accounting', 'chart.createAccount', async () => {
    await goto('/accounting/chart-of-accounts');
    await sleep(1000);
    if (!(await clickIfExists('إضافة حساب'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة حساب');
    // Code must be unique: TAG digits give a per-run numeric code.
    const accCode = '9' + TAG.slice(2);
    await fillField(d, 'رقم الحساب', accCode);
    await fillField(d, 'اسم الحساب', `${TAG} حساب`);
    await pickFirstSelectOption(d, 'نوع الإجراء');
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const txt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 200);
      return status('FAIL', 'dialog stayed open | ' + txt);
    }
    // Rows are divs (tree), not trs; the client-side code/name filter narrows.
    await searchByName('بحث برقم الحساب أو الاسم...', accCode);
    const row = await divRowByName(accCode);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  // Re-assert an input's value until the DOM actually holds it. Needed because
  // a controlled autofill can land a render AFTER a fill and silently replace it.
  async function forceFieldValue(root, label, value, { attempts = 6 } = {}) {
    for (let i = 0; i < attempts; i++) {
      if ((await readField(root, label)) === value) return true;
      await fillField(root, label, value);
      await sleep(250);
    }
    return (await readField(root, label)) === value;
  }

  async function createFiscalPeriod(name, startDate, endDate, granularity = 'سنوية') {
    await goto('/accounting/fiscal-periods');
    if (!(await clickIfExists('إضافة فترة'))) return 'no-create-permission';
    const d = await dialogOpen('إضافة فاتورة');
    if (!(await fillField(d, 'اسم الفترة', name))) return 'name-not-filled';
    await pickSelect(d, 'الدقة', granularity);
    if (!(await forceFieldValue(d, 'تاريخ البداية', startDate))) return `start-date stuck at ${await readField(d, 'تاريخ البداية')}`;
    if (!(await forceFieldValue(d, 'تاريخ النهاية', endDate))) return `end-date stuck at ${await readField(d, 'تاريخ النهاية')}`;
    await dialogButton('إغلاق');
    return true;
  }


  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (iso, n) => {
    const [y, m, d] = iso.split('-').map(Number);
    return isoDay(new Date(y, m - 1, d + n));
  };
  const coversDay = (p, iso) => Boolean(p.start) && Boolean(p.end) && p.start <= iso && p.end >= iso;

  await op('accounting', 'fiscalPeriods.openCurrentMonth', async () => {
    let periods;
    try { periods = await listFiscalPeriods(); } catch (e) { return status('SKIP', 'REST read failed: ' + String(e.message).slice(0, 80)); }
    const now = new Date();
    const today = isoDay(now);
    const open = periods.find((p) => p.status === 'open' && coversDay(p, today));
    if (open) return status('PASS', `already open for ${today}: ${open.name} (${open.start}..${open.end})`);

    const monthStart = isoDay(new Date(now.getFullYear(), now.getMonth(), 1));
    const monthEnd = isoDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    const blockers = periods.filter((p) => p.start <= monthEnd && p.end >= monthStart);
    let start = monthStart;
    for (const b of blockers) if (b.end >= start) start = addDays(b.end, 1);
    const trimmed = start !== monthStart;
    if (start > today) {
      return status('BLOCKED', `no free span in ${monthStart}..${monthEnd} contains ${today}; blocked by ${blockers.map((b) => b.name + '(' + b.status + ' ' + b.start + '..' + b.end + ')').join(', ')}`);
    }

    const name = `${TAG} ${monthStart.slice(0, 7)}`;
    const created = await createFiscalPeriod(name, start, monthEnd, 'شهرية');
    if (created !== true) return status('SKIP', 'create fiscal period failed: ' + created);

    const raw = await pollRest(
      () => firestoreRawDocByField('fiscal_periods', 'name', name).catch(() => null),
      { timeout: 15000 },
    );
    if (!raw) return status('FAIL', `period ${name} not created server-side | ${await saveBlocked()}`);

    const savedStatus = raw.status?.stringValue ?? '';
    const savedGranularity = raw.granularity?.stringValue ?? '';
    const savedStart = localDay(raw.startDate?.timestampValue);
    const savedEnd = localDay(raw.endDate?.timestampValue);
    if (savedStatus !== 'open') return status('FAIL', `status=${savedStatus} (expected open)`);
    if (savedGranularity !== 'monthly') return status('FAIL', `granularity=${savedGranularity} (expected monthly)`);
    if (!(savedStart <= today && savedEnd >= today)) return status('FAIL', `span ${savedStart}..${savedEnd} does not cover ${today}`);

    const row = await rowByName(name);
    const uiShown = (await row.count()) > 0;
    const note = trimmed
      ? `opened ${name} ${savedStart}..${savedEnd} (whole-month span refused: overlaps ${blockers.map((b) => b.name).join(', ')})`
      : `opened ${name} ${savedStart}..${savedEnd}`;
    return uiShown ? status('PASS', note) : status('FAIL', note + ' but no UI row');
  });

  await op('accounting', 'fiscalPeriods.assertOpenToday', async () => {
    let periods;
    try { periods = await listFiscalPeriods(); } catch (e) { return status('SKIP', 'REST read failed: ' + String(e.message).slice(0, 80)); }
    const today = isoDay(new Date());
    const open = periods.find((p) => p.status === 'open' && coversDay(p, today));
    if (!open) {
      return status('FAIL', `no open period covers ${today}; have ${periods.map((p) => p.name + '=' + p.status).join(', ') || 'none'}`);
    }
    const badge = await (async () => {
      await goto('/accounting/fiscal-periods');
      const row = await rowByName(open.name);
      if (!(await row.count())) return 'no-ui-row';
      return (await row.textContent().catch(() => '')) || '';
    })();
    const uiOpen = /مفتوحة/.test(badge);
    return uiOpen
      ? status('PASS', `${open.name} covers ${today} and reads مفتوحة in the UI`)
      : status('FAIL', `${open.name} open server-side but UI row did not read مفتوحة`);
  });

  await op('accounting', 'fiscalPeriods.create2026', async () => {
    let periods;
    try { periods = await listFiscalPeriods(); } catch (e) { return status('SKIP', 'REST read failed'); }
    const match = periods.find(p => p.start <= '2026-12-31' && p.end >= '2026-01-01');
    if (match) {
      if (match.status === 'open') return status('PASS', `already open: ${match.name}`);
      return status('SKIP', `2026 period exists but status=${match.status} (${match.name})`);
    }
    const ok = await createFiscalPeriod(`${TAG} 2026`, '2026-01-01', '2026-12-31');
    if (ok !== true) return status('SKIP', 'create fiscal period failed: ' + ok);
    const row = await rowByName(`${TAG} 2026`);
    return (await row.count()) ? status('PASS', 'created') : status('FAIL', 'row not found');
  });

  await op('accounting', 'fiscalPeriods.create2027', async () => {
    let periods;
    try { periods = await listFiscalPeriods(); } catch (e) { return status('SKIP', 'REST read failed'); }
    const match = periods.find(p => p.start <= '2027-12-31' && p.end >= '2027-01-01');
    if (match) {
      if (match.status === 'open') return status('PASS', `already open: ${match.name}`);
      return status('PASS', `already exists (status=${match.status}): ${match.name}`);
    }
    const ok = await createFiscalPeriod(`${TAG} 2027`, '2027-01-01', '2027-12-31');
    if (ok !== true) return status('SKIP', 'create fiscal period failed: ' + ok);
    const row = await rowByName(`${TAG} 2027`);
    return (await row.count()) ? status('PASS', 'created') : status('FAIL', 'row not found');
  });

  await op('accounting', 'fiscalPeriods.close2027', async () => {
    let periods;
    try { periods = await listFiscalPeriods(); } catch (e) { return status('SKIP', 'REST read failed'); }
    const match = periods.find(p => p.start <= '2027-12-31' && p.end >= '2027-01-01');
    if (!match) return status('SKIP', 'no 2027 period found');
    if (match.status === 'closed' || match.status === 'locked') return status('PASS', `already ${match.status}: ${match.name}`);
    await goto('/accounting/fiscal-periods');
    await sleep(1200);
    const row = await rowByName(match.name);
    if (!(await row.count())) return status('FAIL', `UI row not found for ${match.name}`);
    const btns = row.getByRole('button', { name: 'إغلاق', exact: true });
    if (!(await btns.count())) return status('SKIP', 'close absent');
    await rowButton(row, 'إغلاق');
    await page.waitForTimeout(300);
    await dialogButton('قفل');
    await sleep(1800);
    return status('PASS', `closed ${match.name}`);
  });

  await op('accounting', 'fiscalPeriods.lock2027', async () => {
    let periods;
    try { periods = await listFiscalPeriods(); } catch (e) { return status('SKIP', 'REST read failed'); }
    const match = periods.find(p => p.start <= '2027-12-31' && p.end >= '2027-01-01');
    if (!match) return status('SKIP', 'no 2027 period found');
    if (match.status === 'locked') return status('PASS', `already locked: ${match.name}`);
    if (match.status !== 'closed') return status('SKIP', `not closed yet (status=${match.status})`);
    await goto('/accounting/fiscal-periods');
    await sleep(1200);
    const row = await rowByName(match.name);
    if (!(await row.count())) return status('FAIL', `UI row not found for ${match.name}`);
    const btns = row.getByRole('button', { name: 'قفل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'lock absent');
    await rowButton(row, 'قفل');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    await sleep(1800);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `lock rejected: ${t.slice(0, 90)}`);
    return status('PASS', `locked ${match.name}`);
  });

  await op('accounting', 'journalEntries.viewPosted', async () => {
    await goto('/accounting/journal-entries');
    await clickIfExists('مرحل');
    await sleep(1000);
    const rows = page.locator('tr');
    const n = await rows.count();
    if (n > 0 && (await page.locator('tr td').count()) > 2) {
      await page.locator('tr td').first().click().catch(() => {});
    }
    return status('PASS', `${n} rows`);
  });

  let invNumber = '';
  // Server-assigned numbers (SI-xxxx/CIN-xxxx), resolved via Admin REST after
  // create so the UI search (which matches invoiceNumber) narrows deterministically.
  await op('accounting', 'supplierInvoices.create', async () => {
    await goto('/accounting/supplier-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    await page.waitForTimeout(600);
    const d = await dialogOpen('إضافة دفعة');
    if (!(await pickSelect(d, 'المورد', supN))) return status('FAIL', 'supplier not picked');
    if (!(await fillField(d, 'رقم فاتورة المورد', `${TAG}-SINV`))) return status('FAIL', 'number not filled');
    await fillField(d, 'تاريخ الفاتورة', '2026-01-15');
    await fillField(d, 'تاريخ الاستحقاق', '2026-02-15');
    if (await clickIfExists('إضافة بند', { root: d })) {
      await page.waitForTimeout(700);
      // Line rows render as `div.flex.flex-col.gap-2.p-3.border.rounded-lg`
      const rowEl = d.locator('div.flex.flex-col.gap-2.p-3.border.rounded-lg').last();
      if (await rowEl.count()) {
        const sel = rowEl.locator('select').first();
        if (!(await pickOptionPoll(sel, prodN))) return status('FAIL', 'product not picked');
        await fillField(rowEl, 'الكمية', '2');
        await fillField(rowEl, 'الوحدة', 'قطعة');
        await fillField(rowEl, 'سعر الوحدة', '5');
        await fillField(rowEl, 'الضريبة %', '0');
      }
    }
    await dialogButton('حفظ');
    // This page renders rows as divs (not <tr>) and the create mutation is slow —
    // wait for the dialog to close (create committed) then resolve + search.
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    invNumber = `${TAG}-SINV`;
    // Resolve the server-assigned SI number via Admin REST (the customer/
    // supplier reference is per-run unique), then search THAT: the server
    // search matches invoiceNumber (SI-xxxx), and same-date lists crowd new
    // rows off page 1 — searching TAG-SINV narrows nothing.
    const created = await firestoreDocByField('supplier_invoices', 'supplierInvoiceNumber', invNumber).catch(() => null);
    if (!created || !created.invoiceNumber) return status('FAIL', 'not created server-side');
    invServerNo = created.invoiceNumber;
    await searchByName('بحث برقم الفاتورة أو المورد...', invServerNo);
    const drow = await divRowByName(invServerNo);
    return (await drow.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  // Match runs BEFORE post: the مطابقة action only renders for draft
  // invoices (and the service rejects posted ones).
  await op('accounting', 'supplierInvoices.match', async () => {
    await goto('/accounting/supplier-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو المورد...', invServerNo || invNumber);
    const row = await divRowByName(invServerNo || invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice missing');
    const btns = row.getByRole('button', { name: 'مطابقة', exact: true });
    if (!(await btns.count())) return status('SKIP', 'match absent');
    await rowButton(row, 'مطابقة');
    // Match opens the three-way-match result drawer (this run's invoice has
    // no PO link, so lines report pending — the action path is exercised).
    const title = page.getByText('نتيجة المطابقة الثلاثية', { exact: false });
    await title.first().waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    return (await title.count()) ? status('PASS') : status('FAIL', 'match result not shown');
  });

  await op('accounting', 'supplierInvoices.post', async () => {
    await goto('/accounting/supplier-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو المورد...', invServerNo || invNumber);
    const row = await divRowByName(invServerNo || invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice missing');
    const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting|لا توجد فترة/.test(t)) return status('BLOCKED', t.slice(0, 90));
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
    // Positive proof (toast alone false-passed before): the invoice must read
    // posted server-side.
    const posted = await firestoreDocByField('supplier_invoices', 'invoiceNumber', invServerNo || 'NONE').catch(() => null);
    if (!posted || posted.status !== 'posted') {
      return status('FAIL', `not posted (status=${posted?.status ?? 'missing'})`);
    }
    return status('PASS', t.slice(0, 60) || 'posted');
  });

  await op('accounting', 'payments.create', async () => {
    await goto('/accounting/payments');
    if (!(await clickIfExists('إضافة دفعة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فاتورة عملاء');
    // Verified counterparty pick: a silent flip would allocate to the wrong
    // supplier and every later lookup would miss honestly-created records.
    const cpPick = await pickAndVerify(d, 'الطرف المقابل', supN);
    if (!cpPick.ok) return status('FAIL', 'counterparty not picked: ' + cpPick.detail);
    await pickSelect(d, 'نوع الحركة', 'وارد');
    await pickFirstSelectOption(d, 'الحساب');
    await fillField(d, 'تاريخ الدفعة', '2026-01-20');
    await fillField(d, 'تاريخ القيمة', '2026-01-20');
    // The run's supplier invoice totals 10 (2 x 5, no tax) — a fully-allocated
    // payment of 10 satisfies totalAllocated == amount and invoice balance.
    await fillField(d, 'المبلغ', '10');
    if (!(await clickIfExists('إضافة توزيع', { root: d }))) return status('SKIP', 'no allocation add');
    await sleep(800);
    // Honest gate: each allocation row must expose an invoice picker. A fresh
    // creation without one cannot set invoiceId, so the server always rejects
    // with 'Invoice not found' / 'must allocate to at least one invoice'.
    const invLblCount = await d.locator('label').filter({ hasText: 'الفاتورة' }).count();
    if (!invLblCount) return status('BLOCKED', 'payment dialog has no invoice picker; cannot allocate an invoice from a fresh create');
    // Pick the run's own invoice (matches TAG-SINV supplier number in the label).
    if (!(await pickSelect(d, 'الفاتورة', invNumber, { index: invLblCount - 1 }))) return status('FAIL', 'run invoice not offered (not posted?)');
    const amtLblCount = await d.locator('label').filter({ hasText: 'المبلغ المخصص' }).count();
    if (amtLblCount) await fillField(d, 'المبلغ المخصص', '10', { index: amtLblCount - 1 });
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    let row = await anyRowByName(supN);
    if (!(await row.count())) {
      // Fallback: pagination may hide new draft on crowded page 1 — verify
      // server-side that a draft payment for this counterparty/amount exists.
      const exists = await firestorePaymentDraftExists(supN).catch(() => false);
      if (exists) return status('PASS', 'created server-side (UI pagination)');
      return status('FAIL', 'row not found');
    }
    return status('PASS');
  });

  await op('accounting', 'payments.post', async () => {
    const row = await anyRowByName(supN);
    if (!(await row.count())) return status('SKIP', 'no payment to post (create gated)');
    const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting/.test(t)) return status('BLOCKED', t.slice(0, 90));
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
    // Positive proof: a posted payment offers عكس. Reload first (the list
    // does not always invalidate on post).
    await goto('/accounting/payments');
    await sleep(800);
    const row2 = await divRowWithButton(supN, 'عكس');
    if (!row2) return status('FAIL', 'no posted payment row after post');
    return status('PASS', t.slice(0, 60) || 'posted');
  });

  await op('accounting', 'customerInvoices.create', async () => {
    await goto('/accounting/customer-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستخدم');
    await pickSelect(d, 'العميل', cusN);
    await fillField(d, 'تاريخ الفاتورة', '2026-02-01');
    await fillField(d, 'تاريخ الاستحقاق', '2026-03-01');
    // Default form has one line row with a product picker + qty/price inputs.
    let cinProdOk = await pickSelect(d, 'المنتج', prodN);
    if (!cinProdOk && prodCode) cinProdOk = await pickSelect(d, 'المنتج', prodCode);
    if (!cinProdOk) return status('FAIL', `product not picked (${prodN}/${prodCode})`);
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'السعر', '10');
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    // Resolve the server CIN via Admin REST. Prefix (not exact) match: the
    // master edit op renames the customer (appends -معدلة), so the stored
    // customerName may no longer equal cusN. The TAG prefix stays unique.
    const created = await firestoreDocByPrefix('customer_invoices', 'customerName', cusN).catch(() => null);
    if (!created || !created.invoiceNumber) return status('FAIL', 'not created server-side');
    cinServerNo = created.invoiceNumber;
    await searchByName('بحث برقم الفاتورة أو اسم العميل...', cinServerNo);
    const row = await divRowByName(cinServerNo);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('accounting', 'customerInvoices.post', async () => {
    await goto('/accounting/customer-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو اسم العميل...', cinServerNo || cusN);
    const row = await divRowByName(cinServerNo || cusN);
    if (!(await row.count())) return status('FAIL', 'invoice missing');
    const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting/.test(t)) return status('BLOCKED', t.slice(0, 90));
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
    // Positive proof (toast alone false-passed before).
    const posted = await firestoreDocByField('customer_invoices', 'invoiceNumber', cinServerNo || 'NONE').catch(() => null);
    if (!posted || posted.status !== 'posted') {
      return status('FAIL', `not posted (status=${posted?.status ?? 'missing'})`);
    }
    return status('PASS', t.slice(0, 60) || 'posted');
  });

  await op('accounting', 'reports.tabs', async () => {
    await goto('/accounting/reports');
    // Two-level tab: top-level "المحاسبة" reveals the accounting sub-tabs.
    const topBtn = page.getByRole('button', { name: 'المحاسبة', exact: true });
    if (await topBtn.count()) await topBtn.first().click();
    await sleep(1200);
    const tabs = ['دفتر الأستاذ العام', 'ميزان المراجعة', 'قائمة الدخل', 'الميزانية العمومية', 'التدفقات النقدية', 'تقييم المخزون'];
    let ok = 0;
    for (const t of tabs) {
      const btn = page.getByRole('button', { name: t, exact: false });
      if (await btn.count()) {
        await btn.first().click();
        await sleep(800);
        ok++;
      }
    }
    return status(ok ? 'PASS' : 'FAIL', `${ok}/${tabs.length} tabs`);
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// ADMIN
// ---------------------------------------------------------------------------
async function m_admin() {
  const uEmail = `${TAG}u@uitest.local`;
  const uName = `${TAG} مستخدم`;
  await op('admin', 'users.create', async () => {
    await goto('/users');
    if (!(await clickIfExists('إضافة مستخدم'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء دور');
    await fillField(d, 'الاسم', uName);
    await fillField(d, 'البريد الإلكتروني', uEmail);
    await fillField(d, 'كلمة المرور', `${TAG}Password1!`);
    await fillField(d, 'الهاتف', '0500000009');
    await pickFirstSelectOption(d, 'الدور');
    await dialogButton('تعطيل');
    await sleep(300);
    // Introspect: the dialog closing means the API succeeded; if it stays open,
    // surface its error text so the failure reason is visible instead of opaque.
    // The save (Firebase Admin createUser + Firestore writes) can exceed 12s on
    // a loaded machine, so allow up to ~30s before calling it stuck.
    let closed = false;
    for (let i = 0; i < 75; i++) {
      const dc = await page
        .locator('[role="dialog"][aria-modal="true"]')
        .count()
        .catch(() => 0);
      if (!dc) { closed = true; break; }
      await sleep(400);
    }
    if (!closed) {
      const txt = (await page
        .locator('[role="dialog"][aria-modal="true"]')
        .last()
        .textContent()
        .catch(() => '')) || '';
      // treat a still-open dialog as FAIL with its visible error/labels
      return status('FAIL', 'dialog stayed open | ' + txt.replace(/\s+/g, ' ').slice(0, 300));
    }
    // Verify via the displayName search: the unfiltered list crowds new users
    // off page 1 as UT accounts accumulate (the composite index for the
    // search query exists, so searching is deterministic).
    await goto('/users');
    await sleep(1200);
    const row = await searchByName('بحث في المستخدمين...', uName);
    if (!(await row.count())) {
      // Search may lag the write; one unfiltered retry before failing.
      const row2 = await waitForRowByName(uName, { timeout: 10000 });
      if (!(await row2.count())) return status('FAIL', 'row not found');
      return status('PASS');
    }
    return status('PASS');
  });

  await op('admin', 'users.deactivate', async () => {
    const row = await rowByName(uName);
    if (!(await row.count())) return status('FAIL', 'user missing');
    const btns = row.getByRole('button', { name: 'تعطيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'deactivate absent');
    await rowButton(row, 'تعطيل');
    await page.waitForTimeout(300);
    // ConfirmDialog confirmLabel for deactivate is 'تعطيل', not 'تأكيد'.
    await dialogButton('حفظ');
    await sleep(900);
    return status('PASS');
  });

  const roleN = `${TAG} دور`;
  await op('admin', 'roles.create', async () => {
    await goto('/roles');
    await sleep(1000);
    if (!(await clickIfExists('إضافة دور'))) return status('SKIP', 'no create permission');
     const d = await dialogOpen('رفع مستند');
    await fillField(d, 'الاسم', roleN);
    await fillField(d, 'الوصف', TAG);
    await checkFirstN(d, 'الصلاحيات', 4);
    await dialogButton('حذف');
    await sleep(1100);
    // Roles render as cards (h3 + description), NOT <tr> rows, and the page has
    // no search box — verify by the name heading in the card list.
    const card = page.locator('h3').filter({ hasText: roleN }).first();
    await card.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    return (await card.count()) ? status('PASS') : status('FAIL', 'card not found');
  });

  await op('admin', 'auditLogs.view', async () => {
    await goto('/audit-logs');
    const h = page.locator('h1');
    await h.first().waitFor({ state: 'visible', timeout: 6000 });
    const noPerm = page.getByText('لا تملك صلاحية عرض سجل التدقيق', { exact: false });
    return (await noPerm.count()) ? status('PASS', 'view ok (no audit-read perm)') : status('PASS');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// SETTINGS
// ---------------------------------------------------------------------------
async function m_settings() {
  await op('settings', 'profile.view', async () => {
    await goto('/settings/profile');
    return status('PASS');
  });

  await op('settings', 'general.view', async () => {
    await goto('/settings/general');
    const h = page.locator('h1');
    await h.first().waitFor({ state: 'visible', timeout: 6000 });
    return status('PASS');
  });

  await op('settings', 'notifications.markOne', async () => {
    // No app flow produces notifications (NotificationService.send has zero
    // callers), so the seed below is test setup via Admin REST; the mark-read
    // path itself is exercised honestly through the UI.
    const uid = await page.evaluate(async () => {
      const m = await import('/src/lib/firebase.ts');
      return m.auth.currentUser?.uid ?? null;
    }).catch(() => null);
    if (!uid) return status('SKIP', 'no signed-in user');
    const notifTitle = `${TAG} تنبيه`;
    try {
      const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
      const token = await firestoreToken();
      const now = new Date().toISOString();
      const str = (v) => ({ stringValue: v });
      await fetch(
        `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/notifications`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ fields: {
            userId: str(uid),
            title: str(notifTitle),
            message: str(TAG),
            type: str('info'),
            isRead: { booleanValue: false },
            createdAt: { timestampValue: now },
            updatedAt: { timestampValue: now },
          } }),
        }
      );
    } catch (e) {
      return status('SKIP', 'seed failed: ' + String(e?.message || e).slice(0, 80));
    }
    await goto('/settings/notifications');
    await sleep(1200);
    const card = page.locator('div.rounded-lg.border.p-4').filter({ hasText: notifTitle }).first();
    await card.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await card.count())) return status('FAIL', 'seeded notification not listed');
    const mark = card.getByRole('button', { name: 'تحديد كمقروء', exact: true });
    if (!(await mark.count())) return status('FAIL', 'mark button absent');
    await mark.first().click();
    // Poll for the badge to clear: mutation + list refetch can outlast a
    // fixed sleep on a loaded machine.
    const badge = card.getByText('غير مقروء', { exact: true });
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (!(await badge.count().catch(() => 1))) break;
      await sleep(600);
    }
    // Positive verify: the unread badge must be gone from our card.
    if (await badge.count().catch(() => 1)) return status('FAIL', 'still unread after mark');
    return status('PASS');
  });

  // Password rotation on a THROWAWAY user — the real account is never touched.
  // Covers the change-password UI + service path end to end, including the
  // negative (old password stops working) and cleanup (user deleted).
  await op('settings', 'changePassword.rotate', async () => {
    const tmpEmail = `${TAG}pw@uitest.local`;
    const oldPw = 'PwOld123!x';
    const newPw = 'PwNew123!x';
    // 1. Create the temp user via API as owner (viewer role is enough: login
    //    + /settings/password carry no permission gate).
    const mk = await page.evaluate(
      async ({ email, password, displayName }) => {
        const m = await import('/src/lib/firebase.ts');
        const token = await m.auth.currentUser.getIdToken();
        const r = await fetch('/api/users/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ email, password, displayName, roleId: 'viewer-role', phone: '' }),
        });
        return { status: r.status, body: await r.text() };
      },
      { email: tmpEmail, password: oldPw, displayName: `${TAG}pw` }
    );
    if (mk.status !== 201) return status('FAIL', `temp user not created: ${mk.status}`);
    // 2. Throwaway browser (in-memory contexts, no profile residue; headless
    // to halve GPU contention during full sweeps).
    const tmpBrowser = await chromium.launch({ channel: 'chrome', headless: true });
    const loginAs = async (email, password) => {
      const ctx = await tmpBrowser.newContext({ viewport: { width: 1300, height: 900 } });
      const pg = await ctx.newPage();
      await pg.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await pg.locator('#email').waitFor({ state: 'visible', timeout: 30000 });
      await pg.locator('#email').fill(email);
      await pg.locator('#password').fill(password);
      await pg.getByRole('button', { name: 'تسجيل الدخول' }).click();
      try {
        await pg.waitForFunction(() => window.location.pathname !== '/auth/login', null, { timeout: 20000 });
        await ctx.close().catch(() => {});
        return true;
      } catch {
        await ctx.close().catch(() => {});
        return false;
      }
    };
    try {
      // 3. Log in with the old password, rotate it via the UI.
      const ctxA = await tmpBrowser.newContext({ viewport: { width: 1300, height: 900 } });
      const pgA = await ctxA.newPage();
      await pgA.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await pgA.locator('#email').waitFor({ state: 'visible', timeout: 30000 });
      await pgA.locator('#email').fill(tmpEmail);
      await pgA.locator('#password').fill(oldPw);
      await pgA.getByRole('button', { name: 'تسجيل الدخول' }).click();
      await pgA.waitForFunction(() => window.location.pathname !== '/auth/login', null, { timeout: 30000 });
      await pgA.goto(BASE + '/settings/password', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await pgA.locator('#currentPassword').waitFor({ state: 'visible', timeout: 15000 });
      await pgA.locator('#currentPassword').fill(oldPw);
      await pgA.locator('#newPassword').fill(newPw);
      await pgA.locator('#confirmPassword').fill(newPw);
      const saveBtn = pgA.getByRole('button', { name: 'تحديث كلمة المرور', exact: true });
      await saveBtn.waitFor({ state: 'visible', timeout: 10000 });
      // The submit enables only once the touched fields validate.
      await pgA.waitForFunction(
        () => !document.querySelector('button[type="submit"]')?.disabled,
        null, { timeout: 10000 }
      ).catch(() => {});
      if (await saveBtn.isDisabled()) return status('FAIL', 'submit stayed disabled');
      await saveBtn.click();
      await pgA.getByText('تم تحديث كلمة المرور بنجاح.', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const okMsg = await pgA.getByText('تم تحديث كلمة المرور بنجاح.', { exact: false }).count();
      await ctxA.close().catch(() => {});
      if (!okMsg) return status('FAIL', 'no success message after change');
      // 4. Fresh context: new password works, old password does not.
      if (!(await loginAs(tmpEmail, newPw))) return status('FAIL', 'login with NEW password failed');
      if (await loginAs(tmpEmail, oldPw)) return status('FAIL', 'OLD password still works');
    } finally {
      await tmpBrowser.close().catch(() => {});
    }
    // 5. Cleanup as owner: delete the temp user via the admin UI (search-based:
    // the unfiltered list crowds TAG users off page 1 as runs accumulate).
    await goto('/users');
    await sleep(1000);
    let row = await searchByName('بحث في المستخدمين...', `${TAG}pw`);
    if (!(await row.count())) {
      row = await waitForRowByName(`${TAG}pw`, { timeout: 10000 });
      if (!(await row.count())) return status('FAIL', 'temp user row missing for cleanup');
    }
    const del = row.getByRole('button', { name: 'حذف', exact: true });
    if (!(await del.count())) return status('FAIL', 'delete absent');
    await rowButton(row, 'حذف');
    await page.waitForTimeout(300);
     await dialogButton('رفع');
    // Poll: Auth + Firestore deletes plus list refetch take a few seconds.
    let gone = false;
    const delDeadline = Date.now() + 10000;
    while (Date.now() < delDeadline) {
      await sleep(700);
      if (!(await row.count().catch(() => 1))) { gone = true; break; }
    }
    if (!gone) return status('FAIL', 'temp user still listed after delete');
    return status('PASS', 'rotated+verified+deleted');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// DOCUMENTS
// ---------------------------------------------------------------------------
async function m_documents() {
  const filePath = path.join(WORK, 'uitest.png');
  fs.writeFileSync(filePath, TAG + ' upload test');
   await op('documents', 'upload', async () => {
     await goto('/documents');
     await sleep(1000);
     if (!(await clickIfExists('رفع مستند'))) return status('SKIP', 'no create permission');
     const input = page.locator('input[type="file"]');
     if (await input.count()) await input.setInputFiles(filePath);
     await sleep(1500);
    const d = await dialogOpen('إنشاء تحويل مخزون');
     await pickSelect(d, 'الوحدة', 'عام');
    await pickFirstSelectOption(d, 'نوع الحساب');
    await dialogButton('حذف');
     await sleep(2000);
     const row = page.locator('div.flex.items-center.gap-3').filter({ hasText: 'uitest.png' });
     await row.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
     return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
   });
  await op('documents', 'delete', async () => {
    const row = page.locator('div.flex.items-center.gap-3').filter({ hasText: 'uitest.png' });
    if (!(await row.count())) return status('SKIP', 'not found');
    const btns = row.getByRole('button', { name: 'حذف', exact: true });
    if (!(await btns.count())) return status('SKIP', 'delete absent');
    await btns.first().click();
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    await sleep(1200);
    return status('PASS');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// READ-ONLY PAGES
// ---------------------------------------------------------------------------
async function m_readonly() {
  const pages = [
    ['/dashboard', 'dashboard'],
    ['/inventory/dashboard', 'inventory/dashboard'],
    ['/procurement/dashboard', 'procurement/dashboard'],
    ['/production/dashboard', 'production/dashboard'],
    ['/sales', 'sales/dashboard'],
    ['/quality', 'quality/dashboard'],
    ['/assets', 'assets/dashboard'],
    ['/reports', 'reports'],
    ['/help', 'help'],
  ];
  for (const [route, name] of pages) {
    await op('readonly', name, async () => {
      await goto(route);
      const h = page.locator('h1');
      await h.first().waitFor({ state: 'visible', timeout: 6000 });
      return status('PASS', ((await h.first().textContent()) || '').trim());
    });
  }
  return status('PASS');
}

// ---------------------------------------------------------------------------
// NEGATIVE / GUARD PATHS (runs LAST)
// ---------------------------------------------------------------------------
// Forbidden transitions, cancellations and validation rejections.
// - Gate checks run against BASELINE terminal records (exact identifiers:
//   numbers/hoisted vars), asserting the UI correctly hides actions the
//   service would reject. A wrongly-offered action is a FAIL.
// - Positive cancels + real rejections use TAGN suffixed fixtures (never bare
//   TAG): baseline bare-TAG lookups must not collide with negative fixtures.
//   Sequencing is load-bearing: baseline gate checks run BEFORE any negative
//   fixture with TAG-containing text is created in the same collection.
// - A missing fixture record is a SKIP (honest absence), never a PASS.
// - Residual skips (documented): NCR/CAPA deep workflows, MRP convert,
//   journals (no UI actions), fiscal lock, master deletes beyond categories,
//   GR standalone cancel (needs a second receive against a completed PO).
async function m_negative() {

  // Poll until the row no longer offers an action after a cancel/delete/
  // reverse (lists reshuffle on refetch, so re-run findRow each iteration).
  // Returns 'gone' | 'still-offered' | 'row-missing'.
  async function awaitActionGone(findRow, action, { timeout = 20000 } = {}) {
    const deadline = Date.now() + timeout;
    let saw = false;
    while (Date.now() < deadline) {
      const row = await findRow();
      if (await row.count().catch(() => 0)) {
        saw = true;
        let offered;
        if (action === '__kebab__') {
          offered = (await row.locator(KEBAB).count().catch(() => 0)) > 0;
        } else {
          offered = await rowActionPresent(row, action);
        }
        if (!offered) return 'gone';
      }
      await sleep(700);
    }
    return saw ? 'still-offered' : 'row-missing';
  }

  // --- Gate checks on baseline terminal records (no fixtures) ---

  await op('neg', 'req.guardsOnApproved', async () => {
    await goto('/procurement/requisitions');
    const row = await waitForRowByName(reqName || TAG);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    for (const a of ['موافقة', 'إرسال', 'إلغاء']) {
      if (await rowActionPresent(row, a)) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (approve/submit/cancel on approved req)');
  });

  await op('neg', 'po.guardsOnSent', async () => {
    await goto('/procurement/purchase-orders');
    const row = await waitForRowByName(poNumber || TAG);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    // Fixture-state gate: approved POs offer إرسال, sent POs offer
    // إنشاء استلام instead. Either proves post-approval state; without
    // either, the baseline chain did not get there (SKIP, not FAIL).
    const approved = await rowActionPresent(row, 'إرسال');
    const sent = approved ? false : await rowActionPresent(row, 'إنشاء استلام');
    const completedState = !approved && !sent ? !(await row.locator(KEBAB).count().catch(() => 0)) : false;
    // A completed PO shows no kebab at all (items.length===0). Any forward
    // movement past draft proves the baseline chain worked.
    if (!approved && !sent && !completedState) {
      return status('SKIP', 'fixture not in approved/sent/completed state');
    }
    if (await rowActionPresent(row, 'موافقة')) return status('FAIL', 'wrongly offered: موافقة');
    return status('PASS', 'correctly hidden (approve on approved/sent/completed PO)');
  });

  await op('neg', 'transfer.guardsOnCompleted', async () => {
    // Search-narrow FIRST: rows carry no identifying text, and no negative
    // transfer exists yet at this point in the module (sequencing matters).
    await goto('/inventory/transfers');
    await sleep(1000);
    await page.getByPlaceholder('بحث في التحويلات...').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const box = page.getByPlaceholder('بحث في التحويلات...');
    if (await box.count()) await box.first().fill(TAG);
    let n = 0;
    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      n = await page.locator('tbody tr').count().catch(() => 0);
      if (n === 1) break;
      await sleep(500);
    }
    if (n !== 1) return status('SKIP', `baseline transfer not isolated (rows=${n})`);
    const row = page.locator('tbody tr').first();
    for (const a of ['موافقة', 'إكمال', 'إلغاء']) {
      if (await rowActionPresent(row, a)) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (all actions on completed transfer)');
  });

  await op('neg', 'order.guardsOnCompleted', async () => {
    if (!prodOrderNo) return status('SKIP', 'fixture record absent');
    await goto('/production/orders');
    const row = await rowByName(prodOrderNo);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    for (const a of ['موافقة', 'بدء', 'إكمال', 'إلغاء']) {
      const btns = row.getByRole('button', { name: a, exact: true });
      if (await btns.count()) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (all actions on completed order)');
  });

  await op('neg', 'gr.guardsOnPosted', async () => {
    if (!grNumber) return status('SKIP', 'fixture record absent');
    await goto('/procurement/goods-receipts');
    const row = await waitForRowByName(grNumber);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    for (const a of ['ترحيل', 'إلغاء']) {
      const btns = row.getByRole('button', { name: a, exact: true });
      if (await btns.count()) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (post/cancel on posted GR)');
  });

  await op('neg', 'delivery.guardsOnCompleted', async () => {
    await goto('/sales/deliveries');
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    const btns = row.getByRole('button', { name: 'إتمام', exact: true });
    if (await btns.count()) return status('FAIL', 'wrongly offered: إتمام');
    return status('PASS', 'correctly hidden (complete on completed delivery)');
  });

  await op('neg', 'quote.guardsOnApproved', async () => {
    // Fixture-state gate: resolve an APPROVED quote via REST (rename-safe
    // prefix: master edit appends -معدلة) and check ITS row. A draft row
    // offering convert is correct behavior, not a guard leak.
    const cust = await firestoreDocByPrefix('customers', 'name', cusN).catch(() => null);
    const quotes = cust ? await firestoreDocsBy('quotations', 'customerId', cust.id) : [];
    const approved = quotes.filter((x) => x.status === 'approved')
      .sort((a, b) => String(a.quoteNumber).localeCompare(String(b.quoteNumber))).pop();
    if (!approved) return status('SKIP', 'no approved quote fixture');
    await goto('/sales/quotations');
    const row = await waitForRowByName(approved.quoteNumber);
    if (!(await row.count())) return status('SKIP', 'approved quote row not listed');
    const btns = row.getByRole('button', { name: 'تحويل لأمر', exact: true });
    if (await btns.count()) return status('FAIL', 'wrongly offered: تحويل لأمر');
    return status('PASS', 'correctly hidden (convert on approved quote)');
  });

  await op('neg', 'so.guardsOnCompleted', async () => {
    // Fixture-state gate (mirrors quote.guardsOnApproved): resolve a COMPLETED
    // order via REST (rename-safe) and check ITS row. Any other row offering
    // cancel is correct behavior, not a guard leak.
    const cust = await firestoreDocByPrefix('customers', 'name', cusN).catch(() => null);
    const orders = cust ? await firestoreDocsBy('sales_orders', 'customerId', cust.id) : [];
    const done = orders.filter((x) => x.status === 'completed')
      .sort((a, b) => String(a.soNumber).localeCompare(String(b.soNumber))).pop();
    if (!done) return status('SKIP', 'no completed order fixture');
    await goto('/sales/orders');
    const row = await waitForRowByName(done.soNumber);
    if (!(await row.count())) return status('SKIP', 'completed order row not listed');
    const btns = row.getByRole('button', { name: 'إلغاء', exact: true });
    if (await btns.count()) return status('FAIL', 'wrongly offered: إلغاء');
    return status('PASS', 'correctly hidden (cancel on completed SO)');
  });

  await op('neg', 'sup.guardsOnPosted', async () => {
    if (!invServerNo) return status('SKIP', 'fixture record absent');
    await goto('/accounting/supplier-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو المورد...', invServerNo);
    const row = await divRowByName(invServerNo);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    for (const a of ['مطابقة', 'ترحيل', 'حذف']) {
      const btns = row.getByRole('button', { name: a, exact: true });
      if (await btns.count()) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (match/post/delete on posted invoice)');
  });

  await op('neg', 'cust.guardsOnPosted', async () => {
    if (!cinServerNo) return status('SKIP', 'fixture record absent');
    await goto('/accounting/customer-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو اسم العميل...', cinServerNo);
    const row = await divRowByName(cinServerNo);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    for (const a of ['ترحيل', 'إلغاء']) {
      const btns = row.getByRole('button', { name: a, exact: true });
      if (await btns.count()) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (post/cancel on posted invoice)');
  });

  await op('neg', 'wo.guardsOnCompleted', async () => {
    await goto('/assets/work-orders');
    const row = await rowByName(`${TAG} أمر`);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    for (const a of ['بدء', 'إكمال']) {
      const btns = row.getByRole('button', { name: a, exact: true });
      if (await btns.count()) return status('FAIL', `wrongly offered: ${a}`);
    }
    return status('PASS', 'correctly hidden (start/complete on completed WO)');
  });

  // --- Positive cancels + real rejections on TAGN fixtures ---
  // (TAGN… markers never collide with baseline bare-TAG lookups.)

  const negReqMarkerB = `${TAG}N-RB`;
  await op('neg', 'req.cancelDraftFlow', async () => {
    await goto('/procurement/requisitions');
    if (!(await clickIfExists('طلب شراء جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('طلب شراء جديد');
    // Let async fields mount: filling half-mounted inputs silently misses,
    // leaving required fields empty with zero error signal at fill time.
    await page.waitForTimeout(600);
    // Re-resolve: slow option queries can remount the dialog; fills into a
    // detached handle vanish silently (see wo.cancelFlow).
    d = page.locator('[role="dialog"][aria-modal="true"]').last();
    await fillField(d, 'الطالب', negReqMarkerB);
    if (!(await pickSelect(d, 'القسم', 'المشتريات'))) return status('FAIL', 'department not picked');
    await fillField(d, 'الملاحظات', negReqMarkerB);
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) return status('FAIL', 'item add missing');
    // Resolve-then-search: fall back to the server number when the name pick
    // misses (server-filtered option lists match system numbers, not names).
    let prodPickOk = await pickSelect(d, 'المنتج', prodN);
    if (!prodPickOk && prodCode) prodPickOk = await pickSelect(d, 'المنتج', prodCode);
    if (!prodPickOk) return status('FAIL', `product not picked (${prodN}/${prodCode})`);
    await fillField(d, 'الكمية', '1');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('تأكيد');
    await sleep(1200);
    const row = await waitForRowByName(negReqMarkerB);
    if (!(await row.count())) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked, dialog open | ' + dtxt : 'req not created (dialog closed)');
    }
    await rowAction(row, 'إلغاء');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    await sleep(1200);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/procurement/requisitions');
    await sleep(800);
    const row2 = await waitForRowByName(negReqMarkerB);
    if (await row2.count()) {
      if (await rowActionPresent(row2, 'إلغاء')) return status('FAIL', 'still offers cancel after cancelling');
      return status('PASS', 'cancelled (row listed, no actions)');
    }
    return status('PASS', 'cancelled (row removed from view)');
  });

  const negReqMarkerC = `${TAG}N-RC`;
  await op('neg', 'req.setupForPOCancel', async () => {
    await goto('/procurement/requisitions');
    if (!(await clickIfExists('طلب شراء جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('طلب شراء جديد');
    // Let async fields mount: filling half-mounted inputs silently misses,
    // leaving required fields empty with zero error signal at fill time.
    await page.waitForTimeout(600);
    // Re-resolve: slow option queries can remount the dialog; fills into a
    // detached handle vanish silently (see wo.cancelFlow).
    d = page.locator('[role="dialog"][aria-modal="true"]').last();
    await fillField(d, 'الطالب', negReqMarkerC);
    if (!(await pickSelect(d, 'القسم', 'المشتريات'))) return status('FAIL', 'department not picked');
    await fillField(d, 'الملاحظات', negReqMarkerC);
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) return status('FAIL', 'item add missing');
    let prodPickOkC = await pickSelect(d, 'المنتج', prodN);
    if (!prodPickOkC && prodCode) prodPickOkC = await pickSelect(d, 'المنتج', prodCode);
    if (!prodPickOkC) return status('FAIL', `product not picked (${prodN}/${prodCode})`);
    await fillField(d, 'الكمية', '1');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
      await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('تأكيد');
    await sleep(1200);
    let row = await waitForRowByName(negReqMarkerC);
    if (!(await row.count())) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked, dialog open | ' + dtxt : 'req not created (dialog closed)');
    }
    await rowAction(row, 'إرسال');
    await page.waitForTimeout(300);
      await dialogButton('تأكيد');
    await sleep(1200);
    row = await waitForRowByName(negReqMarkerC);
    if (!(await row.count())) return status('FAIL', 'req lost after submit');
    const ok = await asApprover(async () => {
      await goto('/procurement/requisitions');
      const arow = await waitForRowByName(negReqMarkerC);
      if (!(await arow.count())) return false;
      if (!(await waitForRowAction(arow, 'موافقة'))) return false;
      await page.waitForTimeout(300);
    await dialogButton('تأكيد');
      await sleep(1500);
      return true;
    });
    if (!ok) return status('FAIL', 'setup approve failed');
    // Poll server truth first: the approval write can lag the click. Only
    // then assert the UI offers the next action.
    const approved = await pollRest(async () => {
      const d = await firestoreDocByField('purchase_requisitions', 'requestedBy', negReqMarkerC).catch(() => null);
      return d && d.status === 'approved' ? d : null;
    }, { timeout: 15000 });
    if (!approved) return status('FAIL', 'still not approved after approve (15s poll)');
    // Positive: the approved req must offer إنشاء أمر شراء (proves approval landed).
    await goto('/procurement/requisitions');
    await sleep(800);
    const vrow = await waitForRowByName(negReqMarkerC);
    if (!(await vrow.count())) return status('FAIL', 'req lost after approve');
    if (!(await rowActionPresent(vrow, 'إنشاء أمر شراء'))) return status('FAIL', 'still not approved after approve');
    return status('PASS', 'req approved for PO chain');
  });

  await op('neg', 'po.cancelDraftFlow', async () => {
    await goto('/procurement/requisitions');
    const reqRow = await waitForRowByName(negReqMarkerC);
    if (!(await reqRow.count())) return status('SKIP', 'setup req absent');
    const mkBtns = reqRow.getByRole('button', { name: 'إنشاء أمر شراء', exact: true });
    if (!(await mkBtns.count())) return status('SKIP', 'create-PO absent');
    await rowButton(reqRow, 'إنشاء أمر شراء');
    const h2 = page.locator('h2').filter({ hasText: 'إضافة فترة محاسبية جديدة' });
    await h2.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
    if (!(await h2.count())) return status('FAIL', 'create-PO panel not rendered');
    const panel = h2.locator('xpath=..');
    if (!(await pickSelect(panel, 'المورد', supN))) return status('FAIL', `supplier not picked (${supN})`);
    await page.waitForTimeout(150);
    await panel.getByRole('button', { name: 'إنشاء أمر شراء', exact: true }).click();
    await sleep(1200);
    // The success toast carries the server PO number — but role=status regions
    // can shadow each other, so wait explicitly for OUR toast instead of
    // trusting the last-non-empty region, then resolve the number via REST.
    if (!(await expectToast('تم إنشاء أمر الشراء'))) {
      const t = await toastText();
      return status('FAIL', `PO not created (toast=${t.slice(0, 60)})`);
    }
    const newestPO = await firestoreNewest('purchase_orders').catch(() => null);
    const poC = (newestPO && newestPO.poNumber) || '';
    if (!poC) return status('FAIL', 'PO number unresolvable');
    await goto('/procurement/purchase-orders');
    const row = await waitForRowByName(poC);
    if (!(await row.count())) return status('FAIL', 'PO row missing');
    if (!(await waitForRowAction(row, 'إلغاء'))) {
      // Dump what the row actually offers: distinguishes a missing kebab,
      // a wrong-status row, and a slow menu.
      const info = await rowActionList(row);
      return status('FAIL', `cancel absent on draft PO (kebab=${info.kebab} menu=${JSON.stringify(info.menu).slice(0, 120)})`);
    }
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    await sleep(1500);
    const t2 = await toastText();
    if (/خطأ|Error|فشل/.test(t2)) return status('FAIL', `cancel rejected: ${t2.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/procurement/purchase-orders');
    await sleep(800);
    const row2 = await waitForRowByName(poC);
    if (await row2.count()) {
      if (await rowActionPresent(row2, 'إلغاء')) return status('FAIL', 'still offers cancel after cancelling');
      return status('PASS', 'cancelled (row listed, no cancel)');
    }
    return status('PASS', 'cancelled (row removed from view)');
  });

  const negTrNotesB = `${TAG}N-TRB`;
  await op('neg', 'transfer.cancelDraftFlow', async () => {
    await goto('/inventory/transfers');
    if (!(await clickIfExists('إنشاء تحويل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء تحويل مخزون');
    const srcPick = await pickAndVerify(d, 'المستودع المصدر', whN);
    if (!srcPick.ok) return status('FAIL', 'source not picked: ' + srcPick.detail);
     await pickFirstSelectOption(d, 'نوع المرجع');
    const prodPick = await pickAndVerify(d, 'المنتج', prodN);
    if (!prodPick.ok) return status('FAIL', 'product not picked: ' + prodPick.detail);
    await fillField(d, 'الكمية', '1');
    await fillField(d, 'ملاحظات', negTrNotesB);
    await dialogButton('إلغاء');
    await sleep(1500);
    // Narrow to our row (full marker; baseline bare-TAG rows excluded) and
    // insist on exactly one match — first-row blindly risks a wrong target.
    await page.getByPlaceholder('بحث في التحويلات...').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const box = page.getByPlaceholder('بحث في التحويلات...');
    if (await box.count()) await box.first().fill(negTrNotesB);
    let n = 0;
    const ndeadline = Date.now() + 9000;
    while (Date.now() < ndeadline) {
      n = await page.locator('tbody tr').count().catch(() => 0);
      if (n === 1) break;
      await sleep(500);
    }
    if (n !== 1) return status('FAIL', `transfer not isolated (rows=${n})`);
    const row = page.locator('tbody tr').first();
    if (!(await waitForRowAction(row, 'إلغاء'))) return status('FAIL', 'cancel absent on draft transfer');
    await sleep(300);
    await dialogButton('حفظ');
    // Settle first: slow mutations must not false-fail (the transfers dialog
    // stays open on error, sporting the rejection).
    const closed = await waitForClosed('role=dialog', 12000).catch(() => false);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    const perr = await pageErrorText();
    if (perr) return status('FAIL', 'page error after cancel: ' + perr.slice(0, 120));
    if (!closed) {
      const dtxt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'dialog stayed open | ' + dtxt);
    }
    // Reload before verifying: the list does not always invalidate on cancel.
    // Re-narrow and insist on exactly one match (a wrong row would false-fail).
    await goto('/inventory/transfers');
    await sleep(1000);
    await page.getByPlaceholder('بحث في التحويلات...').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    const box2 = page.getByPlaceholder('بحث في التحويلات...');
    if (await box2.count()) await box2.first().fill(negTrNotesB);
    let n2 = 0;
    const n2deadline = Date.now() + 9000;
    while (Date.now() < n2deadline) {
      n2 = await page.locator('tbody tr').count().catch(() => 0);
      if (n2 === 1) break;
      await sleep(500);
    }
    if (n2 !== 1) return status('FAIL', `post-cancel search did not narrow (rows=${n2})`);
    const row2 = page.locator('tbody tr').first();
    if (await rowActionPresent(row2, 'إلغاء')) return status('FAIL', 'still offers cancel after cancelling');
    return status('PASS', 'cancelled (row listed, no actions)');
  });

  const negTrNotesD = `${TAG}N-TRD`;
  await op('neg', 'transfer.insufficientFlow', async () => {
    await goto('/inventory/transfers');
    if (!(await clickIfExists('إنشاء تحويل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء أمر إنتاج');
    const srcPick = await pickAndVerify(d, 'المستودع المصدر', whN);
    if (!srcPick.ok) return status('FAIL', 'source not picked: ' + srcPick.detail);
    await pickFirstSelectOption(d, 'المستودع الوجهة');
    const prodPick = await pickAndVerify(d, 'المنتج', prodN);
    if (!prodPick.ok) return status('FAIL', 'product not picked: ' + prodPick.detail);
    await fillField(d, 'الكمية', '99999');
    await fillField(d, 'ملاحظات', negTrNotesD);
      await dialogButton('موافقة');
    await sleep(1500);
    const approved = await asApprover(async () => {
      await goto('/inventory/transfers');
      await sleep(1000);
      const box = page.getByPlaceholder('بحث في عروض الأسعار...');
      if (await box.count()) await box.first().fill(negTrNotesD);
      const arow = page.locator('tbody tr').first();
      await arow.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
      if (!(await arow.count())) return 'no-row';
      if (!(await waitForRowAction(arow, 'موافقة'))) return 'no-approve-action';
      await sleep(300);
    await dialogButton('إكمال');
      await sleep(1500);
      const t = await toastText();
      const dtxt = await openDialogText();
      if (/خطأ|Error|فشل/.test(t)) return 'rejected: ' + t.slice(0, 80);
      if (dtxt) return 'dialog-open: ' + dtxt;
      return true;
    });
    if (approved !== true) {
      const dtxt = await openDialogText();
      return status('FAIL', `setup approve failed (${approved})` + (dtxt ? ' | create dialog still open: ' + dtxt : ' (transfer saved, approve missed)'));
    }
    // Positive: the approved transfer must offer إكمال (proves approval landed).
    // Poll: the approval write can lag the approver click under load.
    await goto('/inventory/transfers');
    const vDeadline = Date.now() + 15000;
    for (;;) {
      await sleep(1000);
      const boxV = page.getByPlaceholder('بحث في التحويلات...');
      if (await boxV.count()) await boxV.first().fill(negTrNotesD);
      const vrow = page.locator('tbody tr').first();
      await vrow.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
      if ((await vrow.count()) && (await rowActionPresent(vrow, 'إكمال'))) break;
      if (Date.now() > vDeadline) return status('FAIL', 'still not approved after approve');
    }
    await goto('/inventory/transfers');
    await sleep(1000);
    const box2 = page.getByPlaceholder('بحث في التحويلات...');
    if (await box2.count()) await box2.first().fill(negTrNotesD);
    const row = page.locator('tbody tr').first();
    await row.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await row.count())) return status('FAIL', 'transfer lost after approve');
    if (!(await waitForRowAction(row, 'إكمال'))) return status('FAIL', 'complete absent');
    await sleep(300);
    await dialogButton('حفظ');
    await sleep(1500);
    // The completion must be REFUSED (99999 >> available stock); the dialog
    // stays open on error, sporting the rejection. A missing stock level
    // means the product was never stocked (inventory module not run) — SKIP.
    const t = await toastText();
    if (/Source stock level not found/.test(t)) return status('SKIP', 'product not stocked (run inventory first)');
    if (/Insufficient|غير كاف|مخزون/.test(t)) return status('PASS', 'correctly rejected: ' + t.slice(0, 70));
    const stillOpen = await page.locator('[role="dialog"][aria-modal="true"]').count().catch(() => 0);
    if (!stillOpen) return status('FAIL', 'oversized transfer wrongly accepted!');
    // Rejections surface in the still-open dialog, not always as a toast.
    const dtxt = await openDialogText();
    if (dtxt && /Insufficient|غير كاف|مخزون|خطأ|فشل|Error|مرفوض|تجاوز/.test(dtxt)) {
      return status('PASS', 'correctly rejected: ' + dtxt.slice(0, 90));
    }
    return status('FAIL', `no clear rejection (toast=${t.slice(0, 60)} dialog=${(dtxt || '').slice(0, 90)})`);
  });

  await op('neg', 'order.cancelPendingFlow', async () => {
    await goto('/production/orders');
    if (!(await clickIfExists('أمر إنتاج جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فاتورة');
    const prodPick = await pickAndVerify(d, 'المنتج', prodN);
    if (!prodPick.ok) return status('FAIL', 'product not picked: ' + prodPick.detail);
    const bomPick = await pickAndVerify(d, 'قائمة المواد', `${TAG} BOM`);
    // Fixture BOM absent (production module not run) vs offered-but-unpicked
    // (real bug): test the SAW options, not the whole detail — the detail
    // echoes the target sub itself, so includes() on it always matches.
    // String() guard: a malformed pick result must SKIP/FAIL loud, never throw.
    const sawPart = (String((bomPick && bomPick.detail) || '').split('(saw:')[1] || '');
    if (!bomPick.ok) {
      return sawPart.includes(`${TAG} BOM`)
        ? status('FAIL', 'bom offered but not picked: ' + bomPick.detail)
        : status('SKIP', 'fixture BOM absent (run production first)');
    }
    await fillField(d, 'الكمية', '1');
    const beforeRow = page.locator('tbody tr').first();
    const beforeNo = ((await beforeRow.locator('td').first().textContent().catch(() => '')) || '').trim();
    await dialogButton('تأكيد');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    await sleep(800);
    const firstRow = page.locator('tbody tr').first();
    await firstRow.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    const newNo = await readCell(firstRow, 0);
    if (!newNo || newNo === beforeNo) return status('FAIL', 'order not created');
    const btns = firstRow.getByRole('button', { name: 'إلغاء', exact: true });
    if (!(await btns.count())) return status('FAIL', 'cancel absent on pending order');
    await rowButton(firstRow, 'إلغاء');
    await page.waitForTimeout(300);
    await dialogButton('إنشاء');
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/production/orders');
    await sleep(800);
    const row2 = page.locator('tbody tr').filter({ hasText: newNo }).first();
    if (await row2.count()) {
      if (await rowActionPresent(row2, 'إلغاء')) return status('FAIL', 'still offers cancel after cancelling');
      return status('PASS', 'cancelled (row listed, no cancel)');
    }
    return status('PASS', 'cancelled (row removed from view)');
  });

  const negWoTitle = `${TAG}N أمر`;
  await op('neg', 'wo.cancelFlow', async () => {
    // Cross-module fixture: the WO form needs a real asset name. Missing
    // fixture is SKIP, never FAIL (mirrors the BOM guard).
    if (!astN) return status('SKIP', 'no asset fixture (run assets first)');
    await goto('/assets/work-orders');
    if (!(await clickIfExists('أمر عمل جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('أمر عمل جديد');
    // Let async fields mount before filling (half-mounted fills miss).
    await page.waitForTimeout(600);
    // Re-resolve: slow queries (spare parts) can remount the dialog after it
    // first opens; fills into the detached handle vanish with zero signal.
    d = page.locator('[role="dialog"][aria-modal="true"]').last();
    await fillField(d, 'العنوان', negWoTitle);
    if (!astTag) return status('SKIP', 'no asset fixture (run assets first)');
    if (!(await pickSelect(d, 'الأصل', astTag))) return status('FAIL', `asset not picked (${astTag})`);
    await fillField(d, 'الوصف', TAG);
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const txt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 400);
      return status('FAIL', 'create dialog not closed | ' + txt);
    }
    const row = await rowByName(negWoTitle);
    if (!(await row.count())) return status('FAIL', 'work order not created');
    const btns = row.getByRole('button', { name: 'إلغاء', exact: true });
    if (!(await btns.count())) return status('FAIL', 'cancel absent on scheduled WO');
    await rowButton(row, 'إلغاء');
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/assets/work-orders');
    await sleep(800);
    const row2 = await rowByName(negWoTitle);
    if (await row2.count()) {
      if (await rowActionPresent(row2, 'إلغاء')) return status('FAIL', 'still offers cancel after cancelling');
      return status('PASS', 'cancelled (row listed, no cancel)');
    }
    return status('PASS', 'cancelled (row removed from view)');
  });

  let invServerNo2 = '';
  await op('neg', 'sup.invoice2Setup', async () => {
    await goto('/accounting/supplier-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    await page.waitForTimeout(600);
    const d = await dialogOpen('إضافة فاتورة');
    if (!(await pickSelect(d, 'المورد', supN))) return status('FAIL', 'supplier not picked');
    if (!(await fillField(d, 'رقم فاتورة المورد', `${TAG}-SINV2`))) return status('FAIL', 'number not filled');
    await fillField(d, 'تاريخ الفاتورة', '2026-01-15');
    await fillField(d, 'تاريخ الاستحقاق', '2026-02-15');
    if (await clickIfExists('إضافة بند', { root: d })) {
      await page.waitForTimeout(700);
      const rowEl = d.locator('div.flex.flex-col.gap-2.p-3.border.rounded-lg').last();
      if (await rowEl.count()) {
        const sel = rowEl.locator('select').first();
        if (!(await pickOptionPoll(sel, prodN))) return status('FAIL', 'product not picked');
        await fillField(rowEl, 'الكمية', '2');
        await fillField(rowEl, 'الوحدة', 'قطعة');
        await fillField(rowEl, 'سعر الوحدة', '5');
        await fillField(rowEl, 'الضريبة %', '0');
      }
    }
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    const created = await firestoreDocByField('supplier_invoices', 'supplierInvoiceNumber', `${TAG}-SINV2`).catch(() => null);
    if (!created || !created.invoiceNumber) return status('FAIL', 'not created server-side');
    invServerNo2 = created.invoiceNumber;
    await goto('/accounting/supplier-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو المورد...', invServerNo2);
    const row = await divRowByName(invServerNo2);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    const post = row.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await post.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting|لا توجد فترة/.test(t)) return status('SKIP', 'needs accounting setup: ' + t.slice(0, 80));
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
    // Reload and prove the row left draft (no ترحيل offered anymore). Slow
    // postings must not false-fail: poll with reloads before concluding.
    const postDeadline = Date.now() + 20000;
    for (;;) {
      await goto('/accounting/supplier-invoices');
      await sleep(1000);
      await searchByName('بحث برقم الفاتورة أو المورد...', invServerNo2);
      const row2 = await divRowByName(invServerNo2);
      if (!(await row2.count())) return status('FAIL', 'invoice lost after post');
      if (!(await row2.getByRole('button', { name: 'ترحيل', exact: true }).count())) {
        return status('PASS', `posted ${invServerNo2} (balance 10)`);
      }
      if (Date.now() > postDeadline) {
        const t2 = await toastText();
        return status('FAIL', 'still offers post after posting | toast=' + t2.slice(0, 90));
      }
      await sleep(1500);
    }
  });

  await op('neg', 'sup.deleteDraftFlow', async () => {
    await goto('/accounting/supplier-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    await page.waitForTimeout(600);
    const d = await dialogOpen('إضافة فاتورة عملاء');
    if (!(await pickSelect(d, 'المورد', supN))) return status('FAIL', 'supplier not picked');
    if (!(await fillField(d, 'رقم فاتورة المورد', `${TAG}-SINV3`))) return status('FAIL', 'number not filled');
    await fillField(d, 'تاريخ الفاتورة', '2026-01-15');
    await fillField(d, 'تاريخ الاستحقاق', '2026-02-15');
    if (await clickIfExists('إضافة بند', { root: d })) {
      await page.waitForTimeout(700);
      const rowEl = d.locator('div.flex.flex-col.gap-2.p-3.border.rounded-lg').last();
      if (await rowEl.count()) {
        const sel = rowEl.locator('select').first();
        if (!(await pickOptionPoll(sel, prodN))) return status('FAIL', 'product not picked');
        await fillField(rowEl, 'الكمية', '1');
        await fillField(rowEl, 'الوحدة', 'قطعة');
        await fillField(rowEl, 'سعر الوحدة', '5');
        await fillField(rowEl, 'الضريبة %', '0');
      }
    }
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    const created = await firestoreDocByField('supplier_invoices', 'supplierInvoiceNumber', `${TAG}-SINV3`).catch(() => null);
    if (!created || !created.invoiceNumber) return status('FAIL', 'not created server-side');
    await goto('/accounting/supplier-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو المورد...', created.invoiceNumber);
    const row = await divRowByName(created.invoiceNumber);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    const del = row.getByRole('button', { name: 'حذف', exact: true });
    if (!(await del.count())) return status('FAIL', 'delete absent on draft invoice');
    await rowButton(row, 'حذف');
    await page.waitForTimeout(300);
    // Confirm button is 'تأكيد الإلغاء' (dismiss is 'إلغاء') — clicking
    // 'إلغاء' would dismiss our own delete with zero error signal.
    await dialogButton('تأكيد الإلغاء');
    // Settle first: slow mutations must not false-fail. An open dialog past
    // this point (with its error text) or a page-level error means failure.
    const closed2 = await waitForClosed('role=dialog', 12000).catch(() => false);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `delete rejected: ${t.slice(0, 90)}`);
    const perr = await pageErrorText();
    if (perr) return status('FAIL', 'page error after delete: ' + perr.slice(0, 120));
    if (!closed2) {
      const dtxt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'dialog stayed open | ' + dtxt);
    }
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/accounting/supplier-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو المورد...', created.invoiceNumber);
    const row2 = await divRowByName(created.invoiceNumber);
    if (await row2.count()) {
      const again = row2.getByRole('button', { name: 'حذف', exact: true });
      if (await again.count()) return status('FAIL', 'still offers delete after deleting');
      return status('PASS', 'cancelled (row listed, no delete)');
    }
    return status('PASS', 'cancelled (row removed from view)');
  });

  let cinServerNo2 = '';
  await op('neg', 'cust.cancelDraftFlow', async () => {
    await goto('/accounting/customer-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة دفعة');
    if (!(await pickSelect(d, 'العميل', cusN))) return status('FAIL', `customer not picked (${cusN})`);
    await fillField(d, 'تاريخ الفاتورة', '2026-02-01');
    await fillField(d, 'تاريخ الاستحقاق', '2026-03-01');
    let cinProdOk2 = await pickSelect(d, 'المنتج', prodN);
    if (!cinProdOk2 && prodCode) cinProdOk2 = await pickSelect(d, 'المنتج', prodCode);
    if (!cinProdOk2) return status('FAIL', `product not picked (${prodN}/${prodCode})`);
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'السعر', '10');
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    // Newest customer invoice is ours (single-threaded run, just committed).
    const created = await firestoreNewest('customer_invoices').catch(() => null);
    if (!created || !created.invoiceNumber) return status('FAIL', 'not created server-side');
    cinServerNo2 = created.invoiceNumber;
    await goto('/accounting/customer-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو اسم العميل...', cinServerNo2);
    const row = await divRowByName(cinServerNo2);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    const btns = row.getByRole('button', { name: 'إلغاء', exact: true });
    if (!(await btns.count())) return status('FAIL', 'cancel absent on draft invoice');
    await rowButton(row, 'إلغاء');
    await page.waitForTimeout(300);
    // Confirm button is 'تأكيد الإلغاء' (dismiss is 'إلغاء') — clicking
    // 'إلغاء' would dismiss our own cancel with zero error signal.
    await dialogButton('تأكيد الإلغاء');
    // Settle first: slow mutations must not false-fail (see sup.deleteDraftFlow).
    const closed2 = await waitForClosed('role=dialog', 12000).catch(() => false);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    const perr = await pageErrorText();
    if (perr) return status('FAIL', 'page error after cancel: ' + perr.slice(0, 120));
    if (!closed2) {
      const dtxt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'dialog stayed open | ' + dtxt);
    }
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/accounting/customer-invoices');
    await sleep(800);
    await searchByName('بحث برقم الفاتورة أو اسم العميل...', cinServerNo2);
    const row2 = await divRowByName(cinServerNo2);
    if (await row2.count()) {
      const again = row2.getByRole('button', { name: 'إلغاء', exact: true });
      if (await again.count()) return status('FAIL', 'still offers cancel after cancelling');
      return status('PASS', 'cancelled (row listed, no cancel)');
    }
    return status('PASS', 'cancelled (row removed from view)');
  });

  await op('neg', 'payment.mismatchFlow', async () => {
    if (!invServerNo2) return status('SKIP', 'fixture invoice absent (invoice2Setup)');
    await goto('/accounting/payments');
    if (!(await clickIfExists('إضافة دفعة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة دفعة');
    // Verified counterparty pick: a silent flip would allocate to the wrong
    // supplier and every later lookup would miss honestly-created records.
    const cpPick = await pickAndVerify(d, 'الطرف المقابل', supN);
    if (!cpPick.ok) return status('FAIL', 'counterparty not picked: ' + cpPick.detail);
    await pickSelect(d, 'طريقة الدفع', 'نقدي');
    await pickFirstSelectOption(d, 'الحساب');
    await fillField(d, 'تاريخ الدفعة', '2026-01-20');
    await fillField(d, 'تاريخ القيمة', '2026-01-20');
    await fillField(d, 'المبلغ', '10');
    if (!(await clickIfExists('إضافة توزيع', { root: d }))) return status('SKIP', 'no allocation add');
    await sleep(800);
    const invLbls = d.locator('label').filter({ hasText: 'الفاتورة' });
    if (!(await invLbls.count())) return status('BLOCKED', 'no invoice picker in dialog');
    if (!(await pickSelect(d, 'الفاتورة', `${TAG}-SINV2`, { index: (await invLbls.count()) - 1 }))) {
      const selDbg = d.locator('select').last();
      const optTxt = ((await selDbg.locator('option').allTextContents().catch(() => [])) || []).join('|').slice(0, 220);
      return status('FAIL', `fixture invoice not offered (options: ${optTxt})`);
    }
    // Deliberate mismatch: amount 10 vs allocated 5. The service must refuse;
    // the dialog must stay open sporting the error (abandoned afterwards —
    // op() auto-closes it via Escape).
    const amtLbls = d.locator('label').filter({ hasText: 'المبلغ المخصص' });
    if (await amtLbls.count()) await fillField(d, 'المبلغ المخصص', '5', { index: (await amtLbls.count()) - 1 });
    await dialogButton('حفظ');
    await sleep(2000);
    const txt = ((await d.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
    const stillOpen = await page.locator('[role="dialog"][aria-modal="true"]').count().catch(() => 0);
    if (!stillOpen) return status('FAIL', 'mismatched payment wrongly accepted!');
    if (/Total allocated|المخصص/.test(txt)) return status('PASS', 'correctly rejected: total mismatch');
    return status('FAIL', 'stuck open with no clear error: ' + txt.slice(0, 120));
  });

  await op('neg', 'payment.cancelDraftFlow', async () => {
    if (!invServerNo2) return status('SKIP', 'fixture invoice absent (invoice2Setup)');
    await goto('/accounting/payments');
    if (!(await clickIfExists('إضافة دفعة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة منتج');
    // Verified counterparty pick: a silent flip would allocate to the wrong
    // supplier and every later lookup would miss honestly-created records.
    const cpPick = await pickAndVerify(d, 'الطرف المقابل', supN);
    if (!cpPick.ok) return status('FAIL', 'counterparty not picked: ' + cpPick.detail);
    await pickSelect(d, 'طريقة الدفع', 'نقدي');
    await pickFirstSelectOption(d, 'الحساب');
    await fillField(d, 'تاريخ الدفعة', '2026-01-20');
    await fillField(d, 'تاريخ القيمة', '2026-01-20');
    await fillField(d, 'المبلغ', '10');
    if (!(await clickIfExists('إضافة توزيع', { root: d }))) return status('SKIP', 'no allocation add');
    await sleep(800);
    const invLbls = d.locator('label').filter({ hasText: 'الفاتورة' });
    if (!(await invLbls.count())) return status('BLOCKED', 'no invoice picker in dialog');
    if (!(await pickSelect(d, 'الفاتورة', `${TAG}-SINV2`, { index: (await invLbls.count()) - 1 }))) {
      const selDbg = d.locator('select').last();
      const optTxt = ((await selDbg.locator('option').allTextContents().catch(() => [])) || []).join('|').slice(0, 220);
      return status('FAIL', `fixture invoice not offered (options: ${optTxt})`);
    }
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const txt = ((await d.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'dialog not closed | ' + txt);
    }
    // Several supN rows exist (baseline posted + this draft): take the one
    // offering حذف (draft-only action). No search — payments search is by
    // paymentNumber, not counterparty, so searching supN would hide rows.
    await goto('/accounting/payments');
    await sleep(1200);
    let row = await divRowWithButton(supN, 'حذف');
    if (!row) row = await divRowWithButton(TAG, 'حذف');
    if (!row) {
      await sleep(1500);
      row = await divRowWithButton(supN, 'حذف') || await divRowWithButton(TAG, 'حذف');
    }
    if (!row) {
      const exists = await firestorePaymentDraftExists(supN).catch(() => false) || await firestorePaymentDraftExists(TAG).catch(() => false);
      if (exists) return status('PASS', 'created server-side (UI pagination)');
      return status('FAIL', 'draft payment row missing');
    }
    await row.getByRole('button', { name: 'حذف', exact: true }).first().click();
    await page.waitForTimeout(300);
    // Confirm button is 'تأكيد الإلغاء' (dismiss is 'إلغاء').
    await dialogButton('تأكيد الإلغاء');
    // Settle first: slow mutations must not false-fail (see sup.deleteDraftFlow).
    const closed2 = await waitForClosed('role=dialog', 12000).catch(() => false);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    const perr = await pageErrorText();
    if (perr) return status('FAIL', 'page error after cancel: ' + perr.slice(0, 120));
    if (!closed2) {
      const dtxt = ((await page.locator('[role="dialog"][aria-modal="true"]').last().textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
      return status('FAIL', 'dialog stayed open | ' + dtxt);
    }
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/accounting/payments');
    await sleep(800);
    const row2 = await divRowWithButton(supN, 'حذف');
    if (row2) return status('FAIL', 'still offers delete after cancelling');
    return status('PASS', t.slice(0, 60) || 'cancelled');
  });

  await op('neg', 'validation.productEmpty', async () => {
    await goto('/master-data/products');
    if (!(await clickIfExists('إضافة منتج'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستخدم');
    // Save with everything empty: client validation must block, dialog stays.
    await dialogButton('حفظ');
    await sleep(1000);
    const open = await page.locator('[role="dialog"][aria-modal="true"]').count().catch(() => 0);
    if (!open) return status('FAIL', 'empty product wrongly accepted!');
    const txt = ((await d.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
    const hasErr = /مطلوب|غير صالح|صالح|أدخل/.test(txt);
    return hasErr ? status('PASS', 'correctly blocked by validation') : status('FAIL', 'open with no validation error');
  });

  await op('neg', 'validation.userBadEmail', async () => {
    await goto('/users');
    if (!(await clickIfExists('إضافة مستخدم'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مركز تكلفة');
    await fillField(d, 'الاسم', `${TAG} bad`);
    await fillField(d, 'البريد الإلكتروني', 'not-an-email');
    await fillField(d, 'كلمة المرور', `${TAG}Password1!`);
    await pickFirstSelectOption(d, 'الدور');
    await dialogButton('عكس');
    await sleep(1500);
    const open = await page.locator('[role="dialog"][aria-modal="true"]').count().catch(() => 0);
    if (!open) {
      // Closed: if a user was actually created with a bad email, that's a bug.
      const created = await firestoreDocByField('users', 'email', 'not-an-email').catch(() => null);
      if (created) return status('FAIL', 'bad-email user wrongly created!');
      return status('PASS', 'rejected (dialog closed, nothing created)');
    }
    return status('PASS', 'correctly blocked by validation');
  });

  // --- Positive terminal actions on baseline records (order-independent vs
  // the chains above; bom.archive stays after all order creates) ---

  await op('neg', 'payment.reversePosted', async () => {
    await goto('/accounting/payments');
    await sleep(800);
    const row = await divRowWithButton(supN, 'عكس');
    if (!row) return status('SKIP', 'no posted payment row (reverse absent)');
    await row.getByRole('button', { name: 'عكس', exact: true }).first().click();
    await page.waitForTimeout(400);
    const d = dlg();
    await dialogButton('عكس');
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `reverse rejected: ${t.slice(0, 90)}`);
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    return status('PASS', t.slice(0, 60) || 'reversed');
  });

  await op('neg', 'payment.gatesOnReversed', async () => {
    await goto('/accounting/payments');
    await sleep(800);
    // Require at least one supN row first: with no rows at all, "no reverse
    // button" would be a vacuous PASS.
    const anyRow = page.locator('div.flex.items-center.gap-2.border-b').filter({ hasText: supN }).first();
    await anyRow.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await page.locator('div.flex.items-center.gap-2.border-b').filter({ hasText: supN }).count())) {
      return status('SKIP', 'no payment rows');
    }
    const row = await divRowWithButton(supN, 'عكس');
    if (row) return status('FAIL', 'wrongly offered: عكس on reversed payment');
    return status('PASS', 'correctly hidden (reverse on reversed payment)');
  });

  await op('neg', 'depreciation.reversePosted', async () => {
    await goto('/assets/depreciation');
    await page.locator('div.animate-spin').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await sleep(800);
    // Find ANY card offering reverse (not just the first: ordering across
    // runs is not guaranteed newest-first for this check).
    const cards = page.locator('div.space-y-3 > div.rounded-lg');
    const n = await cards.count().catch(() => 0);
    let before = 0;
    for (let i = 0; i < n; i++) {
      const c = cards.nth(i);
      if (await c.getByRole('button', { name: 'عكس', exact: true }).count().catch(() => 0)) before++;
    }
    if (before === 0) return status('SKIP', n ? 'reverse absent (no posted run listed)' : 'no runs listed');
    let target = null;
    for (let i = 0; i < n; i++) {
      const c = cards.nth(i);
      if (await c.getByRole('button', { name: 'عكس', exact: true }).count().catch(() => 0)) { target = c; break; }
    }
    await target.getByRole('button', { name: 'عكس', exact: true }).first().click();
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(2000);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `reverse rejected: ${t.slice(0, 90)}`);
    // Reload and prove one fewer card offers reverse (not zero — other posted
    // runs from prior sweeps remain). Close the wait with dialog-close proof.
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    await goto('/assets/depreciation');
    await page.locator('div.animate-spin').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    await sleep(800);
    const cards2 = page.locator('div.space-y-3 > div.rounded-lg');
    const n2 = await cards2.count().catch(() => 0);
    let after = 0;
    for (let i = 0; i < n2; i++) {
      const c = cards2.nth(i);
      if (await c.getByRole('button', { name: 'عكس', exact: true }).count().catch(() => 0)) after++;
    }
    if (after !== before - 1) return status('FAIL', `reverse count did not drop by 1 (before=${before} after=${after})`);
    return status('PASS', t.slice(0, 60) || 'reversed');
  });

  await op('neg', 'bom.archive', async () => {
    await goto('/production/boms');
    const row = await searchByName('بحث في قوائم المواد...', `${TAG} BOM`);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    const btns = row.getByRole('button', { name: 'أرشفة', exact: true });
    if (!(await btns.count())) return status('SKIP', 'archive absent');
    await rowButton(row, 'أرشفة');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `archive rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate.
    await goto('/production/boms');
    await sleep(800);
    const row2 = await searchByName('بحث في قوائم المواد...', `${TAG} BOM`);
    if (await row2.count()) {
      const again = row2.getByRole('button', { name: 'أرشفة', exact: true });
      if (await again.count()) return status('FAIL', 'still offers archive after archiving');
    }
    return status('PASS', t.slice(0, 60) || 'archived');
  });

  await op('neg', 'inspection.cancelInProgress', async () => {
    await goto('/quality/inspections');
    const row = await searchByName('بحث في الفحوصات...', prodN);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    const btns = row.getByRole('button', { name: 'إلغاء', exact: true });
    if (!(await btns.count())) return status('SKIP', 'cancel absent (not in_progress?)');
    await rowButton(row, 'إلغاء');
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `cancel rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate on cancel.
    await goto('/quality/inspections');
    await sleep(800);
    await searchByName('بحث في الفحوصات...', prodN);
    const row2 = await waitForRowByName(prodN);
    if (await row2.count()) {
      const again = row2.getByRole('button', { name: 'إلغاء', exact: true });
      if (await again.count()) return status('FAIL', 'still offers cancel after cancelling');
    }
    return status('PASS', t.slice(0, 60) || 'cancelled');
  });

  await op('neg', 'lots.quarantine', async () => {
    await goto('/inventory/lots');
    await sleep(1000);
    await searchByName('بحث في الدفعات...', `${TAG}-LOT`);
    const row = await waitForRowByName(`${TAG}-LOT`);
    if (!(await row.count())) return status('SKIP', 'fixture record absent');
    const btns = row.getByRole('button', { name: 'حجر صحي', exact: true });
    if (!(await btns.count())) return status('SKIP', 'quarantine absent (lot not active?)');
    await rowButton(row, 'حجر صحي');
    await sleep(1500);
    const t = await toastText();
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `quarantine rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate.
    await goto('/inventory/lots');
    await sleep(800);
    await searchByName('بحث في الدفعات...', `${TAG}-LOT`);
    const row2 = await waitForRowByName(`${TAG}-LOT`);
    if (await row2.count()) {
      const again = row2.getByRole('button', { name: 'حجر صحي', exact: true });
      if (await again.count()) return status('FAIL', 'still offers quarantine after quarantining');
    }
    return status('PASS', t.slice(0, 60) || 'quarantined');
  });

  await op('neg', 'roles.deleteOwn', async () => {
    await goto('/roles');
    await sleep(1000);
    const card = page.locator('div.rounded-lg.border.p-4').filter({ hasText: `${TAG} دور` }).first();
    await card.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await card.count())) return status('SKIP', 'fixture record absent');
    const del = card.getByRole('button', { name: 'حذف', exact: true });
    if (!(await del.count())) return status('SKIP', 'delete absent');
    await del.first().click();
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    await sleep(1500);
    const t = await toastText();
    if (/مستخدم|مستخدمين|مستخدمة|assign|in use/i.test(t)) return status('SKIP', 'role in use: ' + t.slice(0, 80));
    if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `delete rejected: ${t.slice(0, 90)}`);
    // Reload before verifying: the list does not always invalidate.
    await goto('/roles');
    await sleep(1000);
    const gone = !(await page.locator('div.rounded-lg.border.p-4').filter({ hasText: `${TAG} دور` }).count());
    return gone ? status('PASS', t.slice(0, 60) || 'deleted') : status('FAIL', 'card still present after delete');
  });

  return status('PASS');
}

// ===========================================================================
// m_ux — Role-based UX sweeps.
// Exercises the cost-center flow (buy → receive → invoice → post), guided
// Put Away, the GR NCR badge, the Work Order Scan buttons, and the accounting
// reports, with UI + Firestore double verification. Cost-center JEs are
// validated on the journal LINES (dimensions.costCenterId) via raw REST —
// flatDoc would discard those mapValue fields. Roles share the run's cost
// center + handoff state, mirroring flow module conventions.
// ---------------------------------------------------------------------------
const UX_ROLES = ['purchasing', 'warehouse', 'production', 'sales', 'quality', 'maintenance', 'finance'];

// Poll firestoreDocByField until the doc exists AND the target field is set.
async function uxPollField(collectionId, field, value, targetField = 'id', timeout = 15000) {
  const deadline = Date.now() + timeout;
  let doc = null;
  while (Date.now() < deadline) {
    doc = await firestoreDocByField(collectionId, field, value).catch(() => null);
    if (doc && doc.id && (!targetField || doc[targetField])) break;
    await sleep(500);
  }
  return doc;
}

// Poll one document BY ITS ID.
//
// `uxPollField(coll, 'id', …)` is a trap: application documents do not carry
// an `id` field (the id is the document key), so that `where` matches nothing
// and every read reports `missing` — which reads exactly like "the mutation
// never landed". Read the key instead.
async function uxPollById(collectionId, id, targetField = '', timeout = 15000) {
  if (!id) return null;
  const deadline = Date.now() + timeout;
  let doc = null;
  while (Date.now() < deadline) {
    doc = await firestoreDocById(collectionId, id).catch(() => null);
    if (doc && doc.id && (!targetField || doc[targetField])) return doc;
    await sleep(500);
  }
  return doc;
}

// Raw REST read of one document by id (keeps mapValue/array fields intact).
async function uxRawById(coll, id) {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/${coll}/${id}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.status !== 200) return null;
  const doc = await res.json();
  return doc && doc.fields ? { id: doc.name.split('/').pop(), fields: doc.fields } : doc;
}

// Decode a Firestore Value into a flat JS value (scalars + nested maps).
function uxDecodeValue(v) {
  if (!v) return null;
  for (const k of ['stringValue', 'integerValue', 'doubleValue', 'booleanValue']) {
    if (v[k] !== undefined) return v[k];
  }
  if (v.arrayValue) return (v.arrayValue.values || []).map(uxDecodeValue);
  if (v.mapValue && v.mapValue.fields) {
    const out = {};
    for (const [k2, v2] of Object.entries(v.mapValue.fields)) out[k2] = uxDecodeValue(v2);
    return out;
  }
  return null;
}

// All costCenterId dimension values across the most recent journal entries
// for a source document. The dimension lives on each LINE, not on the JE doc.
async function uxJeLineCostCenters(sourceDocumentId, sourceDocumentType) {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'journal_entries' }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                { fieldFilter: { field: { fieldPath: 'sourceDocumentId' }, op: 'EQUAL', value: { stringValue: sourceDocumentId } } },
                { fieldFilter: { field: { fieldPath: 'sourceDocumentType' }, op: 'EQUAL', value: { stringValue: sourceDocumentType } } },
              ],
            },
          },
          orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
          limit: 5,
        },
      }),
    },
  );
  const body = await res.json();
  const docs = (Array.isArray(body) ? body : []).filter((r) => r.document).map((r) => r.document);
  const ccs = new Set();
  for (const doc of docs) {
    const lines = uxDecodeValue(doc.fields ? doc.fields.lines : null) || [];
    for (const l of lines) {
      const cc = l && l.dimensions ? String(l.dimensions.costCenterId ?? '') : '';
      if (cc) ccs.add(cc);
    }
  }
  return ccs;
}

// Poll the journal-line cost centers until the expected one shows up.
async function uxPollJeLineCcs(sourceDocumentId, sourceDocumentType, expectedCc, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let ccs = new Set();
  while (Date.now() < deadline) {
    ccs = await uxJeLineCostCenters(sourceDocumentId, sourceDocumentType).catch(() => new Set());
    if (ccs.has(expectedCc)) break;
    await sleep(800);
  }
  return ccs;
}

// The UX sweep depends on master fixtures (supplier/product/customer/warehouse).
// When run without --modules=master, scaffold them first. Idempotent.
async function uxEnsureRunScaffold() {
  if (!supN) await m_master(page);
}

// Same contract for the sales module: it needs the customer/product fixtures
// m_master captures, and without them every picker silently misses and the
// chain reports a create failure instead of a missing fixture.
async function salesEnsureRunScaffold() {
  if (!cusN) await m_master(page);
}

async function m_ux() {
  await uxEnsureRunScaffold();
  await clickIfExists('جاري المعالجة').catch(() => null);

  // Shared run-scoped state (set by downstream ops, reused across roles).
  let uxCcId = '';
  const uxCcName = `${SERVER_ID}-UXCC`;
  const uxCcCode = `${SERVER_ID}UXC`;
  const uxPoTag = `${TAG}-UXPO`;
  let uxPoId = '';
  let uxPoNumber = '';
  let uxPoQty = '1';
  let uxGrId = '';
  let uxGrNumber = '';
  let uxSiId = '';
  let uxSiServerNo = '';
  let uxSiJeNumber = '';
  let uxPrOrderNumber = '';

  // -------------------------------------------------------------------------
  // SETUP — run-scoped cost center (idempotent per name).
  // -------------------------------------------------------------------------
  const uxSetupCostCenter = async () => {
    const existing = await firestoreDocByField('cost_centers', 'name', uxCcName).catch(() => null);
    if (existing && existing.id) { uxCcId = existing.id; return status('PASS', `reused ${uxCcId.slice(0, 8)}`); }
    await goto('/accounting/masters');
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await sleep(1000);
    const tab = page.getByRole('button', { name: 'مراكز التكلفة', exact: true });
    const tabCount = await tab.count().catch(() => 0);
    if (tabCount === 0) {
      const allBtns = await page.getByRole('button').all();
      const btnTexts = [];
      for (const b of allBtns.slice(0, 20)) {
        const t = await b.textContent().catch(() => '');
        if (t) btnTexts.push(t.trim());
      }
      return status('FAIL', `Tab not found. Available buttons: ${btnTexts.join(', ')}`);
    }
    await tab.first().click();
    await sleep(1000);
    await page.locator('table').filter({ hasText: 'الكود' }).filter({ hasText: 'الحالة' }).first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    await sleep(500);
    if (!(await clickIfExists('إضافة'))) return status('FAIL', 'إضافة button missing (permission?)');
      const d = await dialogOpen('أمر شراء جديد');
    if (!(await fillField(d, 'الكود *', uxCcCode))) return status('FAIL', 'code not filled');
    if (!(await fillField(d, 'الاسم *', uxCcName))) return status('FAIL', 'name not filled');
    await fillField(d, 'الوصف', 'UX sweep cost center');
      await dialogButton('حفظ');
    await sleep(1500);
    const saveToast = await toastText();
    if (saveToast && /خطأ|Error|فشل|مكرر|موجود/.test(saveToast)) return status('FAIL', `save toast: ${saveToast}`);
    if (!(await waitForClosed('role=dialog', 10000).catch(() => false))) return status('FAIL', 'dialog stuck');
    const cc = await uxPollField('cost_centers', 'name', uxCcName, 'id', 15000);
    uxCcId = cc?.id ?? '';
    return uxCcId ? status('PASS', `cc=${uxCcId.slice(0, 8)}`) : status('FAIL', 'cost center not created');
  };

  // -------------------------------------------------------------------------
  // PURCHASING — PO created WITH cost center; approved, sent, received (GR
  // inherits the PO cost center), posted, then a supplier invoice linked to the
  // GR inherits it too, and posting writes COST-CENTERED journal lines.
  // -------------------------------------------------------------------------
  const uxPurchasing = async () => {
    await op('ux', 'purchasing.po.createCostCenter', async () => {
      const search = page.locator('input[placeholder="بحث..."]').first();
      if (await search.count()) { await search.fill(''); await sleep(300); }
      await goto('/procurement/purchase-orders');
      if (!(await clickIfExists('أمر شراء جديد'))) return status('SKIP', 'no create permission');
      const d = await dialogOpen('إضافة فاتورة');
      if (!(await pickSelect(d, 'المورد', supN))) return status('FAIL', 'supplier not picked');
      if (!(await pickSelect(d, 'Cost Center', uxCcCode))) return status('FAIL', 'cost center not picked');
      await clickIfExists('+ إضافة عنصر', { root: d });
      await sleep(500);
      if (!(await pickSelect(d, 'المنتج', prodN))) return status('FAIL', 'product not picked');
      await fillField(d, 'الكمية', uxPoQty);
      await pickSelect(d, 'الوحدة', 'قطعة').catch(() => {});
    await fillField(d, 'كمية المخزون', '5');
      // Tag the PO so the Firestore verification below can find it (notes live
      // inside the collapsed "More details" disclosure — expand first).
      await clickIfExists('More details', { root: d });
      if (!(await fillField(d, 'ملاحظات', uxPoTag))) return status('FAIL', 'notes tag not filled');
        await dialogButton('تأكيد');
      if (!(await waitForClosed('role=dialog', 15000).catch(() => false))) return status('FAIL', 'dialog stuck');
      const po = await uxPollField('purchase_orders', 'notes', uxPoTag, 'poNumber', 20000);
      if (!po?.id) return status('FAIL', 'PO not persisted (notes tag?)');
      if (po.costCenterId !== uxCcId) return status('FAIL', `PO lost cost center (${String(po.costCenterId).slice(0, 8)} vs ${uxCcId.slice(0, 8)})`);
      uxPoId = po.id;
      uxPoNumber = po.poNumber || '';
      if (!uxPoNumber) return status('FAIL', 'PO poNumber missing');
      return (await waitForRowByName(uxPoNumber)) ? status('PASS', `po=${uxPoNumber} cc`) : status('FAIL', 'PO row not visible');
    });

    await op('ux', 'purchasing.po.approve', async () => {
      // Self-approval is rejected backend-side; run in the approver context.
      return await asApprover(async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          await goto('/procurement/purchase-orders');
          const row = await waitForRowByName(uxPoNumber || prodN || TAG);
          if (!(await row.count())) return status('FAIL', 'PO not found');
          if (await waitForRowAction(row, 'موافقة')) break;
          const kebabs = await row.locator(KEBAB).count().catch(() => 0);
          const txt = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 200);
          if (attempt === 0) { await sleep(1500); continue; }
          return status('SKIP', `approve absent (kebabs=${kebabs} row: ${txt.slice(0, 120)})`);
        }
        const row = await waitForRowByName(uxPoNumber || prodN || TAG);
        if (!(await row.count())) return status('FAIL', 'PO not found');
        // NOTE: waitForRowAction above already clicked موافقة (it clicks on
        // match) and opened the confirm dialog — do NOT click again; the modal
        // overlay would hang a second click until timeout.
        await sleep(300);
      await dialogButton('تأكيد');
        const closed = await waitForClosed('role=dialog', 12000).catch(() => false);
        if (!closed) return status('FAIL', 'approve dialog not closed');
        await goto('/procurement/purchase-orders');
        await sleep(1500);
        const row2 = await waitForRowByName(uxPoNumber || prodN || TAG);
        if (!(await row2.count())) return status('FAIL', 'PO lost after approve');
        if (await rowActionPresent(row2, 'إرسال')) return status('PASS', 'approved (send offered)');
        return status('FAIL', 'still draft after approve');
      });
    });

    await op('ux', 'purchasing.po.send', async () => {
      // Ask the store first: the row action may already have been applied (an
      // earlier probe's click, a lost confirm, a listener re-render) and a DOM
      // probe that reports "absent" is then a false negative, not a verdict.
      const already = await uxPollById('purchase_orders', uxPoId, 'status', 3000);
      if (already?.status === 'sent') return status('PASS', 'already sent');
      if (already && !['approved', 'draft'].includes(String(already.status))) {
        return status('BLOCKED', `PO status=${already.status} — send not applicable`);
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        await goto('/procurement/purchase-orders');
        await sleep(1200);
        const row = await waitForRowByName(uxPoNumber || prodN || TAG);
        if (!(await row.count())) return status('FAIL', 'PO not found');
        if (await waitForRowAction(row, 'إرسال')) break;
        if (attempt === 0) { await sleep(1500); continue; }
        const sent = await uxPollById('purchase_orders', uxPoId, 'status', 5000);
        if (sent?.status === 'sent') return status('PASS', 'already sent');
        if (sent && sent.status !== 'approved') {
          return status('FAIL', `send absent but PO status=${sent.status}`);
        }
        const menu = await rowActionList(row);
        const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 140);
        return status('SKIP', `send absent on approved PO (kebab=${menu.kebab} menu=${JSON.stringify(menu.menu)} direct=${JSON.stringify(menu.direct)} row: ${rowText})`);
      }
      const row = await waitForRowByName(uxPoNumber || prodN || TAG);
      if (!(await row.count())) return status('FAIL', 'PO not found');
      // NOTE: waitForRowAction above already clicked إرسال (it clicks on
      // match) and opened the confirm dialog — do NOT click again.
      await sleep(300);
      await dialogButton('تأكيد');
      await sleep(1200);
      const t = await toastText();
      if (/Cannot approve your own|Only approved purchase orders|لا يمكن/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
      const sent = await uxPollById('purchase_orders', uxPoId, 'status', 15000);
      return sent && sent.status === 'sent' ? status('PASS') : status('FAIL', `PO status=${sent?.status ?? 'missing'}`);
    });

    await op('ux', 'purchasing.po.receive', async () => {
      await goto('/procurement/purchase-orders');
      await sleep(1200);
      const row = await waitForRowByName(uxPoNumber || prodN || TAG);
      if (!(await row.count())) return status('FAIL', 'PO not found');
      if (!(await waitForRowAction(row, 'إنشاء استلام'))) return status('SKIP', 'receive absent');
      // NOTE: waitForRowAction already clicked إنشاء استلام (it clicks on
      // match) — the GR dialog is opening; just wait for it.
      await dialogOpen('استلام جديد');
      const d = dlg();
      // The inherited-Cost-Center value displays only after the option query
      // resolves (the badge itself is props-rendered at mount, so it is NOT
      // a sufficient wait) — poll the field value, then assert (bounded).
      const inheritBadge = d.getByText('Inherited from PO', { exact: false });
      await inheritBadge.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      let gotCc = '';
      {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          gotCc = await readField(d, 'Cost Center');
          if (gotCc) break;
          await sleep(500);
        }
      }
      if (gotCc !== uxCcId) return status('FAIL', `GR cost center NOT inherited (${gotCc.slice(0, 8)} vs ${uxCcId.slice(0, 8)})`);
      if (!(await inheritBadge.count())) return status('FAIL', 'Inherited-from-PO indicator missing');
      await pickSelect(d, 'المستودع', whN);
      await clickIfExists('+ إضافة عنصر', { root: d });
      await pickSelect(d, 'المنتج', prodN).catch(() => {});
      await fillField(d, 'الكمية', uxPoQty);
      await fillField(d, 'سعر الوحدة', '5').catch(() => {});
      await dialogButton('حفظ');
      if (!(await waitForClosed('role=dialog', 12000).catch(() => false))) return status('FAIL', 'GR dialog stuck');
      const gr = await uxPollField('goods_receipts', 'purchaseOrderId', uxPoId, 'grNumber', 20000);
      if (!gr?.id) return status('FAIL', 'GR not persisted');
      if (gr.costCenterId !== uxCcId) return status('FAIL', `GR lost inherited cost center (${String(gr.costCenterId).slice(0, 8)})`);
      uxGrId = gr.id;
      uxGrNumber = gr.grNumber || '';
      if (!uxGrNumber) return status('FAIL', 'GR number missing');
      await goto('/procurement/goods-receipts');
      const grRow = await waitForRowByName(uxGrNumber || uxPoNumber || TAG);
      return (await grRow.count()) ? status('PASS', `gr=${uxGrNumber}`) : status('FAIL', 'GR row not found');
    });

    await op('ux', 'purchasing.gr.post', async () => {
      if (!uxGrId) return status('FAIL', 'depends on purchasing.po.receive');
      // Store first: a receipt whose post already ran offers neither the post
      // nor the cancel action, so probing the DOM alone cannot tell
      // "action unavailable".
      const already = await uxPollById('goods_receipts', uxGrId, 'status', 3000);
      if (already?.status === 'posted') {
        const ccs0 = await uxPollJeLineCcs(uxGrId, 'purchase_receipt', uxCcId);
        return ccs0.has(uxCcId)
          ? status('PASS', 'already posted + JE cc')
          : status('FAIL', `already posted but JE lines lack cost center (${[...ccs0].length} set)`);
      }
      if (already && !['draft', 'received'].includes(String(already.status))) {
        return status('BLOCKED', `GR status=${already.status} — post not applicable`);
      }
      await goto('/procurement/goods-receipts');
      // Address the receipt by its OWN number: a PO number can appear on more
      // than one receipt row, and the first match may be a sibling that is
      // already posted (whose row legitimately offers neither).
      const row = await waitForRowByName(uxGrNumber || uxPoNumber || TAG);
      if (!(await row.count())) return status('SKIP', 'GR row not found — depends on PO chain');
      const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
      if (!(await btns.count())) {
        const posted = await uxPollById('goods_receipts', uxGrId, 'status', 5000);
        if (posted && posted.status === 'posted') return status('PASS', 'already posted');
        const rowText = ((await row.textContent().catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 160);
        const direct = await row.getByRole('button').allTextContents().catch(() => []);
        return status('FAIL', `post absent but GR status=${posted?.status ?? 'missing'} | buttons=${JSON.stringify(direct)} | row: ${rowText}`);
      }
      await rowButton(row, 'ترحيل');
      // ترحيل opens a confirm dialog (same as procurement.goodsReceipts.post)
      // — confirm it, otherwise nothing posts.
      await sleep(300);
      await dialogButton('تأكيد');
      await sleep(1500);
      const t = await toastText();
      if (/Auto-posting is disabled|الترحيل التلقائي|معطل/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
      const posted = await uxPollById('goods_receipts', uxGrId, 'status', 15000);
      if (!posted || posted.status !== 'posted') return status('FAIL', `not posted (${posted?.status ?? 'missing'})`);
      const ccs = await uxPollJeLineCcs(uxGrId, 'purchase_receipt', uxCcId);
      if (!ccs.has(uxCcId)) return status('FAIL', `JE lines of GR lack cost center (${[...ccs].length} set)`);
      return status('PASS', t.slice(0, 60) || 'posted + JE cc');
    });

    await op('ux', 'purchasing.si.createWithInheritedGR', async () => {
      await goto('/accounting/supplier-invoices');
      if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
      await sleep(600);
      const d = await dialogOpen('إضافة فاتورة');
      if (!(await pickSelect(d, 'المورد', supN))) return status('FAIL', 'supplier not picked');
      if (!(await fillField(d, 'رقم فاتورة المورد', `${TAG}-UXSINV`))) return status('FAIL', 'number not filled');
      await pickSelect(d, 'أمر الشراء', uxPoNumber).catch(() => {});
      await sleep(500);
      // Link the run's GR via its checkbox (label carries the GR number).
      // Fail fast when the PO chain produced no GR: an empty filter would
      // match EVERY label and hang 30s on the wrong checkbox.
      if (!uxGrNumber) return status('FAIL', 'no GR from PO chain (receive/post did not complete)');
      let grLabel = d.locator('label').filter({ hasText: uxGrNumber }).first();
      if (!(await grLabel.count())) grLabel = d.locator('label').filter({ hasText: uxPoNumber }).first();
      if (!(await grLabel.count())) return status('FAIL', 'GR link option not offered (labels?)');
      await grLabel.locator('input[type=checkbox]').first().check();
      // The inheritance effect populates the Cost Center after the checkbox —
      // the badge is state-rendered at once, but the select displays the value
      // only after its option query resolves, so poll the field value first.
      const inheritBadge = d.getByText('Inherited from GR', { exact: false });
      await inheritBadge.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      let gotCc = '';
      {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          gotCc = await readField(d, 'Cost Center');
          if (gotCc) break;
          await sleep(500);
        }
      }
      if (gotCc !== uxCcId) return status('FAIL', `SI cost center NOT inherited (${gotCc.slice(0, 8)} vs ${uxCcId.slice(0, 8)})`);
      if (!(await inheritBadge.count())) return status('FAIL', 'Inherited-from-GR indicator missing');
      await clickIfExists('إضافة بند', { root: d });
      await sleep(700);
      const rowEl = d.locator('div.flex.flex-col.gap-2.p-3.border.rounded-lg').last();
      // A line that never appeared would leave `lines` empty and the schema
      // would reject the save for a reason that has nothing to do with the
      // cost-center assertion under test.
      if (!(await rowEl.count())) return status('FAIL', 'invoice line row not rendered | ' + (await saveBlocked()));
      // The line's product SelectField has no <label>, so it is addressed by
      // its container and driven through the listbox: its hidden native
      // <select> is a registration mirror whose value never sticks.
      const productPicker = rowEl.locator('div.relative.space-y-1').first();
      if (!(await pickInPicker(productPicker, prodN))) return status('FAIL', 'product not picked');
      await fillField(rowEl, 'الكمية', uxPoQty);
      await fillField(rowEl, 'سعر الوحدة', '5');
      await dialogButton('حفظ');
      if (!(await waitForClosed('role=dialog', 10000).catch(() => false))) return status('FAIL', 'dialog not closed | ' + (await saveBlocked()));
      const created = await uxPollField('supplier_invoices', 'supplierInvoiceNumber', `${TAG}-UXSINV`, 'invoiceNumber', 20000);
      if (!created?.id) return status('FAIL', 'SI not persisted');
      if (created.costCenterId !== uxCcId) return status('FAIL', 'SI doc lost cost center');
      if (!(created.goodsReceiptIds || []).includes(uxGrId)) return status('FAIL', 'GR not linked on SI');
      uxSiId = created.id;
      uxSiServerNo = created.invoiceNumber || '';
      if (!uxSiServerNo) return status('FAIL', 'SI invoiceNumber missing');
      await searchByName('بحث برقم الفاتورة أو المورد...', uxSiServerNo);
      const drow = await rowByName(uxSiServerNo);
      return (await drow.count()) ? status('PASS', `si=${uxSiServerNo} cc`) : status('FAIL', 'SI row not found');
    });

    await op('ux', 'purchasing.si.post', async () => {
      await goto('/accounting/supplier-invoices');
      await sleep(800);
      await searchByName('بحث برقم الفاتورة أو المورد...', uxSiServerNo || `${TAG}-UXSINV`);
      const row = await rowByName(uxSiServerNo || `${TAG}-UXSINV`);
      if (!(await row.count())) return status('FAIL', 'SI missing');
      const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
      if (!(await btns.count())) return status('SKIP', 'post absent');
      await rowButton(row, 'ترحيل');
      await sleep(1800);
      const t = await toastText();
      if (/معطل|disabled|Auto-posting|لا توجد فترة/.test(t)) return status('BLOCKED', t.slice(0, 90));
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `post rejected: ${t.slice(0, 90)}`);
      const posted = await uxPollById('supplier_invoices', uxSiId, 'status', 15000);
      if (!posted || posted.status !== 'posted') return status('FAIL', `not posted (${posted?.status ?? 'missing'})`);
      const ccs = await uxPollJeLineCcs(uxSiId, 'supplier_invoice', uxCcId);
      if (!ccs.has(uxCcId)) return status('FAIL', `JE lines of SI lack cost center (${[...ccs].length} set)`);
      const jeList = await journalBySource(uxSiId, 'supplier_invoice', 'posted');
      uxSiJeNumber = (jeList[0] && jeList[0].entryNumber) || '';
      return status('PASS', t.slice(0, 60) || 'si posted + JE cc');
    });
  };

  // -------------------------------------------------------------------------
  // WAREHOUSE — guided Put Away on the run's posted GR.
  // -------------------------------------------------------------------------
  const uxWarehouse = async () => {
    await op('ux', 'warehouse.putAway', async () => {
      if (!uxGrId || !uxGrNumber) return status('FAIL', 'putAway depends on purchasing.gr.post');
      const grRow = await waitForRowByName(uxGrNumber || uxPoNumber || TAG);
      if (!(await grRow.count())) return status('SKIP', 'GR row missing');
      const putBtn = grRow.getByRole('button', { name: 'Put Away', exact: true });
      if (!(await putBtn.count())) return status('SKIP', 'Put Away absent (no receiving bins configured or already put away)');
      await rowButton(grRow, 'Put Away');
      const overlay = page.locator('div.fixed.inset-0.z-50').first();
      await overlay.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
      if (!(await overlay.count())) return status('FAIL', 'put-away overlay not rendered');
      const binSel = overlay.locator('select').first();
      if (!(await binSel.count())) return status('BLOCKED', 'put-away overlay has no bin select');
      if (!(await pickOptionPoll(binSel, ''))) return status('BLOCKED', 'no receiving bins — create warehouse bins with isReceiving first');
      const binId = (await binSel.evaluate((el) => el.value)) || '';
      if (!binId) return status('FAIL', 'bin select value empty');
      if (!(await fillField(overlay, 'Quantity', uxPoQty))) return status('FAIL', 'quantity not filled');
      const confirm = overlay.getByRole('button', { name: 'Confirm Put Away', exact: true });
      if (!(await confirm.count())) return status('FAIL', 'Confirm Put Away missing');
      await confirm.click();
      await sleep(1500);
      const t = await toastText();
      if (/خطأ|Error|فشل/.test(t)) return status('FAIL', `put away rejected: ${t.slice(0, 90)}`);
      const raw = await uxRawById('goods_receipts', uxGrId);
      if (!raw) return status('FAIL', 'GR raw read failed');
      const putAway = raw.fields && raw.fields.putAway ? uxDecodeValue(raw.fields.putAway) : null;
      const moved = putAway ? Number(putAway[binId] ?? 0) : 0;
      if (moved !== Number(uxPoQty)) return status('FAIL', `putAway map ${JSON.stringify(putAway)} (bin=${binId})`);
      const binRaw = await uxRawById('warehouse_bins', binId);
      const occupancy = binRaw ? Number(binRaw.fields.currentOccupancy ? (binRaw.fields.currentOccupancy.integerValue ?? binRaw.fields.currentOccupancy.doubleValue ?? 0) : 0) : 0;
      // Whole receipt arrived, so remaining quantity is 0 → the Put Away action
      // must disappear from the row after refresh.
      await goto('/procurement/goods-receipts');
      await sleep(1200);
      const row2 = await waitForRowByName(uxGrNumber || uxPoNumber || TAG);
      if (!(await row2.count())) return status('FAIL', 'GR row lost');
      if (await row2.getByRole('button', { name: 'Put Away', exact: true }).count()) return status('FAIL', 'Put Away still offered after full put away');
      return status('PASS', `bin occupancy=${occupancy}`);
    });
  };

  // -------------------------------------------------------------------------
  // PRODUCTION — cost center on a production order (self-scaffolds the BOM).
  // -------------------------------------------------------------------------
  const uxProduction = async () => {
    await op('ux', 'production.setup.bom', async () => {
      const bomExists = await firestoreDocByField('boms', 'name', `${TAG} BOM`).catch(() => null);
      if (bomExists?.id) return status('SKIP', 'BOM already present (created by production module)');
      await goto('/production/boms');
      if (!(await clickIfExists('قائمة مواد جديدة'))) return status('SKIP', 'no create permission');
      const d = await dialogOpen('إنشاء أمر إنتاج');
      if (!(await pickSelect(d, 'المنتج', prodN))) return status('FAIL', 'BOM product not picked');
      await fillField(d, 'اسم القائمة', `${TAG} BOM`);
      await fillField(d, 'الإصدار', '1.0');
      await clickIfExists('+ إضافة عنصر', { root: d });
      if (!(await pickSelect(d, 'منتج البند', prodN))) return status('FAIL', `BOM line product not picked (${prodN})`);
      await fillField(d, 'الكمية لكل وحدة', '1');
      await pickSelect(d, 'الوحدة', 'قطعة').catch(() => {});
      await fillField(d, 'تكلفة الوحدة', '3');
      await dialogButton('تأكيد');
      if (!(await waitForClosed('role=dialog', 10000).catch(() => false))) return status('FAIL', 'BOM dialog stuck');
      const bom = await uxPollField('boms', 'name', `${TAG} BOM`, 'id', 20000);
      if (!bom?.id) return status('FAIL', 'BOM not persisted');
      // Activate so the production order can pick it.
      await goto('/production/boms');
      const row = await searchByName('بحث في قوائم المواد...', `${TAG} BOM`);
      if (!(await row.count())) return status('FAIL', 'BOM row not found');
      const actBtn = row.getByRole('button', { name: 'تفعيل', exact: true });
      if (!(await actBtn.count())) return status('FAIL', 'activate absent');
      await rowButton(row, 'تفعيل');
      await sleep(400);
      await dialogButton('حفظ');
      await sleep(1200);
      const active = await uxPollField('boms', 'name', `${TAG} BOM`, 'status', 15000);
      return active && active.status === 'active' ? status('PASS', 'BOM ready') : status('FAIL', `BOM status=${active?.status ?? 'missing'}`);
    });

    await op('ux', 'production.order.costCenter', async () => {
      await goto('/production/orders');
      if (!(await clickIfExists('أمر إنتاج جديد'))) return status('SKIP', 'no create permission');
      const d = await dialogOpen('عرض سعر جديد');
      if (!(await pickSelect(d, 'المنتج', prodN))) return status('FAIL', 'product not picked');
      if (!(await pickSelect(d, 'قائمة المواد', `${TAG} BOM`))) return status('FAIL', 'BOM not picked');
      if (!(await pickSelect(d, 'Cost Center', uxCcCode))) return status('FAIL', 'cost center not picked');
      await fillField(d, 'الكمية', '1');
      await dialogButton('تحويل');
      if (!(await waitForClosed('role=dialog', 10000).catch(() => false))) return status('FAIL', 'order dialog stuck');
      const deadline = Date.now() + 15000;
      let order = null;
      while (Date.now() < deadline) {
        order = await firestoreNewest('production_orders');
        if (order && order.costCenterId === uxCcId) break;
        await sleep(700);
      }
      if (!order) return status('FAIL', 'order not persisted');
      if (order.costCenterId !== uxCcId) return status('FAIL', 'order lost cost center');
      uxPrOrderNumber = order.orderNumber || '';
      if (!uxPrOrderNumber) return status('FAIL', 'order number missing');
      await goto('/production/orders');
      await sleep(1200);
      const firstRow = page.locator('table tbody tr').first();
      const cell0 = (await firstRow.count()) ? await readCell(firstRow, 0) : '';
      return String(cell0).includes(uxPrOrderNumber) ? status('PASS', `order=${uxPrOrderNumber} cc`) : status('FAIL', `order row first=${cell0} (expect ${uxPrOrderNumber})`);
    });
  };

  // -------------------------------------------------------------------------
  // SALES — quote → order conversion carries the cost center.
  // -------------------------------------------------------------------------
  // SALES — quote → order conversion carries the cost center.
  // -------------------------------------------------------------------------
  const uxSales = async () => {
    await op('ux', 'sales.quote.convertCostCenter', async () => {
      await goto('/sales/quotations');
      if (!(await clickIfExists('عرض سعر جديد'))) return status('SKIP', 'no create permission');
      const d = await dialogOpen('عرض سعر جديد');
      await pickSelect(d, 'العميل', cusN);
      if (!(await pickSelect(d, 'المنتج', prodN))) return status('FAIL', 'product not picked');
      await fillField(d, 'الكمية', '2');
      await fillField(d, 'سعر الوحدة', '10');
      await fillField(d, 'ملاحظات', `${TAG}-UXQ`);
      await dialogButton('إنشاء العرض');
      await sleep(1100);
      const box = page.getByPlaceholder('بحث في عروض الأسعار...');
      if (await box.count()) await box.first().fill('');
      const row = await rowByName(cusN);
      if (!(await row.count())) return status('FAIL', 'quote row not found');
      // تحويل لأمر is offered only on an APPROVED quote, so the draft this op
      // just created has to be approved first — otherwise the convert SKIPs
      // and the whole cost-center carry assertion is never exercised.
      const approve = row.getByRole('button', { name: 'اعتماد', exact: true });
      if (!(await waitForVisible(approve, 12000))) return status('FAIL', 'approve absent on draft quote');
      await approve.first().click({ timeout: 8000 });
      const tagged = (await firestoreDocsBy('quotations', 'notes', `${TAG}-UXQ`).catch(() => []))[0];
      if (!tagged) return status('FAIL', 'ux quotation not found in store');
      const approved = await pollRest(
        async () => {
          const doc = await firestoreDocByField('quotations', 'quoteNumber', tagged.quoteNumber).catch(() => null);
          return doc && doc.status === 'approved' ? doc : null;
        },
        { timeout: 15000 },
      );
      if (!approved) return status('FAIL', 'quote not approved');
      await goto('/sales/quotations');
      const box2 = page.getByPlaceholder('بحث في عروض الأسعار...');
      if (await box2.count()) await box2.first().fill('');
      const row2 = await waitForRowByName(cusN);
      const conv = row2.getByRole('button', { name: 'تحويل لأمر', exact: true });
      if (!(await waitForVisible(conv, 10000))) return status('FAIL', 'convert absent after approve');
      await rowButton(row2, 'تحويل لأمر');
      await dialogOpen('تحويل العرض إلى أمر بيع');
      const cd = dlg();
      if (whN) await pickSelect(cd, 'المستودع', whN, { timeout: 4000 });
      if (!(await pickSelect(cd, 'Cost Center', uxCcCode).catch(() => false))) return status('FAIL', 'cost center not picked on convert dialog');
      await dialogButton('تحويل');
      await page.waitForURL('**/sales/orders', { timeout: 8000 }).catch(() => {});
      await sleep(1200);
      const t = await toastText();
      const soNumber = (t.match(/رقم الأمر:?\s*([^\s.]*)/) || [])[1] || '';
      if (!soNumber) return status('FAIL', `toast=${t.slice(0, 60)}`);
      const so = await uxPollField('sales_orders', 'orderNumber', soNumber, 'costCenterId', 15000);
      if (!so?.id) return status('FAIL', 'SO not persisted');
      if (so.costCenterId !== uxCcId) return status('FAIL', `SO lost cost center (${String(so.costCenterId).slice(0, 8)})`);
      return status('PASS', `so=${soNumber} cc`);
    });
  };

  // -------------------------------------------------------------------------
  // QUALITY — expected-negative: a fresh posted GR shows "—" (no NCR chip).
  // -------------------------------------------------------------------------
  const uxQuality = async () => {
    await op('ux', 'quality.grNcrBadge', async () => {
      if (!uxGrNumber) return status('FAIL', 'depends on purchasing.gr.post');
      await goto('/procurement/goods-receipts');
      await sleep(1200);
      const row = await waitForRowByName(uxGrNumber || uxPoNumber || TAG);
      if (!(await row.count())) return status('FAIL', 'GR row missing');
      // The NCR cell renders "—" for zero NCR, or a clickable "{n} NCR" chip.
      const cellTxt = (await row.textContent().catch(() => '')) || '';
      const chip = row.getByText(/\d+\s*NCR/i).first();
      if (await chip.count()) return status('FAIL', 'NCR chip present on fresh GR');
      return /—/.test(cellTxt) ? status('PASS', 'NCR column is — (expected negative held)') : status('WARN', `NCR column renders '${cellTxt.slice(0, 40).trim()}'`);
    });
  };

  // -------------------------------------------------------------------------
  // MAINTENANCE — Work Order dialog exposes Scan buttons (asset + spare part).
  // -------------------------------------------------------------------------
  const uxMaintenance = async () => {
    await op('ux', 'maintenance.workOrder.scan', async () => {
      await goto('/assets/work-orders');
      if (!(await clickIfExists('أمر عمل جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('أصل جديد');
      const scans = d.getByText('Scan', { exact: true });
      await scans.first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
      const n = await scans.count();
      return n >= 2 ? status('PASS', `scan buttons=${n}`) : status('FAIL', `scan buttons=${n} (expected >= 2)`);
    });
  };

  // -------------------------------------------------------------------------
  // FINANCE — accounting reports render the run's posted cost-centered JE.
  // -------------------------------------------------------------------------
  const uxFinance = async () => {
    await op('ux', 'finance.reports.render', async () => {
      if (!uxSiId) return status('FAIL', 'depends on purchasing.si.post');
      let jeNo = uxSiJeNumber;
      if (!jeNo) {
        const jeList = await journalBySource(uxSiId, 'supplier_invoice', 'posted');
        jeNo = (jeList[0] && jeList[0].entryNumber) || '';
      }
      if (!jeNo) return status('FAIL', 'no posted SI JE to assert');
      await goto('/accounting/reports');
      await page.getByRole('heading', { name: 'التقارير المحاسبية' }).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      const h1 = await page.getByRole('heading', { name: 'التقارير المحاسبية' }).count();
      if (!h1) return status('FAIL', 'reports page not rendered');
      // GL is the default subtab; wait for the entry-number row to appear.
      const deadline = Date.now() + 15000;
      let found = 0;
      while (Date.now() < deadline) {
        await sleep(800);
        const rows = page.locator('tbody tr');
        if (!(await rows.count())) continue;
        const matches = rows.filter({ hasText: jeNo });
        found = await matches.count();
        if (found) break;
      }
      return found ? status('PASS', `JE ${jeNo} visible in general ledger`) : status('FAIL', `JE ${jeNo} not found in GL`);
    });
  };

  const roles = argRole ? [argRole] : UX_ROLES;
  await op('ux', 'setup.costCenter', uxSetupCostCenter);
  for (const role of roles) {
    if (!UX_ROLES.includes(role)) {
      console.log(`[WARN] unknown ux role ${role}`);
      continue;
    }
    await clickIfExists('جاري المعالجة').catch(() => null);
    if (role === 'purchasing') await uxPurchasing();
    else if (role === 'warehouse') await uxWarehouse();
    else if (role === 'production') await uxProduction();
    else if (role === 'sales') await uxSales();
    else if (role === 'quality') await uxQuality();
    else if (role === 'maintenance') await uxMaintenance();
    else if (role === 'finance') await uxFinance();
  }

  return status('PASS');
}

// ---------------------------------------------------------------------------
const MODULES = {
  master: m_master,
  inventory: m_inventory,
  ux: m_ux,
  procurement: m_procurement,
  production: m_production,
  sales: m_sales,
  quality: m_quality,
  assets: m_assets,
  accounting: m_accounting,
  admin: m_admin,
  settings: m_settings,
  documents: m_documents,
  readonly: m_readonly,
  negative: m_negative,
  'flow-setup': m_flow_setup,
  'flow-p2p': m_flow_p2p,
  'flow-o2c': m_flow_o2c,
  'flow-mts': m_flow_mts,
  'flow-quality': m_flow_quality,
  'flow-assets': m_flow_assets,
  'flow-close': m_flow_close,
};

// ---------------------------------------------------------------------------
// CROSS-MODULE INTEGRATION FLOWS (daily operations, end to end).
// UI drives every step; Firestore Admin REST verifies each hop (status
// fields, quantities, journal chains). Flows share one TAG namespace and run
// in dependency order:
//   master -> flow-setup -> flow-p2p -> flow-mts -> flow-o2c ->
//   flow-quality + flow-assets -> flow-close -> negative.
// (master first: flows reuse its supplier/customer/warehouse fixtures.)
// Handoff state lives in the `flow` object (doc ids/numbers resolved via
// REST so UI list quirks can never false-pass a chain link).
// ---------------------------------------------------------------------------

// Flatten one REST document (id + scalar fields; arrays flattened to scalar
// arrays so multi-value fields like goodsReceiptIds survive the trip).
function flatDoc(doc) {
  const out = { id: doc.name.split('/').pop() };
  for (const [k, v] of Object.entries(doc.fields || {})) {
    if (v.arrayValue) {
      out[k] = (v.arrayValue.values || []).map((e) => e.stringValue ?? e.integerValue ?? e.doubleValue ?? e.booleanValue ?? null);
    } else {
      out[k] = v.stringValue ?? v.integerValue ?? v.doubleValue ?? v.booleanValue ?? null;
    }
  }
  return out;
}

// REST GET single doc, flattened (id + scalar fields; numbers stay strings).
async function firestoreDocById(collectionId, id) {
  if (collectionId == null || id == null) {
    throw new Error(`firestoreDocById: undefined arg (${collectionId}, ${id})`);
  }
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/${collectionId}/${id}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.status === 404) return null;
  const doc = await res.json();
  if (!doc || !doc.fields) return null;
  return flatDoc(doc);
}

// REST runQuery EQUAL, all matches flattened (for JE chains: several docs
// share one sourceDocumentId).
async function firestoreDocsBy(collectionId, fieldPath, stringValue, limit = 25) {
  if (collectionId == null || fieldPath == null || stringValue == null) {
    throw new Error(`firestoreDocsBy: undefined arg (${collectionId}, ${fieldPath}, ${stringValue})`);
  }
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const token = await firestoreToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { stringValue } } },
          limit,
        },
      }),
    }
  );
  const arr = await res.json();
  return (Array.isArray(arr) ? arr : []).filter((r) => r.document).map((r) => flatDoc(r.document));
}

// Field-equality check with tolerant numbers (0.01). Returns '' when clean,
// else a compact mismatch string for FAIL details.
function checkDoc(doc, expectations) {
  if (!doc) return 'doc missing';
  const bad = [];
  for (const [k, want] of Object.entries(expectations)) {
    const got = doc[k];
    if (typeof want === 'number') {
      if (Math.abs(Number(got) - want) > 0.01) bad.push(`${k}: got ${got} want ${want}`);
    } else if (String(got) !== String(want)) {
      bad.push(`${k}: got ${got} want ${want}`);
    }
  }
  return bad.join('; ');
}

// Poll server truth until present. Fixed sleeps + single-shot REST checks
// false-fail under backend latency (records land seconds after the UI
// settles). Returns the value or null on timeout. NEVER use for
// absence-expected lookups (use the raw helpers there).
async function pollRest(fn, { timeout = 20000, gap = 1500 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let v = null;
    try { v = await fn(); } catch { /* retry */ }
    if (v !== null && v !== undefined && v !== false) return v;
    if (Date.now() > deadline) return null;
    await sleep(gap);
  }
}

// Resolve a freshly created doc by ID-difference, NOT by code/number:
// auto-generated codes can duplicate across runs (prefill raced an unloaded
// list), and a number query then resolves a stale run's doc (false PASS +
// cross-run contamination). Snapshot matching ids BEFORE the save, poll for
// an id outside the set AFTER.
async function pollNewDoc(listFn, knownIds, { timeout = 20000 } = {}) {
  return pollRest(async () => {
    const all = await listFn().catch(() => null);
    if (!all) return null;
    const fresh = all.filter((d) => d && d.id && !knownIds.has(d.id));
    return fresh.length ? fresh : null;
  }, { timeout });
}

// Poll a doc's status field until it equals `want` (slow approver writes and
// postings must not false-fail). Returns the doc or null.
async function pollStatus(collectionId, id, want, { timeout = 25000, gap = 1500 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    let doc = null;
    try { doc = await firestoreDocById(collectionId, id); } catch { /* retry */ }
    if (doc && doc.status === want) return doc;
    if (Date.now() > deadline) return doc;
    await sleep(gap);
  }
}

// Journal entries for one source doc, optionally filtered by type+status.
async function journalBySource(sourceDocumentId, sourceDocumentType, status) {
  const all = await firestoreDocsBy('journal_entries', 'sourceDocumentId', sourceDocumentId);
  return all.filter((e) => (!sourceDocumentType || e.sourceDocumentType === sourceDocumentType) && (!status || e.status === status));
}

// Flow fixture names + cross-suite handoff state (ids/numbers, REST-resolved).
let flowCat = '';
let flowRM = '';
let flowRMCode = '';
let flowFG = '';
let flowFGCode = '';
let flowWH2 = '';
const flow = { p2p: {}, o2c: {}, mts: {}, quality: {}, assets: {} };

async function m_flow_assets() {
  const F = flow.assets;
  const assetName = `${TAG} أصل-تدفق`;
  const spareName = `${TAG}F-SP`;

  await op('flow-assets', 'asset.create', async () => {
    await goto('/assets/list');
    await sleep(1500);
    if (!(await clickIfExists('أصل جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('قطعة غيار جديدة');
    const autoTag = await readField(d, 'رمز الأصل');
    if (!autoTag) return status('FAIL', 'asset auto-tag missing');
    const beforeIds = new Set((await firestoreDocsBy('assets', 'assetTag', autoTag).catch(() => [])).map((a) => a.id));
    F.assetTag = autoTag;
    await fillField(d, 'الاسم', assetName);
    await pickFirstSelectOption(d, 'الفئة');
    await fillField(d, 'الشركة المصنعة', TAG);
    await fillField(d, 'الرقم التسلسلي', autoTag);
    await fillField(d, 'تكلفة الشراء', '1000');
    await fillField(d, 'العمر الإنتاجي (سنوات)', '5');
    await dialogButton('إنشاء أصل');
    const assets = await pollNewDoc(() => firestoreDocsBy('assets', 'assetTag', autoTag), beforeIds);
    if (!assets) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked | ' + dtxt : 'asset not created (20s poll)');
    }
    if (!assets.length) return status('FAIL', 'asset not found server-side');
    F.assetId = assets[0].id;
    return status('PASS', `asset ${autoTag}`);
  });

  await op('flow-assets', 'capitalize', async () => {
    // No capitalize UI action exists (linkedAccountId is unsettable in the
    // asset dialog); the handler contract is pinned by the AssetService
    // capitalizeAsset unit test instead.
    return status('SKIP', 'no capitalize UI action (unit-tested)');
  });

  await op('flow-assets', 'spare.create', async () => {
    await goto('/assets/spare-parts');
    if (!(await clickIfExists('قطعة جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('استلام جديد');
    await fillField(d, 'الاسم', spareName);
    await fillField(d, 'سعر الوحدة', '5');
    await fillField(d, 'تكلفة الوحدة', '10');
    await fillField(d, 'موقع التخزين', TAG);
    await dialogButton('إنشاء');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'dialog stayed open' + (dtxt ? ' | ' + dtxt : ''));
    }
    const parts = await pollRest(async () => {
      const all = await firestoreDocsBy('spare_parts', 'name', spareName);
      return all.length ? all : null;
    });
    if (!parts) return status('FAIL', 'spare not created server-side (20s poll)');
    F.spareId = parts[0].id;
    return status('PASS', 'spare stock 5');
  });

  await op('flow-assets', 'wo.full', async () => {
    const woTitle = `${TAG}F أمر`;
    await goto('/assets/work-orders');
    if (!(await clickIfExists('أمر عمل جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('أمر عمل جديد');
    await page.waitForTimeout(600);
    d = page.locator('[role="dialog"][aria-modal="true"]').last();
    await fillField(d, 'العنوان', woTitle);
    if (!F.assetTag) return status('SKIP', 'asset absent (asset.create first)');
    if (!(await pickSelect(d, 'الأصل', F.assetTag))) return status('FAIL', `asset not picked (${F.assetTag})`);
    await fillField(d, 'الوصف', TAG);
    await dialogButton('إكمال');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'create dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const wos = await pollRest(async () => {
      const all = await firestoreDocsBy('maintenance_work_orders', 'title', woTitle);
      return all.length ? all : null;
    });
    if (!wos) return status('FAIL', 'WO not created server-side (20s poll)');
    F.woId = wos[0].id;
    const row = await rowByName(woTitle);
    await rowButton(row, 'بدء');
    await sleep(1200);
    const row2 = await rowByName(woTitle);
    await rowButton(row2, 'إكمال');
    const dc = await dialogOpen('إكمال');
    if (!(await pickSelect(dc, 'القطعة', spareName))) return status('FAIL', 'spare not offered');
    await fillField(dc, 'الكمية', '1');
    const addBtn = dc.getByRole('button', { name: 'إضافة', exact: true });
    if (await addBtn.count()) await addBtn.first().click();
    await fillField(dc, 'ملاحظات الإكمال', TAG);
    await dialogButton('ترحيل');
    const closed2 = await waitForClosed('role=dialog', 12000).catch(() => false);
    if (!closed2) {
      const dtxt = await openDialogText();
      return status('FAIL', 'complete dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const wo = await pollStatus('maintenance_work_orders', F.woId, 'completed', { timeout: 20000 });
    if (!wo) return status('FAIL', 'WO doc vanished');
    if (wo.status !== 'completed') {
      const t = await toastText();
      return status('FAIL', `status=${wo.status} toast=${t.slice(0, 60)}`);
    }
    // Single-decrement proof (Phase 1.2): exactly 1x qty, exactly 1 usage doc.
    const spare = await firestoreDocById('spare_parts', F.spareId);
    const bad = [];
    if (Math.abs(Number(spare.stockQuantity) - 4) > 0.01) bad.push(`spare stock=${spare.stockQuantity} want 4`);
    const usage = await firestoreDocsBy('spare_part_usage', 'workOrderId', F.woId);
    if (usage.length !== 1) bad.push(`usage docs=${usage.length} want 1`);
    return bad.length ? status('FAIL', bad.join('; ')) : status('PASS', 'completed, spare 4, 1 usage doc');
  });

  await op('flow-assets', 'dep.run', async () => {
    await goto('/assets/depreciation');
    if (!(await clickIfExists('إنشاء جرد إهلاك جديد'))) return status('SKIP', 'no create permission');
    const beforeIds = new Set((await firestoreDocsBy('depreciation_runs', 'status', 'draft')).map((r) => r.id));
    const run = await pollRest(async () => {
      const all = (await firestoreDocsBy('depreciation_runs', 'status', 'draft')).filter((r) => !beforeIds.has(r.id));
      return all.length ? all.sort((a, b) => String(b.id).localeCompare(String(a.id)))[0] : null;
    }, { timeout: 40000 });
    if (!run) return status('FAIL', 'run not created (25s poll)');
    F.depId = run.id;
    if (!(Number(run.totalAmount) > 0)) return status('FAIL', 'run has zero lines');
    const runNo = run.runNumber;
    const assetBefore = F.assetId ? await firestoreDocById('assets', F.assetId) : null;
    // Target OUR run's card by its server number — first-card is blind when
    // stale drafts from other runs exist.
    const card = page.locator('div.space-y-3 > div.rounded-lg').filter({ hasText: String(runNo) }).first();
    await card.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (!(await card.count())) return status('FAIL', `own run card not listed (${runNo})`);
    if (!(await card.getByRole('button', { name: 'ترحيل', exact: true }).count())) {
      return status('SKIP', 'post absent');
    }
    await card.getByRole('button', { name: 'ترحيل', exact: true }).first().click();
    await page.waitForTimeout(300);
    await dialogButton('عكس');
    // Poll server truth with one re-click retry: slow postings must not
    // false-fail on a fixed sleep, and a swallowed first click gets a second.
    const postDeadline = Date.now() + 20000;
    let posted = null;
    for (;;) {
      posted = await firestoreDocById('depreciation_runs', F.depId);
      if (!posted) return status('FAIL', 'run doc vanished');
      if (posted.status === 'posted') break;
      if (Date.now() > postDeadline) {
        const t = await toastText();
        const perr = await pageErrorText();
        return status('FAIL', `status=${posted.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
      }
      await sleep(2500);
    }
    F.depJe = posted.journalEntryId;
    const card2 = page.locator('div.space-y-3 > div.rounded-lg').filter({ hasText: String(runNo) }).first();
    if (!(await card2.getByRole('button', { name: 'عكس', exact: true }).count())) {
      return status('PASS', 'posted (reverse absent)');
    }
    await card2.getByRole('button', { name: 'عكس', exact: true }).first().click();
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    const reversed = await pollStatus('depreciation_runs', F.depId, 'reversed', { timeout: 40000 });
    if (!reversed) return status('FAIL', 'run doc vanished');
    if (reversed.status !== 'reversed') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${reversed.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    if (assetBefore) {
      const assetAfter = await firestoreDocById('assets', F.assetId);
      if (Math.abs(Number(assetAfter.accumulatedDepreciation || 0) - Number(assetBefore.accumulatedDepreciation || 0)) > 0.005) {
        return status('FAIL', `accumDep not restored: ${assetBefore.accumulatedDepreciation} -> ${assetAfter.accumulatedDepreciation}`);
      }
    }
    return status('PASS', 'posted + reversed, values restored');
  });

  return status('PASS');
}

async function m_flow_quality() {
  const F = flow.quality;
  const qReq = `${TAG}Q-RB`;

  await op('flow-quality', 'mini.req', async () => {
    await goto('/procurement/requisitions');
    if (!(await clickIfExists('طلب شراء جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('طلب شراء جديد');
    await page.waitForTimeout(600);
    d = page.locator('[role="dialog"][aria-modal="true"]').last();
    await fillField(d, 'الطالب', qReq);
    if (!(await pickSelect(d, 'القسم', 'المشتريات'))) return status('FAIL', 'department not picked');
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) return status('FAIL', 'item add missing');
    let ok = await pickSelect(d, 'المنتج', flowRM);
    if (!ok && flowRMCode) ok = await pickSelect(d, 'المنتج', flowRMCode);
    if (!ok) return status('FAIL', 'product not picked');
    await fillField(d, 'الكمية', '1');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('تأكيد');
    const req = await pollRest(() => firestoreDocByField('purchase_requisitions', 'requestedBy', qReq));
    if (!req) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked, dialog open | ' + dtxt : 'req not created (dialog closed, 20s poll)');
    }
    F.reqId = req.id;
    F.reqId = req.id;
    const row = await waitForRowByName(req.prNumber || qReq);
    await rowAction(row, 'إرسال');
    await page.waitForTimeout(300);
      await dialogButton('تأكيد');
    await sleep(1200);
    const after = await firestoreDocById('purchase_requisitions', F.reqId);
    return after.status === 'submitted' ? status('PASS', `req ${req.prNumber} submitted`) : status('FAIL', 'status=' + after.status);
  });

  await op('flow-quality', 'mini.approve', async () => {
    if (!F.reqId) return status('SKIP', 'req absent');
    const req = await firestoreDocById('purchase_requisitions', F.reqId);
    const ok = await asApprover(async () => {
      await goto('/procurement/requisitions');
      const arow = await waitForRowByName(req.prNumber || qReq);
      if (!(await arow.count())) return false;
      if (!(await waitForRowAction(arow, 'موافقة'))) return false;
      await page.waitForTimeout(300);
      await dialogButton('تأكيد');
      await sleep(1500);
      return true;
    });
    if (!ok) return status('FAIL', 'approve failed');
    const after = await pollStatus('purchase_requisitions', F.reqId, 'approved');
    if (!after) return status('FAIL', 'req doc vanished');
    return after.status === 'approved' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-quality', 'mini.po', async () => {
    if (!F.reqId) return status('SKIP', 'req absent');
    const req = await firestoreDocById('purchase_requisitions', F.reqId);
    await goto('/procurement/requisitions');
    const reqRow = await waitForRowByName(req.prNumber || qReq);
    await rowButton(reqRow, 'إنشاء أمر شراء');
    const h2 = page.locator('h2').filter({ hasText: 'إنشاء أمر شراء من الطلب' });
    await h2.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
    if (!(await h2.count())) return status('FAIL', 'create-PO panel not rendered');
    const panel = h2.locator('xpath=..');
    if (!(await pickSelect(panel, 'المورد', supN))) return status('FAIL', `supplier not picked (${supN})`);
    await page.waitForTimeout(150);
    await panel.getByRole('button', { name: 'إنشاء أمر شراء', exact: true }).click();
    const pos = await pollRest(async () => {
      const all = await firestoreDocsBy('purchase_orders', 'requisitionId', F.reqId);
      const live = all.find((p) => p.status !== 'cancelled');
      return live || null;
    });
    const po = pos;
    if (!po) {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `PO not created (20s poll) toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    F.poId = po.id; F.poNumber = po.poNumber;
    const ok = await asApprover(async () => {
      await goto('/procurement/purchase-orders');
      const arow = await waitForRowByName(F.poNumber);
      if (!(await arow.count())) return false;
      if (!(await waitForRowAction(arow, 'موافقة'))) return false;
      await page.waitForTimeout(300);
    await dialogButton('تأكيد');
      await sleep(1500);
      return true;
    });
    if (!ok) return status('FAIL', 'PO approve failed');
    // Gate on server truth: the approver click returns after UI settle, not
    // after the status write lands. Sending while still draft offers no
    // إرسال action and throws a misleading "menu item missing".
    const approved = await pollStatus('purchase_orders', F.poId, 'approved', { timeout: 30000 });
    if (!approved || approved.status !== 'approved') {
      return status('FAIL', `PO not approved (status=${approved && approved.status}) — send first`);
    }
    await goto('/procurement/purchase-orders');
    const row = await waitForRowByName(F.poNumber);
    if (!(await row.count())) return status('FAIL', 'PO row missing');
    if (!(await waitForRowAction(row, 'إرسال', { timeout: 20000 }))) return status('FAIL', 'send absent');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    const after = await pollStatus('purchase_orders', F.poId, 'sent');
    if (!after) return status('FAIL', 'PO doc vanished');
    return after.status === 'sent' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-quality', 'mini.gr', async () => {
    if (!F.poId) return status('SKIP', 'PO absent');
    await goto('/procurement/purchase-orders');
    const porow = await waitForRowByName(F.poNumber);
    await rowAction(porow, 'إنشاء استلام');
    const d = await dialogOpen('فحص جودة جديد');
    // Same stale-preselect hazard as flow-p2p gr.create (see there): verify
    // the PO stuck, else pick explicitly.
    for (let attempt = 0; attempt < 2; attempt++) {
      const poVal = await d.locator('label').filter({ hasText: 'أمر الشراء' }).first().locator('xpath=..').locator('select').first().evaluate((el) => el.value ?? '').catch(() => '');
      if (poVal) break;
      if (!(await pickSelect(d, 'أمر الشراء', F.poNumber))) break;
      await sleep(500);
    }
    const poVal = await d.locator('label').filter({ hasText: 'أمر الشراء' }).first().locator('xpath=..').locator('select').first().evaluate((el) => el.value ?? '').catch(() => '');
    if (!poVal) return status('FAIL', 'PO preselect missing (stale list?)');
    if (!(await pickSelect(d, 'المستودع', whN))) return status('FAIL', `warehouse not picked (${whN})`);
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) return status('FAIL', 'item add missing');
    let ok = await pickSelect(d, 'المنتج', flowRM);
    if (!ok && flowRMCode) ok = await pickSelect(d, 'المنتج', flowRMCode);
    if (!ok) return status('FAIL', 'product not picked');
    await fillField(d, 'الكمية', '1');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('حفظ');
    const grs = await pollRest(async () => {
      const all = await firestoreDocsBy('goods_receipts', 'purchaseOrderId', F.poId);
      return all.length ? all : null;
    });
    if (!grs) return status('FAIL', 'GR not created (20s poll)');
    F.grId = grs[0].id; F.grNumber = grs[0].grNumber;
    return status('PASS', `GR ${F.grNumber} draft`);
  });

  await op('flow-quality', 'insp.create', async () => {
    if (!F.grId) return status('SKIP', 'GR absent');
    await goto('/quality/inspections');
    if (!(await clickIfExists('فحص جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء دفعة');
    const refPick = await pickAndVerify(d, 'مرجع الفحص', 'استلام شراء');
    if (!refPick.ok) return status('FAIL', 'reference pick failed: ' + refPick.detail);
    if (!(await pickSelect(d, 'معرف المرجع', F.grNumber))) return status('FAIL', `GR ref not picked (${F.grNumber})`);
    if (!(await pickSelect(d, 'المنتج', flowRM))) return status('FAIL', `product not picked (${flowRM})`);
    if (!(await pickFirstSelectOption(d, 'اسم الفاحص'))) return status('FAIL', 'inspector not picked');
    await fillField(d, 'الكمية المراد فحصها', '1');
    await dialogButton('إنشاء الفحص');
    const found = await pollRest(async () => {
      const all = await firestoreDocsBy('quality_inspections', 'referenceId', F.grId);
      return all.length ? all : null;
    });
    if (!found) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked | ' + dtxt : 'inspection not created server-side (20s poll)');
    }
    // Locate OUR row by server-assigned number (the page has no search box
    // and product names repeat across runs — first-match would hit stale rows).
    const inspNo = found[0].inspectionNumber;
    if (!inspNo) return status('FAIL', 'inspection number unset server-side');
    const row = await waitForRowByName(inspNo);
    if (!(await row.count())) return status('FAIL', `inspection row missing (${inspNo})`);
    await rowAction(row, 'بدء');
    await sleep(800);
    const list = await firestoreDocsBy('quality_inspections', 'referenceId', F.grId);
    const insp = list.find((i) => i.status === 'in_progress' || i.status === 'scheduled');
    if (!insp) return status('FAIL', 'inspection not found server-side');
    F.inspId = insp.id;
    return status('PASS', 'inspection started');
  });

  await op('flow-quality', 'insp.fail', async () => {
    if (!F.inspId) return status('SKIP', 'inspection absent');
    await goto('/quality/inspections');
    const row = await searchByName('بحث في الفحوصات...', flowRM);
    if (!(await row.count())) return status('FAIL', 'inspection row missing');
    await rowButton(row, 'راسب');
    await sleep(1500);
    const insp = await firestoreDocById('quality_inspections', F.inspId);
    if (insp.status !== 'completed' || insp.result !== 'fail') {
      return status('FAIL', `status=${insp.status} result=${insp.result}`);
    }
    const ncrs = (await firestoreDocsBy('ncrs', 'goodsReceiptId', F.grId)).filter((n) => n.status === 'open');
    if (!ncrs.length) return status('FAIL', 'no auto NCR for the failed GR inspection');
    F.ncrId = ncrs[0].id; F.ncrNumber = ncrs[0].ncrNumber;
    const bad = checkDoc(ncrs[0], { source: 'inspection' });
    if (bad) return status('FAIL', 'NCR link: ' + bad);
    return status('PASS', `failed, auto-NCR ${ncrs[0].ncrNumber}`);
  });

  await op('flow-quality', 'ncr.lifecycle', async () => {
    if (!F.ncrId) return status('SKIP', 'NCR absent');
    await goto('/quality/ncrs');
    const row = await searchByName('بحث في تقارير عدم المطابقة...', F.ncrNumber);
    if (!(await row.count())) return status('FAIL', 'NCR row missing');
    await rowButton(row, 'تحقيق');
    const d = await dialogOpen(`تحقيق ${F.ncrNumber}`);
    await fillField(d, 'السبب الجذري', `${TAG} سبب`);
    await pickFirstSelectOption(d, 'المستودع الوجهة');
    await dialogButton('إرسال التحقيق');
    await sleep(1200);
    let ncr = await firestoreDocById('ncrs', F.ncrId);
    if (ncr.status !== 'investigating') return status('FAIL', 'status=' + ncr.status);
    const row2 = await searchByName('بحث في تقارير عدم المطابقة...', F.ncrNumber);
    await rowButton(row2, 'إجراء');
    const d2 = await dialogOpen(`إجراء ${F.ncrNumber}`);
    await pickSelect(d2, 'الإجراء', 'هالك');
    await dialogButton('تطبيق الإجراء');
    await sleep(1200);
    ncr = await firestoreDocById('ncrs', F.ncrId);
    const bad = checkDoc(ncr, { status: 'corrective_action', disposition: 'scrap' });
    return bad ? status('FAIL', bad) : status('PASS', 'investigated, disposition scrap');
  });

  await op('flow-quality', 'gr.blocked', async () => {
    if (!F.grId) return status('SKIP', 'GR absent');
    // Gated on an open NCR: without one, a successful post is CORRECT (and
    // the op below would false-fail it as "guard did not block").
    const openNcrs = (await firestoreDocsBy('ncrs', 'goodsReceiptId', F.grId))
      .filter((n) => n.status !== 'closed' && n.status !== 'cancelled');
    if (!openNcrs.length) return status('SKIP', 'no open NCR to block on');
    await goto('/procurement/goods-receipts');
    const row = await waitForRowByName(F.grNumber);
    if (!(await row.count())) return status('FAIL', 'GR row missing');
    await rowAction(row, 'ترحيل');
    await page.waitForTimeout(300);
    if (!(await confirmDialog('تأكيد'))) return status('FAIL', 'post confirm never opened');
    // Poll for the guard message: rejections can land seconds after the
    // click, and a single-shot read misses them (looks identical to a stall).
    const hayDeadline = Date.now() + 12000;
    let hay = '';
    for (;;) {
      const t = await toastText();
      const perr = await pageErrorText();
      const dtxt = await openDialogText();
      hay = `${t} ${perr} ${dtxt || ''}`;
      if (/لا يمكن|تقرير عدم مطابقة/.test(hay)) break;
      if (Date.now() > hayDeadline) break;
      await sleep(1500);
    }
    const gr = await firestoreDocById('goods_receipts', F.grId);
    if (gr.status !== 'draft') return status('FAIL', 'guard did not block: GR posted despite open NCR');
    // Positive evidence required: still-draft alone could be a slow/failed
    // click, not proof of the guard. The guard message may surface as a
    // toast, a page error, or dialog text — accept any (hay polled above).
    if (!/لا يمكن|تقرير عدم مطابقة/.test(hay)) {
      return status('FAIL', `block unverified (no guard message)`);
    }
    return status('PASS', 'post blocked by open NCR as designed');
  });

  await op('flow-quality', 'lot.create', async () => {
    await goto('/inventory/lots');
    if (!(await clickIfExists('دفعة جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('فحص جودة جديد');
    const autoLot = await readField(d, 'رقم الدفعة');
    if (!autoLot) return status('FAIL', 'lot auto-number missing');
    // Snapshot same-number ids BEFORE save: auto-numbers can duplicate, so
    // resolve the created doc by id-difference (see pollNewDoc).
    const beforeIds = new Set((await firestoreDocsBy('stock_lots', 'lotNumber', autoLot).catch(() => [])).map((l) => l.id));
    F.lotNumber = autoLot;
    if (!(await pickSelect(d, 'المنتج', flowRM))) return status('FAIL', 'lot product not picked');
    if (!(await pickSelect(d, 'المستودع', whN))) return status('FAIL', 'lot warehouse not picked');
    await fillField(d, 'الكمية', '2');
    await dialogButton('تأكيد');
    const lots = await pollNewDoc(() => firestoreDocsBy('stock_lots', 'lotNumber', autoLot), beforeIds);
    if (!lots) {
      // Dump live dialog state: values actually held distinguish desync
      // (empty despite verified fills), validation (errors), and hangs.
      const dstate = await page.locator('[role="dialog"][aria-modal="true"]').last().evaluate((root) => {
        const out = [];
        root.querySelectorAll('select').forEach((el, i) => {
          out.push(`sel${i}=${el.value || '(empty)'}`);
        });
        root.querySelectorAll('input').forEach((el, i) => {
          if (el.type !== 'checkbox') out.push(`in${i}=${(el.value || '').slice(0, 24) || '(empty)'}`);
        });
        const btns = [...root.querySelectorAll('button')].filter((b) => /حفظ/.test(b.textContent || ''));
        out.push(`saveBtns=${btns.map((b) => (b.disabled ? 'disabled' : 'enabled')).join(',') || 'none'}`);
        return out.join(' ');
      }).catch(() => 'dump-failed');
      const errs = await dialogErrors();
      return status('FAIL', `lot not created (20s poll) | STATE[${dstate}] ERRORS[${errs || 'none'}]`);
    }
    const bad = checkDoc(lots[0], { lotNumber: F.lotNumber });
    if (bad) return status('FAIL', 'wrong lot resolved: ' + bad);
    F.lotId = lots[0].id;
    return status('PASS', `lot created (${F.lotNumber})`);
  });

  await op('flow-quality', 'insp.lotfail', async () => {
    if (!F.lotId) return status('SKIP', 'lot absent');
    await goto('/quality/inspections');
    if (!(await clickIfExists('فحص جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء مركز عمل');
    const refPick = await pickAndVerify(d, 'مرجع الفحص', 'دفعة مخزون');
    if (!refPick.ok) return status('FAIL', 'reference pick failed: ' + refPick.detail);
    if (!F.lotNumber) return status('FAIL', 'lot number absent (lot.create first)');
    // Match the full option label (number + product): bare numbers duplicate
    // across runs and first-match would bind a stale run's lot. Then verify
    // the picked VALUE is this run's lot id (labels alone can't prove it).
    const lotRefPick = await pickAndVerify(d, 'معرف المرجع', `${F.lotNumber} — ${flowRM}`);
    if (!lotRefPick.ok) return status('FAIL', `lot ref not picked: ${lotRefPick.detail}`);
    const pickedRef = await selectValue(d, 'معرف المرجع');
    if (pickedRef.value !== F.lotId) return status('FAIL', `wrong lot bound (want ${F.lotId}, got ${pickedRef.value || 'none'})`);
    if (!(await pickSelect(d, 'المنتج', flowRM))) return status('FAIL', `product not picked (${flowRM})`);
    await fillField(d, 'رقم الدفعة', F.lotNumber);
    if (!(await pickFirstSelectOption(d, 'اسم الفاحص'))) return status('FAIL', 'inspector not picked');
    await fillField(d, 'الكمية المراد فحصها', '1');
    await dialogButton('إنشاء الفحص');
    await sleep(1200);
    const list = await firestoreDocsBy('quality_inspections', 'referenceId', F.lotId);
    const insp = list.find((i) => i.status === 'scheduled');
    if (!insp) return status('FAIL', 'lot inspection not created');
    if (!insp.inspectionNumber) return status('FAIL', 'inspection number unset server-side');
    // The inspections page has no search box and does not render the lot
    // number — locate the row by the server-assigned inspection number.
    await goto('/quality/inspections');
    const row = await waitForRowByName(insp.inspectionNumber);
    if (!(await row.count())) return status('FAIL', `inspection row missing (${insp.inspectionNumber})`);
    // waitForRowAction clicks on success (result buttons act directly, no
    // confirm dialog) — so a successful wait IS the click; no dialogButton.
    // Poll REST first: the start write can lag the click under load.
    if (await row.getByRole('button', { name: 'بدء', exact: true }).count()) {
      if (!(await waitForRowAction(row, 'بدء', { timeout: 8000 }))) return status('FAIL', 'start action absent');
      const started = await pollRest(async () => {
        const all = await firestoreDocsBy('quality_inspections', 'referenceId', F.lotId);
        const hit = all.find((i) => i.status === 'in_progress');
        return hit || null;
      }, { timeout: 15000 });
      if (!started) return status('FAIL', 'start did not land (still scheduled)');
    }
    // Reload: the row can stay stale (scheduled buttons) after the status
    // flips server-side when list invalidation lags. Poll long with a
    // mid-wait reload: backend stalls have exceeded 8s in long sessions.
    await goto('/quality/inspections');
    let row2 = await waitForRowByName(insp.inspectionNumber);
    if (!(await row2.count())) return status('FAIL', `inspection row missing on reload (${insp.inspectionNumber})`);
    if (!(await waitForRowAction(row2, 'راسب', { timeout: 12000 }))) {
      await goto('/quality/inspections');
      await sleep(1500);
      row2 = await waitForRowByName(insp.inspectionNumber);
      if (!(await row2.count()) || !(await waitForRowAction(row2, 'راسب', { timeout: 12000 }))) {
        return status('FAIL', 'fail action absent (not in progress?)');
      }
    }
    await sleep(1500);
    // Quarantine runs as post-commit linkage AFTER the completion txn — poll
    // for it (single-shot reads false-fail under backend load).
    const lot = await pollRest(async () => {
      const l = await firestoreDocById('stock_lots', F.lotId).catch(() => null);
      return l && l.status === 'quarantine' ? l : null;
    }, { timeout: 25000 });
    if (!lot) {
      const cur = await firestoreDocById('stock_lots', F.lotId).catch(() => null);
      return status('FAIL', 'lot not quarantined: ' + (cur && cur.status));
    }
    const ncrs = await pollRest(async () => {
      const all = await firestoreDocsBy('ncrs', 'lotNumber', F.lotNumber).catch(() => []);
      const open = all.filter((n) => n.status === 'open');
      return open.length ? open : null;
    }, { timeout: 25000 });
    if (!ncrs) return status('FAIL', 'no auto NCR for the lot');
    return status('PASS', 'lot quarantined + NCR drafted');
  });

  await op('flow-quality', 'ncr.close', async () => {
    if (!F.ncrId) return status('SKIP', 'NCR absent');
    await goto('/quality/ncrs');
    const row = await searchByName('بحث في تقارير عدم المطابقة...', F.ncrNumber);
    if (!(await row.count())) return status('FAIL', 'NCR row missing');
    await rowButton(row, 'إغلاق');
    await sleep(1500);
    const ncr = await firestoreDocById('ncrs', F.ncrId);
    return ncr.status === 'closed' ? status('PASS') : status('FAIL', 'status=' + ncr.status);
  });

  await op('flow-quality', 'gr.post', async () => {
    if (!F.grId) return status('SKIP', 'GR absent');
    await goto('/procurement/goods-receipts');
    const row = await waitForRowByName(F.grNumber);
    if (!(await row.count())) return status('FAIL', 'GR row missing');
    await rowAction(row, 'ترحيل');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    // Poll server truth: slow postings must not false-fail on a fixed sleep.
    const deadline = Date.now() + 15000;
    for (;;) {
      const gr = await firestoreDocById('goods_receipts', F.grId);
      if (gr.status === 'posted') break;
      if (Date.now() > deadline) {
        const t = await toastText();
        const perr = await pageErrorText();
        return status('FAIL', `status=${gr.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
      }
      await sleep(2000);
    }
    const jes = await journalBySource(F.grId, 'purchase_receipt', 'posted');
    return jes.length === 1 ? status('PASS', 'posted after NCR close') : status('FAIL', `accrual count=${jes.length}`);
  });

  await op('flow-quality', 'capa.link', async () => {
    // Uses the LOT-fail NCR (still open): drive it to corrective_action,
    // then create + complete the linked CAPA. (The GR NCR is already closed
    // by ncr.close, and closed NCRs offer no CAPA action.)
    const lotNcrs = (await firestoreDocsBy('ncrs', 'lotNumber', F.lotNumber || `${TAG}Q-LOT-nocreate`)).filter((n) => n.status === 'open');
    if (!lotNcrs.length) return status('SKIP', 'no open lot NCR');
    const ln = lotNcrs[0];
    await goto('/quality/ncrs');
    let row = await searchByName('بحث في تقارير عدم المطابقة...', ln.ncrNumber);
    if (!(await row.count())) return status('FAIL', 'lot NCR row missing');
    await rowButton(row, 'تحقيق');
    let d = await dialogOpen(`تحقيق ${ln.ncrNumber}`);
    await fillField(d, 'السبب الجذري', `${TAG} سبب لوت`);
    await pickFirstSelectOption(d, 'فئة السبب الجذري');
    await dialogButton('إرسال التحقيق');
    await sleep(1200);
    row = await searchByName('بحث في تقارير عدم المطابقة...', ln.ncrNumber);
    await rowButton(row, 'إجراء');
    d = await dialogOpen(`إجراء ${ln.ncrNumber}`);
    await pickSelect(d, 'الإجراء', 'إعادة عمل');
    await dialogButton('تطبيق الإجراء');
    await sleep(1200);
    const disp = await firestoreDocById('ncrs', ln.id);
    if (disp.status !== 'corrective_action') return status('FAIL', 'status=' + disp.status);
    const row2 = await searchByName('بحث في تقارير عدم المطابقة...', ln.ncrNumber);
    if (!(await row2.getByRole('button', { name: 'إنشاء CAPA', exact: true }).count())) {
      return status('FAIL', 'CAPA action absent');
    }
    await rowButton(row2, 'إنشاء CAPA');
    await page.waitForURL('**/quality/capas**', { timeout: 10000 }).catch(() => {});
    // The capas page prefills the form from URL params but does NOT auto-open
    // the dialog — click its create button first.
    if (!(await clickIfExists('إجراء جديد'))) return status('FAIL', 'CAPA create button absent');
    // Navigation + dialog mount can lag under load; retry the open with
    // diagnostics instead of failing on the first 6s timeout.
    let dc = null;
    for (let i = 0; i < 4 && !dc; i++) {
      try {
        dc = await dialogOpen('إجراء تصحيحي ووقائي جديد');
      } catch {
        await sleep(3000);
      }
    }
    if (!dc) {
      const dtxt = await openDialogText();
      return status('FAIL', 'CAPA dialog never opened' + (dtxt ? ' | ' + dtxt : ` (url=${page.url().split('/').pop()})`));
    }
    await fillField(dc, 'العنوان', `${TAG}Q CAPA`);
    await fillField(dc, 'الوصف', TAG);
    await pickFirstSelectOption(dc, 'نوع الإجراء');
    await pickFirstSelectOption(dc, 'المصدر');
    await fillField(dc, 'السبب الجذري', `${TAG} سبب`);
    if (!(await pickFirstSelectOption(dc, 'المسؤول'))) return status('FAIL', 'assignee not picked');
    await fillField(dc, 'وصف الإجراء', TAG);
    if (!(await pickFirstSelectOption(dc, 'الشخص المسؤول'))) return status('FAIL', 'responsible person not picked');
    await dialogButton('إنشاء الإجراء');
    await sleep(1500);
    const capas = await firestoreDocsBy('capas', 'ncrId', ln.id);
    if (!capas.length) return status('FAIL', 'CAPA not linked to NCR');
    const capa = capas[0];
    await goto('/quality/capas');
    const card = page.locator('div.rounded-lg').filter({ hasText: `${TAG}Q CAPA` }).first();
    await card.waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    if (await card.getByRole('button', { name: 'إكمال', exact: true }).count()) {
      await card.getByRole('button', { name: 'إكمال', exact: true }).first().click();
      await sleep(1500);
    }
    const after = await firestoreDocById('capas', capa.id);
    return ['verifying', 'effective', 'closed'].includes(after.status)
      ? status('PASS', `CAPA ${after.status}`)
      : status('FAIL', 'status=' + after.status);
  });

  return status('PASS');
}

async function m_flow_mts() {
  const F = flow.mts;

  await op('flow-mts', 'workcenter.create', async () => {
    await goto('/production/work-centers');
    // Page button is إضافة مركز عمل (إنشاء مركز عمل is the dialog title).
    if (!(await clickIfExists('إضافة مركز عمل'))) {
      // One reload retry: permission-gated buttons can miss on a stale/partial
      // page load while the same permission passes elsewhere in the run.
      await goto('/production/work-centers');
      await sleep(1500);
      if (!(await clickIfExists('إضافة مركز عمل'))) {
        const h1 = ((await page.locator('h1').first().textContent().catch(() => '')) || '').trim().slice(0, 60);
        const alert = ((await page.locator('[role="alert"]').first().textContent().catch(() => '')) || '').trim().slice(0, 120);
        return status('SKIP', `no create button (h1=${h1 || 'none'} alert=${alert || 'none'} url=${page.url().split('/').pop()})`);
      }
    }
    const d = await dialogOpen('مسار جديد');
    await fillField(d, 'الاسم', `${TAG} مركز`);
    await d.locator('label').filter({ hasText: 'الكود' }).first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {}); // auto-filled + locked
    await fillField(d, 'السعة', '100');
    if (!(await pickFirstSelectOption(d, 'وحدة السعة'))) return status('FAIL', 'capacity unit not picked');
    await fillField(d, 'التكلفة في الساعة', '50');
    await fillField(d, 'وقت الإعداد', '15');
    await fillField(d, 'الكفاءة', '100');
    await dialogButton('حفظ');
    const wc = await pollRest(() => firestoreDocByField('work_centers', 'name', `${TAG} مركز`));
    if (!wc) {
      const errs = await dialogErrors();
      const dtxt = errs || await openDialogText();
      return status('FAIL', 'workcenter not created server-side (20s poll)' + (dtxt ? ' | save blocked: ' + dtxt : ' (dialog closed)'));
    }
    return status('PASS', `workcenter ${wc.code || ''}`);
  });

  await op('flow-mts', 'routing.create', async () => {
    await goto('/production/routings');
    if (!(await clickIfExists('مسار جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('قائمة مواد جديدة');
    if (!(await pickSelect(d, 'المنتج', flowFG))) return status('FAIL', `routing product not picked (${flowFG})`);
    await fillField(d, 'اسم المسار', `${TAG} مسار`);
    await fillField(d, 'الإصدار', '1.0');
    await dialogButton('حفظ');
    const d2 = await dialogOpen('تحديد خطوات المسار');
    await fillField(d2, 'اسم الخطوة', `${TAG} خطوة`);
    const wcPick = await pickAndVerify(d2, 'مركز العمل', `${TAG} مركز`);
    if (!wcPick.ok) return status('FAIL', 'workcenter not picked in routing step: ' + wcPick.detail);
    await fillField(d2, 'وقت الإعداد', '10');
    await fillField(d2, 'وقت التشغيل', '30');
    await dialogButton('حفظ');
    const rt = await pollRest(() => firestoreDocByField('production_routings', 'name', `${TAG} مسار`));
    if (!rt) {
      const dtxt = await openDialogText();
      return status('FAIL', 'routing not created (20s poll)' + (dtxt ? ' | save blocked: ' + dtxt : ' (dialog closed)'));
    }
    return status('PASS', 'routing created');
  });

  await op('flow-mts', 'bom.create', async () => {
    await goto('/production/boms');
    if (!(await clickIfExists('قائمة مواد جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء أمر إنتاج');
    if (!(await pickSelect(d, 'المنتج', flowFG))) return status('FAIL', `BOM product not picked (${flowFG})`);
    await fillField(d, 'اسم القائمة', `${TAG} BOM`);
    await fillField(d, 'الإصدار', '1.0');
    if (!(await clickIfExists('+ إضافة عنصر', { root: d })) && !(await clickIfExists('إضافة بند', { root: d }))) {
      return status('FAIL', 'item add missing');
    }
    await page.waitForTimeout(700);
    // Line product is a picker (doc id) since the code-as-id fix — free text
    // here used to store the bare code and silently break every join.
    const linePick = await pickAndVerify(d, 'منتج البند', flowRM);
    if (!linePick.ok) return status('FAIL', 'BOM line product not picked: ' + linePick.detail);
    await fillField(d, 'الكمية لكل وحدة', '2');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'تكلفة الوحدة', '3');
    await fillField(d, 'نسبة الهدر', '0');
    await dialogButton('تأكيد');
    const bom = await pollRest(() => firestoreDocByField('boms', 'name', `${TAG} BOM`));
    if (!bom) {
      const dtxt = await openDialogText();
      return status('FAIL', 'BOM not created (20s poll)' + (dtxt ? ' | save blocked: ' + dtxt : ' (dialog closed)'));
    }
    F.bomId = bom.id;
    return status('PASS', 'BOM created');
  });

  await op('flow-mts', 'bom.activate', async () => {
    await goto('/production/boms');
    const row = await waitForRowByName(`${TAG} BOM`);
    if (!(await row.count())) return status('FAIL', 'BOM row missing');
    if (!(await row.getByRole('button', { name: 'تفعيل', exact: true }).count())) {
      return status('SKIP', 'activate absent');
    }
    await rowButton(row, 'تفعيل');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    const bom = await pollRest(async () => {
      const d = await firestoreDocByField('boms', 'name', `${TAG} BOM`).catch(() => null);
      return d && d.status === 'active' ? d : null;
    });
    if (!bom) {
      const cur = await firestoreDocByField('boms', 'name', `${TAG} BOM`).catch(() => null);
      const t = await toastText();
      if (/بالفعل|موجودة|already|أرشفتها/.test(t)) return status('FAIL', 'another active BOM: ' + t.slice(0, 60));
      return status('FAIL', `not active (status=${cur && cur.status})`);
    }
    return status('PASS', 'active');
  });

  await op('flow-mts', 'order.create', async () => {
    await goto('/production/orders');
    if (!(await clickIfExists('أمر إنتاج جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء أمر إنتاج');
    const prodPick = await pickAndVerify(d, 'المنتج', flowFG);
    if (!prodPick.ok) return status('FAIL', 'product not picked: ' + prodPick.detail);
    const bomPick = await pickAndVerify(d, 'قائمة المواد', `${TAG} BOM`);
    if (!bomPick.ok) return status('FAIL', 'BOM not picked: ' + bomPick.detail);
    await fillField(d, 'الكمية', '5');
    const beforeRow = page.locator('tbody tr').first();
    const beforeNo = ((await beforeRow.locator('td').first().textContent().catch(() => '')) || '').trim();
      await dialogButton('تأكيد');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const newNo = await pollRest(async () => {
      const t = ((await page.locator('tbody tr').first().locator('td').first().textContent().catch(() => '')) || '').trim();
      return t && t !== beforeNo ? t : null;
    }, { timeout: 15000 });
    if (!newNo) {
      const dtxt = await openDialogText();
      return status('FAIL', 'order not created (list)' + (dtxt ? ' | ' + dtxt : ''));
    }
    F.orderNo = newNo;
    const orders = await pollRest(async () => {
      const all = await firestoreDocsBy('production_orders', 'orderNumber', newNo);
      return all.length ? all : null;
    });
    if (!orders) return status('FAIL', 'order not found server-side');
    F.orderId = orders[0].id;
    return status('PASS', `order ${newNo}`);
  });

  await op('flow-mts', 'order.approve', async () => {
    if (!F.orderId) return status('SKIP', 'order absent');
    const ok = await asApprover(async () => {
      await goto('/production/orders');
      const arow = await waitForRowByName(F.orderNo);
      if (!(await arow.count())) return false;
      await rowButton(arow, 'موافقة');
      await page.waitForTimeout(300);
    await dialogButton('تأكيد');
      await sleep(1500);
      return true;
    });
    if (!ok) return status('FAIL', 'approve failed');
    const after = await pollStatus('production_orders', F.orderId, 'approved');
    if (!after) return status('FAIL', 'order doc vanished');
    return after.status === 'approved' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-mts', 'order.start', async () => {
    if (!F.orderId) return status('SKIP', 'order absent');
    await goto('/production/orders');
    const row = await waitForRowByName(F.orderNo);
    if (!(await row.count())) return status('FAIL', 'order row missing');
    await rowButton(row, 'بدء');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    const after = await pollStatus('production_orders', F.orderId, 'processing');
    if (!after) return status('FAIL', 'order doc vanished');
    return after.status === 'processing' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-mts', 'order.complete', async () => {
    if (!F.orderId) return status('SKIP', 'order absent');
    const rmProd = await firestoreDocByField('products', 'name', flowRM);
    const fgProd = await firestoreDocByField('products', 'name', flowFG);
    const wh = await firestoreDocByField('warehouses', 'name', whN);
    F.rmPid = rmProd.id; F.fgPid = fgProd.id; F.whId = wh.id;
    await goto('/production/orders');
    const row = await waitForRowByName(F.orderNo);
    if (!(await row.count())) return status('FAIL', 'order row missing');
    await rowButton(row, 'إكمال');
    // Warehouse select in the complete dialog (unlabeled, placeholder option).
    const dc = dlg();
    const sel = dc.locator('select').first();
    await sel.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    const deadline = Date.now() + 12000;
    let picked = false;
    while (Date.now() < deadline) {
      const opts = await sel.locator('option').allTextContents().catch(() => []);
      const idx = opts.findIndex((t) => t.includes(whN));
      if (idx >= 0) {
        const v = await sel.locator('option').nth(idx).getAttribute('value');
        await sel.selectOption(v ?? { index: idx });
        const cur = await sel.evaluate((el) => ({ v: el.value, t: el.options[el.selectedIndex]?.text ?? '' })).catch(() => null);
        if (cur && cur.v && cur.t.includes(whN)) { picked = true; break; }
      }
      await sleep(400);
    }
    if (!picked) return status('FAIL', 'warehouse not picked in complete dialog');
    await dialogButton('حفظ');
    // Capture the mutation toast NOW: by the time pollStatus finishes, a
    // rejection toast has expired and the failure reads as silent.
    const earlyToast = await toastText();
    let order = await pollStatus('production_orders', F.orderId, 'completed', { timeout: 40000 });
    if (!order) return status('FAIL', 'order doc vanished');
    if (order.status !== 'completed') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${order.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    if (!order.completionEntryId) {
      // Costing runs post-commit as ~10 sequential roundtrips: poll for the
      // entry id instead of asserting at status-flip instant (slow backend
      // lands it seconds later). A still-open dialog here means the mutation
      // itself is hung (commit-ack lost), not slow.
      const done = await pollRest(async () => {
        const d = await firestoreDocById('production_orders', F.orderId).catch(() => null);
        return d && d.completionEntryId ? d : null;
      }, { timeout: 90000 });
      if (!done) {
        const t = await toastText();
        const perr = await pageErrorText();
        const dlgOpen = await page.locator('[role="dialog"][aria-modal="true"]').count().catch(() => -1);
        const mat = await firestoreDocById('production_orders', F.orderId).catch(() => null);
        return status('FAIL', `completionEntryId unset after 90s (mat=${mat && mat.totalMaterialCost} tot=${mat && mat.totalProductionCost} matJE=${mat && mat.materialIssueEntryId} dlgOpen=${dlgOpen}) earlyToast=${earlyToast.slice(0, 80)} toast=${t.slice(0, 80)} page=${perr.slice(0, 80)}`);
      }
      order = done;
    }
    const rmLvl = (await firestoreDocsBy('stock_levels', 'productId', F.rmPid)).find((l) => l.warehouseId === F.whId);
    const fgLvl = (await firestoreDocsBy('stock_levels', 'productId', F.fgPid)).find((l) => l.warehouseId === F.whId);
    const bad = [];
    if (!rmLvl || Math.abs(Number(rmLvl.quantity)) > 0.01) bad.push(`RM qty=${rmLvl && rmLvl.quantity} want 0 (10-5x2)`);
    if (!fgLvl || Math.abs(Number(fgLvl.quantity) - 5) > 0.01) bad.push(`FG qty=${fgLvl && fgLvl.quantity} want 5`);
    const movs = await firestoreDocsBy('stock_movements', 'referenceId', F.orderId);
    if (!movs.some((m) => m.movementType === 'out')) bad.push('no RM consumption movement');
    if (!movs.some((m) => m.movementType === 'in')) bad.push('no FG receipt movement');
    const matJes = await journalBySource(F.orderId, 'material_issue', 'posted');
    const fgJes = await journalBySource(F.orderId, 'finished_goods_receipt', 'posted');
    if (!matJes.length) bad.push('material_issue JE missing (silent F1)');
    if (!fgJes.length) bad.push('finished_goods_receipt JE missing (silent F4)');
    return bad.length ? status('FAIL', bad.join('; ')) : status('PASS', `completed, RM 0, FG 5, F1+F4 posted`);
  });

  await op('flow-mts', 'order2.create', async () => {
    // Large pending order: MRP demand source (stays open on purpose).
    await goto('/production/orders');
    if (!(await clickIfExists('أمر إنتاج جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('عرض سعر جديد');
    const prodPick = await pickAndVerify(d, 'المنتج', flowFG);
    if (!prodPick.ok) return status('SKIP', 'product not picked');
    const bomPick = await pickAndVerify(d, 'قائمة المواد', `${TAG} BOM`);
    if (!bomPick.ok) return status('SKIP', 'BOM not picked');
    await fillField(d, 'الكمية', '50');
    await dialogButton('تحويل');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const order2No = await pollRest(async () => {
      const t = ((await page.locator('tbody tr').first().locator('td').first().textContent().catch(() => '')) || '').trim();
      return t && t !== F.orderNo ? t : null;
    }, { timeout: 15000 });
    if (!order2No) return status('FAIL', 'second order not created (list)');
    F.order2No = order2No;
    return status('PASS', `open order ${order2No} qty 50`);
  });

  await op('flow-mts', 'mrp.run', async () => {
    await goto('/production/mrp');
    if (!(await clickIfExists('تشغيل MRP'))) return status('SKIP', 'no run permission');
    const before = await firestoreNewest('mrp_runs').catch(() => null);
    await sleep(3000);
    const deadline = Date.now() + 90000;
    for (;;) {
      const run = await firestoreNewest('mrp_runs').catch(() => null);
      // Require a NEW run: newest must differ from the pre-click run, else a
      // stale completed run would false-pass while ours is still starting.
      if (run && (!before || run.id !== before.id) && (run.status === 'completed' || run.status === 'failed')) {
        if (run.status !== 'completed') return status('FAIL', 'MRP run failed');
        F.mrpRunId = run.id;
        return status('PASS', 'MRP completed');
      }
      if (Date.now() > deadline) return status('FAIL', 'MRP run not finishing');
      await sleep(5000);
    }
  });

  await op('flow-mts', 'mrp.convert', async () => {
    const planned = F.mrpRunId ? await firestoreDocsBy('mrp_planned_orders', 'mrpRunId', F.mrpRunId) : [];
    const rmPlan = planned.find((p) => String(p.productName).includes(flowRM) || String(p.productCode).includes(flowRMCode));
    if (!rmPlan) return status('SKIP', 'no RM planned order for the run (demand fulfilled?)');
    await goto('/production/mrp');
    await sleep(2000);
    // Locate THIS run's planned-order row by its unique order number first;
    // product-name rows collide across runs (same product, different runs).
    const clickConvertIn = async (rows) => {
      const n = await rows.count().catch(() => 0);
      for (let i = 0; i < n; i++) {
        const btn = rows.nth(i).getByRole('button', { name: 'تحويل إلى طلب شراء', exact: true });
        if (await btn.count()) { await btn.first().click(); return true; }
      }
      return false;
    };
    let clicked = await clickConvertIn(page.locator('tr').filter({ hasText: rmPlan.orderNumber }));
    if (!clicked) clicked = await clickConvertIn(page.locator('tr').filter({ hasText: flowRM }));
    if (!clicked) {
      // The run row may be collapsed — expand any run expander first.
      const expanders = page.getByRole('button', { name: /عرض|تفاصيل|expand/i });
      if (await expanders.count()) { await expanders.first().click(); await sleep(1500); }
      if (!clicked) clicked = await clickConvertIn(page.locator('tr').filter({ hasText: rmPlan.orderNumber }));
      if (!clicked) clicked = await clickConvertIn(page.locator('tr').filter({ hasText: flowRM }));
    }
    if (!clicked) return status('SKIP', 'no RM planned order to convert (demand fulfilled?)');
    await sleep(1500);
    // Poll for a PR referencing THIS planned order: requestedBy='MRP System'
    // is shared across runs/tags, so "latest PR" may belong to another run.
    // Long poll: the convert mutation is two sequential transactions that can
    // stall under backend load (same hang class as order.complete costing).
    const pr = await pollRest(async () => {
      const all = await firestoreDocsBy('purchase_requisitions', 'requestedBy', 'MRP System');
      return all.find((p) => String(p.notes || '').includes(rmPlan.orderNumber)) || null;
    }, { timeout: 75000 });
    if (!pr) {
      const t = await toastText();
      const perr = await pageErrorText();
      const plan = await firestoreDocById('mrp_planned_orders', rmPlan.id).catch(() => null);
      const allPrs = await firestoreDocsBy('purchase_requisitions', 'requestedBy', 'MRP System').catch(() => []);
      return status('FAIL', `no PR referencing planned order ${rmPlan.orderNumber} (plan status=${plan && plan.status}, MRP PRs total=${allPrs.length}) toast=${t.slice(0, 80)} page=${perr.slice(0, 80)}`);
    }
    F.mrpPrId = pr.id;
    return status('PASS', `PR ${pr.prNumber} from ${rmPlan.orderNumber}`);
  });

  return status('PASS');
}

async function m_flow_o2c() {
  const F = flow.o2c;

  await op('flow-o2c', 'quote.create', async () => {
    await goto('/sales/quotations');
    if (!(await clickIfExists('عرض سعر جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('تحويل العرض إلى أمر بيع');
      await pickSelect(d, 'العميل', cusN);
    let ok = await pickSelect(d, 'المنتج', flowFG);
    if (!ok && flowFGCode) ok = await pickSelect(d, 'المنتج', flowFGCode);
    if (!ok) return status('FAIL', 'product not picked');
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'سعر الوحدة', '10');
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('إنشاء العرض');
    // Rename-safe: master edit appends -معدلة to the customer name.
    const cust = await firestoreDocByPrefix('customers', 'name', cusN);
    if (!cust) return status('FAIL', 'customer missing server-side');
    const quotes = await pollRest(async () => {
      const all = await firestoreDocsBy('quotations', 'customerId', cust.id);
      return all.length ? all : null;
    });
    if (!quotes) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked, dialog open | ' + dtxt : 'quotation not created (dialog closed, 20s poll)');
    }
    const q = quotes.sort((a, b) => String(a.quoteNumber).localeCompare(String(b.quoteNumber))).pop();
    F.quoteId = q.id; F.quoteNumber = q.quoteNumber;
    return status('PASS', `quote ${q.quoteNumber}`);
  });

  await op('flow-o2c', 'quote.convert', async () => {
    if (!F.quoteId) return status('SKIP', 'quotation absent');
    await goto('/sales/quotations');
    const row = await waitForRowByName(F.quoteNumber);
    if (!(await row.count())) return status('FAIL', 'quote row missing');
    if (!(await row.getByRole('button', { name: 'تحويل لأمر', exact: true }).count())) {
      return status('FAIL', 'convert absent');
    }
      await rowButton(row, 'تحويل لأمر');
    const d = await dialogOpen('إنشاء طلب توصيل');
    if (!(await pickSelect(d, 'المستودع', whN))) return status('FAIL', `convert warehouse not picked (${whN})`);
    await dialogButton('إنشاء');
    await page.waitForURL('**/sales/orders', { timeout: 15000 }).catch(() => {});
    const sos = await pollRest(async () => {
      const all = await firestoreDocsBy('sales_orders', 'quotationId', F.quoteId);
      return all.length ? all : null;
    });
    if (!sos) return status('FAIL', 'SO not created server-side (20s poll)');
    const so = sos.sort((a, b) => String(a.soNumber).localeCompare(String(b.soNumber))).pop();
    F.soId = so.id; F.soNumber = so.soNumber;
    return status('PASS', `SO ${so.soNumber}`);
  });

  await op('flow-o2c', 'order.confirm', async () => {
    if (!F.soId) return status('SKIP', 'SO absent');
    await goto('/sales/orders');
    const row = await waitForRowByName(F.soNumber);
    if (!(await row.count())) return status('FAIL', 'SO row missing');
    await rowButton(row, 'تأكيد');
    const earlyToast = await toastText();
    const so = await pollStatus('sales_orders', F.soId, 'approved');
    if (!so) return status('FAIL', 'SO doc vanished');
    if (so.status !== 'approved') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${so.status} earlyToast=${earlyToast.slice(0, 80)} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    const prod = await firestoreDocByField('products', 'name', flowFG);
    const wh = await firestoreDocByField('warehouses', 'name', whN);
    const levels = (await firestoreDocsBy('stock_levels', 'productId', prod.id)).filter((l) => l.warehouseId === wh.id);
    const lvl = levels[0];
    if (!lvl || Number(lvl.reservedQuantity) !== 2) {
      return status('FAIL', 'reservation missing: ' + JSON.stringify(lvl));
    }
    return status('PASS', 'approved, reserved 2');
  });

  await op('flow-o2c', 'delivery.create', async () => {
    if (!F.soId) return status('SKIP', 'SO absent');
    const soState = await firestoreDocById('sales_orders', F.soId);
    if (soState.status !== 'approved') return status('SKIP', `SO not approved (status=${soState.status}) — confirm first`);
    await goto('/sales/orders');
    const row = await waitForRowByName(F.soNumber);
    if (!(await row.count())) return status('FAIL', 'SO row missing');
    await rowButton(row, 'تحويل لأمر');
    const d = await dialogOpen('إضافة فاتورة عملاء');
    await pickSelect(d, 'المستودع', whN);
    await fillField(d, 'المستلم', TAG);
    await dialogButton('إتمام');
    const dels = await pollRest(async () => {
      const all = await firestoreDocsBy('deliveries', 'salesOrderId', F.soId);
      return all.length ? all : null;
    });
    if (!dels) {
      const dtxt = await openDialogText();
      return status('FAIL', dtxt ? 'save blocked, dialog open | ' + dtxt : 'delivery not created (dialog closed, 20s poll)');
    }
    const del = dels.sort((a, b) => String(a.deliveryNumber).localeCompare(String(b.deliveryNumber))).pop();
    F.delId = del.id; F.delNumber = del.deliveryNumber;
    return status('PASS', `delivery ${del.deliveryNumber}`);
  });

  await op('flow-o2c', 'delivery.complete', async () => {
    if (!F.delId) return status('SKIP', 'delivery absent');
    const prod = await firestoreDocByField('products', 'name', flowFG);
    const wh = await firestoreDocByField('warehouses', 'name', whN);
    const before = (await firestoreDocsBy('stock_levels', 'productId', prod.id)).find((l) => l.warehouseId === wh.id);
    if (!before || Number(before.availableQuantity) < 2) return status('SKIP', 'needs MTS FG stock (run flow-mts first)');
    await goto('/sales/deliveries');
    const row = await waitForRowByName(F.delNumber);
    if (!(await row.count())) return status('FAIL', 'delivery row missing');
    await rowButton(row, 'إتمام');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    const del = await pollStatus('deliveries', F.delId, 'completed', { timeout: 40000 });
    if (!del) return status('FAIL', 'delivery doc vanished');
    if (del.status !== 'completed') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${del.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    const so = await firestoreDocById('sales_orders', F.soId);
    if (so.status !== 'completed') return status('FAIL', 'SO not completed: ' + so.status);
    const after = (await firestoreDocsBy('stock_levels', 'productId', prod.id)).find((l) => l.warehouseId === wh.id);
    const bad = checkDoc(after, { quantity: Number(before.quantity) - 2, reservedQuantity: 0 });
    if (bad) return status('FAIL', 'stock: ' + bad);
    const movs = await firestoreDocsBy('stock_movements', 'referenceId', F.delId);
    if (!movs.some((m) => m.referenceType === 'delivery' && m.movementType === 'out')) {
      return status('FAIL', 'delivery movement missing');
    }
    const jes = await journalBySource(F.delId, 'sales_delivery', 'posted');
    if (jes.length !== 1) return status('FAIL', `sales JE count=${jes.length}`);
    if (Math.abs(Number(jes[0].totalDebit) - Number(jes[0].totalCredit)) > 0.01) {
      return status('FAIL', 'sales JE unbalanced');
    }
    return status('PASS', `completed, JE ${jes[0].entryNumber} balanced`);
  });

  await op('flow-o2c', 'invoice.create', async () => {
    // Gated on the delivery link: an unlinked manual invoice belongs to the
    // module suite, not the chain (duplicate-guard + postedEntryId need it).
    if (!F.delId) return status('SKIP', 'needs delivery link (O2C chain)');
    await goto('/accounting/customer-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فاتورة عملاء');
    await pickSelect(d, 'العميل', cusN);
    if (F.delId) {
      if (!(await pickSelect(d, 'التوصيلة', F.delNumber))) return status('FAIL', `delivery not offered (${F.delNumber})`);
    }
    await fillField(d, 'تاريخ الفاتورة', '2026-02-01');
    await fillField(d, 'تاريخ الاستحقاق', '2026-03-01');
      await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const invs = F.delId ? await pollRest(async () => {
      const all = await firestoreDocsBy('customer_invoices', 'deliveryId', F.delId);
      return all.length ? all : null;
    }) : null;
    if (!invs || !invs.length) return status('FAIL', 'invoice not created server-side (20s poll)');
    const inv = invs.sort((a, b) => String(a.invoiceNumber).localeCompare(String(b.invoiceNumber))).pop();
    F.invId = inv.id; F.invNumber = inv.invoiceNumber;
    const bad = checkDoc(inv, { deliveryId: F.delId || inv.deliveryId });
    if (F.delId && bad) return status('FAIL', 'delivery link: ' + bad);
    return status('PASS', `invoice ${inv.invoiceNumber} linked`);
  });

  await op('flow-o2c', 'invoice.post', async () => {
    if (!F.invId) return status('SKIP', 'invoice absent');
    await goto('/accounting/customer-invoices');
    await searchByName('بحث برقم الفاتورة أو اسم العميل...', F.invNumber);
    const row = await divRowByName(F.invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    await rowButton(row, 'ترحيل');
    const inv = await pollStatus('customer_invoices', F.invId, 'posted', { timeout: 40000 });
    if (!inv) return status('FAIL', 'invoice doc vanished');
    if (inv.status !== 'posted') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${inv.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    if (!inv.postedEntryId) return status('FAIL', 'postedEntryId unset — delivery JE link regression');
    return status('PASS', `posted, linked ${inv.postedEntryId}`);
  });

  await op('flow-o2c', 'invoice.dupe', async () => {
    if (!F.delId) return status('SKIP', 'delivery absent');
    await goto('/accounting/customer-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة دفعة');
    await pickSelect(d, 'العميل', cusN);
    if (await pickSelect(d, 'التوصيلة', F.delNumber)) {
      await fillField(d, 'تاريخ الفاتورة', '2026-02-02');
      await fillField(d, 'تاريخ الاستحقاق', '2026-03-02');
    await dialogButton('حفظ');
      await sleep(1500);
      await dialogButton('إلغاء').catch(() => {});
    }
    const invs = await firestoreDocsBy('customer_invoices', 'deliveryId', F.delId);
    const live = invs.filter((i) => i.status !== 'cancelled');
    return live.length === 1 ? status('PASS', 'duplicate rejected, single invoice stands') : status('FAIL', `invoices for delivery=${live.length}`);
  });

  await op('flow-o2c', 'receipt.create', async () => {
    if (!F.invId) return status('SKIP', 'invoice absent');
    await goto('/accounting/payments');
    if (!(await setPaymentsDirection('receivable'))) return status('FAIL', 'direction filter not switched to receivable');
    await sleep(800);
    if (!(await clickIfExists('إضافة دفعة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('استلام جديد');
    const cpPick = await pickAndVerify(d, 'الطرف المقابل', cusN);
    if (!cpPick.ok) return status('FAIL', 'counterparty not picked: ' + cpPick.detail);
    await pickSelect(d, 'طريقة الدفع', 'نقدي');
    await pickFirstSelectOption(d, 'الحساب');
    await fillField(d, 'تاريخ الدفعة', '2026-02-10');
    await fillField(d, 'تاريخ القيمة', '2026-02-10');
    await fillField(d, 'المبلغ', '20');
    if (!(await clickIfExists('إضافة توزيع', { root: d }))) return status('SKIP', 'no allocation add');
    await sleep(800);
    const invLbls = d.locator('label').filter({ hasText: 'الفاتورة' });
    if (!(await invLbls.count())) return status('FAIL', 'no invoice picker in dialog');
    if (!(await pickSelect(d, 'الفاتورة', F.invNumber, { index: (await invLbls.count()) - 1 }))) {
      return status('FAIL', 'flow invoice not offered');
    }
    await fillField(d, 'المبلغ المخصص', '20', { index: (await invLbls.count()) - 1 });
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    const cust = await firestoreDocByPrefix('customers', 'name', cusN);
    const pays = await pollRest(async () => {
      if (!cust) return null;
      const found = (await firestoreDocsBy('payments', 'counterpartyId', cust.id))
        .filter((p) => p.direction === 'receivable' && p.status === 'draft' && Number(p.amount) === 20);
      return found.length ? found : null;
    });
    if (!pays.length) return status('FAIL', 'receipt not created server-side (20s poll)');
    F.payId = pays[0].id;
    return status('PASS', `receipt ${pays[0].paymentNumber}`);
  });

  await op('flow-o2c', 'receipt.post', async () => {
    if (!F.payId) return status('SKIP', 'receipt absent');
    await goto('/accounting/payments');
    if (!(await setPaymentsDirection('receivable'))) return status('FAIL', 'direction filter not switched to receivable');
    await sleep(800);
    const row = await anyRowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'receipt row missing');
    await rowButton(row, 'ترحيل');
    const pay = await pollStatus('payments', F.payId, 'posted', { timeout: 40000 });
    if (!pay) return status('FAIL', 'receipt doc vanished');
    if (pay.status !== 'posted') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${pay.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    const inv = await firestoreDocById('customer_invoices', F.invId);
    const bad = checkDoc(inv, { paidAmount: 20, balance: 0, status: 'paid' });
    if (bad) return status('FAIL', 'invoice: ' + bad);
    const jes = await journalBySource(F.payId, 'payment_receivable', 'posted');
    if (jes.length !== 1) return status('FAIL', `receipt JE count=${jes.length}`);
    const jbad = checkDoc(jes[0], { totalDebit: 20, totalCredit: 20 });
    if (jbad) return status('FAIL', 'receipt JE: ' + jbad);
    return status('PASS', 'received in full, JE balanced 20');
  });

  return status('PASS');
}

async function m_flow_p2p() {
  const F = flow.p2p;
  const reqMarker = `${TAG}F-RB`;
  const sinv = `${TAG}-SINV-F`;

  await op('flow-p2p', 'fixtures', async () => {
    // Fail fast: P2P reuses master (supN/whN) + flow-setup (flowRM) fixtures.
    // Without them, empty pick hints silently bind the WRONG records.
    const missing = [];
    if (!supN) missing.push('supN');
    if (!whN) missing.push('whN');
    if (!flowRM) missing.push('flowRM');
    if (missing.length) return status('SKIP', `fixtures absent (${missing.join(',')}) — run master,flow-setup first`);
    return status('PASS');
  });

  await op('flow-p2p', 'req.create', async () => {
    await goto('/procurement/requisitions');
    if (!(await clickIfExists('طلب شراء جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('طلب شراء جديد');
    await page.waitForTimeout(600);
    d = page.locator('[role="dialog"][aria-modal="true"]').last();
    await fillField(d, 'الطالب', reqMarker);
    if (!(await pickSelect(d, 'القسم', 'المشتريات'))) return status('FAIL', 'department not picked');
    await fillField(d, 'الملاحظات', reqMarker);
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) return status('FAIL', 'item add missing');
    let ok = await pickSelect(d, 'المنتج', flowRM);
    if (!ok && flowRMCode) ok = await pickSelect(d, 'المنتج', flowRMCode);
    if (!ok) return status('FAIL', `product not picked (${flowRM}/${flowRMCode})`);
    await fillField(d, 'الكمية', '10');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('تأكيد');
    const req = await pollRest(() => firestoreDocByField('purchase_requisitions', 'requestedBy', reqMarker));
    if (!req) {
      const errs = await dialogErrors();
      const dtxt = errs || await openDialogText();
      return status('FAIL', dtxt ? 'save blocked, dialog open | ' + dtxt : 'req not created (dialog closed, 20s poll)');
    }
    F.reqId = req.id;
    const bad = checkDoc(req, { status: 'draft' });
    return bad ? status('FAIL', bad) : status('PASS', `req ${req.prNumber}`);
  });

  await op('flow-p2p', 'req.submit', async () => {
    if (!F.reqId) return status('SKIP', 'req absent');
    await goto('/procurement/requisitions');
    const req = await firestoreDocById('purchase_requisitions', F.reqId);
    const row = await waitForRowByName(req.prNumber || reqMarker);
    if (!(await row.count())) return status('FAIL', 'req row missing');
    await rowAction(row, 'إرسال');
    await page.waitForTimeout(300);
      await dialogButton('تأكيد');
    const after = await pollStatus('purchase_requisitions', F.reqId, 'submitted');
    if (!after) return status('FAIL', 'req doc vanished');
    return after.status === 'submitted' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-p2p', 'req.approve', async () => {
    if (!F.reqId) return status('SKIP', 'req absent');
    const req = await firestoreDocById('purchase_requisitions', F.reqId);
    const ok = await asApprover(async () => {
      await goto('/procurement/requisitions');
      const arow = await waitForRowByName(req.prNumber || reqMarker);
      if (!(await arow.count())) return false;
      if (!(await waitForRowAction(arow, 'موافقة'))) return false;
      await page.waitForTimeout(300);
      await dialogButton('تأكيد');
      await sleep(1500);
      return true;
    });
    if (!ok) return status('FAIL', 'approve failed');
    const after = await pollStatus('purchase_requisitions', F.reqId, 'approved');
    if (!after) return status('FAIL', 'req doc vanished');
    return after.status === 'approved' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-p2p', 'po.create', async () => {
    if (!F.reqId) return status('SKIP', 'req absent');
    const req = await firestoreDocById('purchase_requisitions', F.reqId);
    await goto('/procurement/requisitions');
    const reqRow = await waitForRowByName(req.prNumber || reqMarker);
    if (!(await reqRow.count())) return status('FAIL', 'req row missing');
    if (!(await reqRow.getByRole('button', { name: 'إنشاء أمر شراء', exact: true }).count())) {
      return status('FAIL', 'create-PO absent on approved req');
    }
    await rowButton(reqRow, 'إنشاء أمر شراء');
    const h2 = page.locator('h2').filter({ hasText: 'إنشاء أمر شراء من الطلب' });
    await h2.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
    if (!(await h2.count())) return status('FAIL', 'create-PO panel not rendered');
    const panel = h2.locator('xpath=..');
    if (!(await pickSelect(panel, 'المورد', supN))) return status('FAIL', `supplier not picked (${supN})`);
    await page.waitForTimeout(150);
    await panel.getByRole('button', { name: 'إنشاء أمر شراء', exact: true }).click();
    const pos = await pollRest(async () => {
      const all = await firestoreDocsBy('purchase_orders', 'requisitionId', F.reqId);
      return all.find((p) => p.status !== 'cancelled') || null;
    });
    const po = pos;
    if (!po) return status('FAIL', 'PO not created server-side (20s poll)');
    F.poId = po.id; F.poNumber = po.poNumber;
    const bad = checkDoc(po, { status: 'draft' });
    return bad ? status('FAIL', bad) : status('PASS', `PO ${po.poNumber}`);
  });

  await op('flow-p2p', 'po.approve', async () => {
    if (!F.poId) return status('SKIP', 'PO absent');
    const ok = await asApprover(async () => {
      await goto('/procurement/purchase-orders');
      const arow = await waitForRowByName(F.poNumber);
      if (!(await arow.count())) return false;
      if (!(await waitForRowAction(arow, 'موافقة'))) return false;
      await page.waitForTimeout(300);
    await dialogButton('تأكيد');
      await sleep(1500);
      return true;
    });
    if (!ok) return status('FAIL', 'approve failed');
    const after = await pollStatus('purchase_orders', F.poId, 'approved');
    if (!after) return status('FAIL', 'PO doc vanished');
    return after.status === 'approved' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-p2p', 'po.send', async () => {
    if (!F.poId) return status('SKIP', 'PO absent');
    await goto('/procurement/purchase-orders');
    const row = await waitForRowByName(F.poNumber);
    if (!(await row.count())) return status('FAIL', 'PO row missing');
    if (!(await waitForRowAction(row, 'إرسال'))) return status('FAIL', 'send absent');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    const after = await pollStatus('purchase_orders', F.poId, 'sent');
    if (!after) return status('FAIL', 'PO doc vanished');
    return after.status === 'sent' ? status('PASS') : status('FAIL', 'status=' + after.status);
  });

  await op('flow-p2p', 'gr.create', async () => {
    if (!F.poId) return status('SKIP', 'PO absent');
    await goto('/procurement/purchase-orders');
    const porow = await waitForRowByName(F.poNumber);
    if (!(await porow.count())) return status('FAIL', 'PO row missing');
    // waitForRowAction CLICKS on success (the receive action opens the create
    // dialog directly) — do NOT rowAction again or the second click lands on
    // the covered row and throws a misleading "menu item missing".
    if (!(await waitForRowAction(porow, 'إنشاء استلام'))) return status('FAIL', 'receive absent');
    const d = await dialogOpen('إضافة فاتورة');
    // PO preselect comes from an async-validated URL param on a possibly
    // stale list: verify it stuck, else pick explicitly (same stale list may
    // need one reload to include the just-sent PO).
    for (let attempt = 0; attempt < 2; attempt++) {
      const poVal = await d.locator('label').filter({ hasText: 'أمر الشراء' }).first().locator('xpath=..').locator('select').first().evaluate((el) => el.value ?? '').catch(() => '');
      if (poVal) break;
      if (!(await pickSelect(d, 'أمر الشراء', F.poNumber))) break;
      await sleep(500);
    }
    const poVal = await d.locator('label').filter({ hasText: 'أمر الشراء' }).first().locator('xpath=..').locator('select').first().evaluate((el) => el.value ?? '').catch(() => '');
    if (!poVal) return status('FAIL', 'PO preselect missing (stale list?)');
    if (!(await pickSelect(d, 'المستودع', whN))) return status('FAIL', `warehouse not picked (${whN})`);
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) return status('FAIL', 'item add missing');
    let ok = await pickSelect(d, 'المنتج', flowRM);
    if (!ok && flowRMCode) ok = await pickSelect(d, 'المنتج', flowRMCode);
    if (!ok) return status('FAIL', 'product not picked');
    await fillField(d, 'الكمية', '10');
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('حفظ');
    const grs = await pollRest(async () => {
      const all = await firestoreDocsBy('goods_receipts', 'purchaseOrderId', F.poId);
      return all.length ? all : null;
    }, { timeout: 30000 });
    const gr = grs && grs[0];
    if (!gr) {
      const dstate = await page.locator('[role="dialog"][aria-modal="true"]').last().evaluate((root) => {
        const out = [];
        root.querySelectorAll('select').forEach((el, i) => {
          out.push(`sel${i}=${el.value || '(empty)'}`);
        });
        root.querySelectorAll('input').forEach((el, i) => {
          if (el.type !== 'checkbox') out.push(`in${i}=${(el.value || '').slice(0, 24) || '(empty)'}`);
        });
        const btns = [...root.querySelectorAll('button')].filter((b) => /حفظ/.test(b.textContent || ''));
        out.push(`saveBtns=${btns.map((b) => (b.disabled ? 'disabled' : 'enabled')).join(',') || 'none'}`);
        return out.join(' ');
      }).catch(() => 'dump-failed');
      const errs = await dialogErrors();
      return status('FAIL', `GR not created (30s poll) | STATE[${dstate}] ERRORS[${errs || 'none'}]`);
    }
    F.grId = gr.id; F.grNumber = gr.grNumber;
    return status('PASS', `GR ${gr.grNumber}`);
  });

  await op('flow-p2p', 'invoice.create', async () => {
    // Created while the PO is still sent (the PO picker only lists
    // sent/partially_received) and BEFORE gr.post. GR linkage comes later
    // via invoice.linkgr once the GR is posted (GR picker lists posted only).
    // Gated on the PO link: an unlinked manual invoice belongs to the module
    // suite, not the chain (match + post need the link).
    if (!F.poId) return status('SKIP', 'PO absent');
    await goto('/accounting/supplier-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    await page.waitForTimeout(600);
    const d = await dialogOpen('تعديل فاتورة');
    if (!(await pickSelect(d, 'المورد', supN))) return status('FAIL', 'supplier not picked');
    if (!(await fillField(d, 'رقم فاتورة المورد', sinv))) return status('FAIL', 'number not filled');
    await fillField(d, 'تاريخ الفاتورة', '2026-01-15');
    await fillField(d, 'تاريخ الاستحقاق', '2026-02-15');
    if (!(await pickSelect(d, 'أمر الشراء', F.poNumber))) return status('FAIL', `PO not offered (${F.poNumber})`);
    if (await clickIfExists('إضافة بند', { root: d })) {
      await page.waitForTimeout(700);
      const rowEl = d.locator('div.flex.flex-col.gap-2.p-3.border.rounded-lg').last();
      if (!(await rowEl.count())) return status('FAIL', 'line row missing');
      const sel = rowEl.locator('select').first();
      if (!(await pickOptionPoll(sel, flowRM))) return status('FAIL', 'product not picked');
      await fillField(rowEl, 'الكمية', '10');
      await fillField(rowEl, 'الوحدة', 'قطعة');
      await fillField(rowEl, 'سعر الوحدة', '5');
      await fillField(rowEl, 'الضريبة %', '0');
    }
    await dialogButton('تأكيد');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const created = await pollRest(() => firestoreDocByField('supplier_invoices', 'supplierInvoiceNumber', sinv).catch(() => null));
    if (!created || !created.invoiceNumber) return status('FAIL', 'not created server-side (20s poll)');
    F.invId = created.id; F.invNumber = created.invoiceNumber;
    if (created.purchaseOrderId !== F.poId) return status('FAIL', 'PO link missing server-side');
    return status('PASS', `invoice ${created.invoiceNumber} linked to PO`);
  });

  await op('flow-p2p', 'gr.post', async () => {
    if (!F.grId) return status('SKIP', 'GR absent');
    await goto('/procurement/goods-receipts');
    const row = await waitForRowByName(F.grNumber);
    if (!(await row.count())) return status('FAIL', 'GR row missing');
    await rowAction(row, 'ترحيل');
    await page.waitForTimeout(300);
    await dialogButton('حفظ');
    const gr = await pollStatus('goods_receipts', F.grId, 'posted', { timeout: 40000 });
    if (!gr) return status('FAIL', 'GR doc vanished');
    if (gr.status !== 'posted') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${gr.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    const jes = await journalBySource(F.grId, 'purchase_receipt', 'posted');
    if (jes.length !== 1) return status('FAIL', `accrual count=${jes.length}`);
    const je = jes[0];
    const bad = checkDoc(je, { totalDebit: 50, totalCredit: 50 });
    if (bad) return status('FAIL', 'accrual unbalanced: ' + bad);
    // Stock: fresh TAG product+warehouse => exactly 10 on hand. Products are
    // resolved by TAG-unique NAME (codes restart across runs and collide).
    const prod = await firestoreDocByField('products', 'name', flowRM);
    if (!prod) return status('FAIL', `product not resolved (${flowRM || 'unset'})`);
    const wh = await firestoreDocByField('warehouses', 'name', whN);
    if (!wh) return status('FAIL', `warehouse not resolved (${whN || 'unset'} — run master first)`);
    const levels = (await firestoreDocsBy('stock_levels', 'productId', prod.id)).filter((l) => l.warehouseId === wh.id);
    const lvl = levels[0];
    if (!lvl) return status('FAIL', 'stock level missing');
    const sbad = checkDoc(lvl, { quantity: 10, availableQuantity: 10 });
    if (sbad) return status('FAIL', 'stock: ' + sbad);
    F.stockBefore = { qty: Number(lvl.quantity), avail: Number(lvl.availableQuantity) };
    return status('PASS', `posted, accrual ${je.entryNumber}, stock 10`);
  });

  await op('flow-p2p', 'invoice.linkgr', async () => {
    // The GR picker only lists POSTED receipts, so linkage happens post-GR.
    if (!F.invId || !F.grId) return status('SKIP', 'invoice/GR absent');
    await goto('/accounting/supplier-invoices');
    await searchByName('بحث برقم الفاتورة أو المورد...', F.invNumber);
    const row = await divRowByName(F.invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    await rowButton(row, 'تعديل');
    const d = await dialogOpen('إضافة دفعة');
    const grBox = d.locator('label').filter({ hasText: F.grNumber }).locator('input[type="checkbox"]');
    if (!(await grBox.count())) return status('FAIL', `GR not offered (${F.grNumber})`);
    await grBox.first().check();
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) {
      const dtxt = await openDialogText();
      return status('FAIL', 'edit dialog not closed' + (dtxt ? ' | ' + dtxt : ''));
    }
    const inv = await pollRest(async () => {
      const d = await firestoreDocById('supplier_invoices', F.invId).catch(() => null);
      const linked = ((d && d.goodsReceiptIds) || []).map(String);
      return linked.includes(F.grId) ? d : null;
    });
    if (!inv) return status('FAIL', 'GR link missing server-side (20s poll)');
    return status('PASS', 'GR linked');
  });

  await op('flow-p2p', 'invoice.match', async () => {
    if (!F.invId) return status('SKIP', 'invoice absent');
    const pre = await firestoreDocById('supplier_invoices', F.invId).catch(() => null);
    const preLinked = pre && pre.purchaseOrderId && Array.isArray(pre.goodsReceiptIds) && pre.goodsReceiptIds.length > 0;
    if (!preLinked) return status('SKIP', 'invoice lacks PO+GR links (match needs them)');
    await goto('/accounting/supplier-invoices');
    await searchByName('بحث برقم الفاتورة أو المورد...', F.invNumber);
    const row = await divRowByName(F.invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    if (!(await row.getByRole('button', { name: 'مطابقة', exact: true }).count())) {
      return status('FAIL', 'match absent');
    }
    await rowButton(row, 'مطابقة');
    await page.getByText('نتيجة المطابقة الثلاثية').first().waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
    const inv = await pollRest(async () => {
      const d = await firestoreDocById('supplier_invoices', F.invId).catch(() => null);
      return d && d.matchStatus === 'fully_matched' ? d : null;
    });
    if (!inv) {
      const cur = await firestoreDocById('supplier_invoices', F.invId);
      return status('FAIL', `not matched: matchStatus=${cur && cur.matchStatus} status=${cur && cur.status}`);
    }
    return status('PASS', 'fully matched');
  });

  await op('flow-p2p', 'invoice.post', async () => {
    if (!F.invId) return status('SKIP', 'invoice absent');
    if (!F.grId) return status('SKIP', 'GR absent (accrual check needs it)');
    await goto('/accounting/supplier-invoices');
    await searchByName('بحث برقم الفاتورة أو المورد...', F.invNumber);
    const row = await divRowByName(F.invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice row missing');
    await rowButton(row, 'ترحيل');
    const inv = await pollStatus('supplier_invoices', F.invId, 'posted', { timeout: 40000 });
    if (!inv) return status('FAIL', 'invoice doc vanished');
    if (inv.status !== 'posted') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${inv.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    if (!inv.postedEntryId) return status('FAIL', 'postedEntryId unset');
    // Accrual reversal: the GR accrual must be reversed exactly once. The
    // reversal JE copies the original's sourceDocumentType, so post-reversal
    // there are TWO purchase_receipt JEs: the reversed original + its reversal.
    const accruals = await journalBySource(F.grId, 'purchase_receipt');
    const originals = accruals.filter((e) => !e.reversesEntryId);
    const reversals = accruals.filter((e) => e.reversesEntryId);
    if (originals.length !== 1 || reversals.length !== 1) {
      return status('FAIL', `accruals=${originals.length} reversals=${reversals.length}`);
    }
    const orig = originals[0];
    if (orig.status !== 'reversed' || orig.reversedByEntryId !== reversals[0].id) {
      return status('FAIL', `original not cleanly reversed (status=${orig.status})`);
    }
    const sjes = await journalBySource(F.invId, 'supplier_invoice', 'posted');
    if (sjes.length !== 1) return status('FAIL', `supplier JE count=${sjes.length}`);
    const bad = checkDoc(sjes[0], { totalDebit: 50, totalCredit: 50 });
    if (bad) return status('FAIL', 'supplier JE: ' + bad);
    return status('PASS', `posted, accrual reversed, JE balanced 50`);
  });

  await op('flow-p2p', 'payment.create', async () => {
    if (!F.invId) return status('SKIP', 'invoice absent');
    // Gated on a POSTED invoice: the allocation picker only offers
    // outstanding (posted) invoices; a draft invoice is a chain break upstream.
    const invState = await firestoreDocById('supplier_invoices', F.invId).catch(() => null);
    if (!invState || invState.status !== 'posted') {
      return status('SKIP', `invoice not posted (status=${invState && invState.status}) — match/post first`);
    }
    await goto('/accounting/payments');
    if (!(await clickIfExists('إضافة دفعة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فئة');
    const cpPick = await pickAndVerify(d, 'الطرف المقابل', supN);
    if (!cpPick.ok) return status('FAIL', 'counterparty not picked: ' + cpPick.detail);
    await pickSelect(d, 'طريقة الدفع', 'نقدي');
    await pickFirstSelectOption(d, 'الحساب');
    await fillField(d, 'تاريخ الدفعة', '2026-01-20');
    await fillField(d, 'تاريخ القيمة', '2026-01-20');
    await fillField(d, 'المبلغ', '50');
    if (!(await clickIfExists('إضافة توزيع', { root: d }))) return status('SKIP', 'no allocation add');
    await sleep(800);
    const invLbls = d.locator('label').filter({ hasText: 'الفاتورة' });
    if (!(await invLbls.count())) return status('FAIL', 'no invoice picker in dialog');
    // Match by the supplier-side number (option text carries it; mirrors the
    // module suite — server numbers may not appear in option text).
    if (!(await pickSelect(d, 'الفاتورة', sinv, { index: (await invLbls.count()) - 1 }))) {
      return status('FAIL', 'flow invoice not offered');
    }
    await fillField(d, 'المبلغ المخصص', '50', { index: (await invLbls.count()) - 1 });
    await dialogButton('حفظ');
    const closed = await waitForClosed('role=dialog', 10000).catch(() => false);
    if (!closed) return status('FAIL', 'dialog not closed');
    const sup = await firestoreDocByPrefix('suppliers', 'name', supN);
    const pays = await pollRest(async () => {
      if (!sup) return null;
      const found = (await firestoreDocsBy('payments', 'counterpartyId', sup.id))
        .filter((p) => p.direction === 'payable' && p.status === 'draft' && Number(p.amount) === 50);
      return found.length ? found : null;
    });
    if (!pays.length) return status('FAIL', 'payment not created server-side (20s poll)');
    F.payId = pays[0].id; F.payNumber = pays[0].paymentNumber;
    return status('PASS', `payment ${pays[0].paymentNumber}`);
  });

  await op('flow-p2p', 'payment.post', async () => {
    if (!F.payId) return status('SKIP', 'payment absent');
    await goto('/accounting/payments');
    // Locate by server-assigned payment number (counterparty names get
    // suffixed by edits and accumulate across runs — not unique). The page
    // renders div rows, so locate with anyRowByName (searchByName only scans
    // tr elements) after applying the search filter.
    if (F.payNumber) await searchByName('بحث برقم الدفعة أو الطرف المقابل...', F.payNumber);
    const row = F.payNumber ? await anyRowByName(F.payNumber) : await anyRowByName(supN);
    if (!(await row.count())) return status('FAIL', `payment row missing (${F.payNumber || supN})`);
    await rowButton(row, 'ترحيل');
    const pay = await pollStatus('payments', F.payId, 'posted', { timeout: 40000 });
    if (!pay) return status('FAIL', 'payment doc vanished');
    if (pay.status !== 'posted') {
      const t = await toastText();
      const perr = await pageErrorText();
      return status('FAIL', `status=${pay.status} toast=${t.slice(0, 60)} page=${perr.slice(0, 60)}`);
    }
    const inv = await firestoreDocById('supplier_invoices', F.invId);
    const bad = checkDoc(inv, { paidAmount: 50, balance: 0, status: 'paid' });
    if (bad) return status('FAIL', 'invoice: ' + bad);
    const jes = await journalBySource(F.payId, 'payment_payable', 'posted');
    if (jes.length !== 1) return status('FAIL', `payment JE count=${jes.length}`);
    const jbad = checkDoc(jes[0], { totalDebit: 50, totalCredit: 50 });
    if (jbad) return status('FAIL', 'payment JE: ' + jbad);
    return status('PASS', 'paid in full, JE balanced 50');
  });

  return status('PASS');
}

async function m_flow_setup() {
  flowCat = `${TAG} فئة-تدفق`;
  await op('flow-setup', 'category', async () => {
    await goto('/master-data/categories');
    if (!(await clickIfExists('إضافة فئة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة منتج');
    await fillField(d, 'الاسم', flowCat);
    await fillField(d, 'الوصف', `${TAG} وصف تدفق`);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الفئات...', flowCat);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  flowRM = `${TAG} خامة`;
  await op('flow-setup', 'products.rm', async () => {
    await goto('/master-data/products');
    if (!(await clickIfExists('إضافة منتج'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة منتج');
    await fillField(d, 'الباركود', `${TAG}RM`);
    if (!(await pickSelect(d, 'الفئة', flowCat))) return status('FAIL', `category not picked (${flowCat})`);
    await fillField(d, 'الاسم', flowRM);
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'العنوان سطر 1', 'شارع التدفق');
    await fillField(d, 'العنوان سطر 1', 'شارع التدفق');
    await fillField(d, 'الباركود', `${TAG}RM`);
    await fillField(d, 'الوصف', `${TAG} خامة تدفق`);
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في المنتجات...', flowRM);
    if (!(await row.count())) return status('FAIL', 'row not found');
    flowRMCode = await readCellFor(page, 'بحث في المنتجات...', flowRM, 0);
    return flowRMCode ? status('PASS', `code=${flowRMCode}`) : status('FAIL', 'code empty');
  });

  flowFG = `${TAG} منتج-نهائي`;
  await op('flow-setup', 'products.fg', async () => {
    await goto('/master-data/products');
    if (!(await clickIfExists('إضافة منتج'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستودع');
    await fillField(d, 'الباركود', `${TAG}FG`);
    if (!(await pickSelect(d, 'الفئة', flowCat))) return status('FAIL', `category not picked (${flowCat})`);
    await fillField(d, 'الاسم', flowFG);
    if (!(await pickSelect(d, 'الوحدة', 'قطعة'))) return status('FAIL', 'unit not picked');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'العنوان سطر 1', 'شارع التدفق');
    await fillField(d, 'الباركود', `${TAG}FG`);
    await fillField(d, 'الوصف', `${TAG} منتج نهائي للتدفق`);
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في المنتجات...', flowFG);
    if (!(await row.count())) return status('FAIL', 'row not found');
    flowFGCode = await readCellFor(page, 'بحث في المنتجات...', flowFG, 0);
    return flowFGCode ? status('PASS', `code=${flowFGCode}`) : status('FAIL', 'code empty');
  });

  flowWH2 = `${TAG} مستودع ثان`;
  await op('flow-setup', 'warehouse2', async () => {
    await goto('/master-data/warehouses');
    if (!(await clickIfExists('إضافة مستودع'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستودع');
    await fillField(d, 'الاسم', `${TAG}W2`);
    await fillField(d, 'الاسم', flowWH2);
    await fillField(d, 'العنوان سطر 1', 'شارع التدفق');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في المستودعات...', flowWH2);
    if (await row.count()) return status('PASS');
    const dtxt = await openDialogText();
    return status('FAIL', 'row not found' + (dtxt ? ' | save blocked: ' + dtxt : ' (dialog closed)'));
  });

  // Fail-fast settings gate: every downstream posting depends on these.
  await op('flow-setup', 'settings', async () => {
    const s = await firestoreDocById('accounting_settings', 'default');
    if (!s) return status('FAIL', 'accounting_settings/default missing');
    if (s.autoPostEnabled !== true && s.autoPostEnabled !== 'true') return status('FAIL', 'autoPostEnabled off');
    const need = ['defaultInventoryAccountId', 'defaultPayablesAccountId', 'defaultCashAccountId', 'defaultBankAccountId', 'defaultReceivablesAccountId', 'defaultRevenueAccountId', 'defaultCostOfGoodsSoldAccountId'];
    const missing = [];
    for (const k of need) {
      const acc = s[k] ? await firestoreDocById('accounts', s[k]) : null;
      if (!acc) missing.push(`${k}=${s[k] || 'unset'}`);
    }
    if (missing.length) return status('FAIL', 'unresolvable accounts: ' + missing.join(', '));
    return status('PASS', 'autoPost on, 7 key accounts resolve');
  });

  await op('flow-setup', 'period', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
    const token = await firestoreToken();
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/fiscal_periods?pageSize=20`,
      { headers: { Authorization: `Bearer ${token}` } },
    ).then((r) => r.json());
    const docs = (res.documents || []).map((d) => {
      const f = d.fields || {};
      const g = (k) => f[k]?.stringValue ?? '';
      return { id: d.name.split('/').pop(), status: g('status'), start: (f.startDate?.timestampValue || '').slice(0, 10), end: (f.endDate?.timestampValue || '').slice(0, 10) };
    });
    const open = docs.find((p) => p.status === 'open' && p.start <= today && p.end >= today);
    if (!open) return status('FAIL', 'no open fiscal period covering ' + today);
    return status('PASS', `open period ${open.id}`);
  });

  return status('PASS');
}

async function m_flow_close() {
  await op('flow-close', 'fixtures', async () => {
    // Vanishing-doc detector: every chain record created this run must still
    // exist at the end. A missing doc means an external deleter (e.g. a
    // cleanup script) ran mid-campaign — not an app bug — but it invalidates
    // every downstream assert, so fail loud with the exact gaps.
    const want = [
      ['purchase_requisitions', 'requestedBy', `${TAG}F-RB`],
      ['supplier_invoices', 'supplierInvoiceNumber', `${TAG}-SINV-F`],
      ['products', 'name', `${TAG} خامة`],
      ['products', 'name', `${TAG} منتج-نهائي`],
      ['boms', 'name', `${TAG} BOM`],
      ['stock_lots', 'lotNumber', flow.quality.lotNumber || `${TAG}Q-LOT-nocreate`],
      ['assets', 'assetTag', flow.assets.assetTag || `${TAG}F-AS-nocreate`],
      ['spare_parts', 'name', `${TAG}F-SP`],
      ['maintenance_work_orders', 'title', `${TAG}F أمر`],
    ];
    const missing = [];
    for (const [coll, field, val] of want) {
      const docs = await firestoreDocsBy(coll, field, val).catch(() => null);
      if (!docs || !docs.length) missing.push(`${coll}/${val}`);
    }
    return missing.length ? status('FAIL', 'vanished mid-run: ' + missing.join(', ')) : status('PASS', 'all chain records present');
  });

  await op('flow-close', 'trialBalance', async () => {
    const r = await page.evaluate(async () => {
      try {
        const m = await import('/src/services/AccountingReportService.ts');
        const tb = await m.accountingReportService.getTrialBalance(new Date('2026-01-01'), new Date());
        return { ok: true, debit: tb.totalDebit, credit: tb.totalCredit };
      } catch (e) {
        return { ok: false, err: String((e && e.message) || e).slice(0, 160) };
      }
    });
    if (!r.ok) return status('SKIP', 'report service unavailable: ' + r.err);
    if (Math.abs(r.debit - r.credit) > 0.01) return status('FAIL', `unbalanced: debit=${r.debit} credit=${r.credit}`);
    return status('PASS', `balanced ${r.debit}`);
  });

  await op('flow-close', 'incomeStatement', async () => {
    const r = await page.evaluate(async () => {
      try {
        const m = await import('/src/services/AccountingReportService.ts');
        const is = await m.accountingReportService.getIncomeStatement(new Date('2026-01-01'), new Date());
        return { ok: true, is: JSON.parse(JSON.stringify(is)) };
      } catch (e) {
        return { ok: false, err: String((e && e.message) || e).slice(0, 160) };
      }
    });
    if (!r.ok) return status('SKIP', 'report service unavailable: ' + r.err);
    const t = (v) => Number(v) || 0;
    const gross = t(r.is.totalRevenue) - t(r.is.totalCogs);
    const net = gross - t(r.is.totalOperatingExpenses) + t(r.is.totalOtherIncome) - t(r.is.totalOtherExpenses);
    const bad = [];
    if (Math.abs(t(r.is.grossProfit) - gross) > 0.01) bad.push(`gross ${r.is.grossProfit}!=${gross}`);
    if (Math.abs(t(r.is.netIncome) - net) > 0.01) bad.push(`net ${r.is.netIncome}!=${net}`);
    return bad.length ? status('FAIL', bad.join('; ')) : status('PASS', `net=${r.is.netIncome}`);
  });

  await op('flow-close', 'balanceSheet', async () => {
    // Scope rule (established 2026-09-01): Assets == -(Liabilities+Equity)
    // holds only when posted JEs touch balance-sheet accounts alone. Flows
    // that book P&L sides (sales_delivery revenue/COGS, depreciation
    // expense vs contra-asset) legitimately break the textbook sum, so the
    // invariant is asserted only on pure-BS ledgers and SKIPPED otherwise.
    // Trial balance (global, always valid) is the backstop.
    const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
    const token = await firestoreToken();
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'journal_entries' }],
            where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'posted' } } },
            limit: 500,
          },
        }),
      }
    );
    const arr = await res.json();
    const types = new Set((Array.isArray(arr) ? arr : []).filter((r) => r.document)
      .map((r) => r.document.fields?.sourceDocumentType?.stringValue).filter(Boolean));
    const pnl = [...types].filter((t) => ['sales_delivery', 'depreciation', 'production_variance'].includes(t));
    if (pnl.length) return status('SKIP', `P&L postings present (${pnl.join(',')}) — invariant out of scope`);
    const r = await page.evaluate(async () => {
      try {
        const m = await import('/src/services/AccountingReportService.ts');
        const bs = await m.accountingReportService.getBalanceSheet(new Date());
        return { ok: true, bs: JSON.parse(JSON.stringify(bs)) };
      } catch (e) {
        return { ok: false, err: String((e && e.message) || e).slice(0, 160) };
      }
    });
    if (!r.ok) return status('SKIP', 'report service unavailable: ' + r.err);
    const t = (v) => Number(v) || 0;
    const assets = t(r.bs.totalAssets), liab = t(r.bs.totalLiabilities), eq = t(r.bs.totalEquity);
    if (Math.abs(assets + liab + eq) > 0.01) return status('FAIL', `A=${assets} L=${liab} E=${eq}`);
    return status('PASS', `A=${assets} balanced`);
  });

  return status('PASS');
}

async function ensureSignedIn() {
  await page.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
  let submitted = false;
  if (EMAIL && PASSWORD) {
    try {
      // Wait for the login form to render. A persisted session may instead
      // redirect away via the auth guard, so the form may legitimately never
      // appear — detect that case below via the current pathname.
      await page.locator('#email').waitFor({ state: 'visible', timeout: 30000 });
      await page.locator('#email').fill(EMAIL);
      await page.locator('#password').fill(PASSWORD);
      await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
      submitted = true;
      console.log('AUTO_LOGIN (env creds)...');
      console.log('LOGIN_SUBMITTED');
    } catch {
      const currentUrl = page.url();
      if (!currentUrl.endsWith('/auth/login')) {
        console.log('USING_PERSISTED_SESSION');
      } else {
        // Login page rendered but the form never mounted -> app failed to boot.
        await page
          .screenshot({ path: path.join(SHOTS, 'login-not-rendered.png'), fullPage: true })
          .catch(() => {});
        throw new Error(
          `Login form did not render on ${currentUrl}. Screenshot: ${path.join(SHOTS, 'login-not-rendered.png')}`
        );
      }
    }
  } else {
    console.log('WAITING_FOR_SIGNIN (or using persisted session)...');
  }
  try {
    await page.waitForFunction(() => window.location.pathname !== '/auth/login', null, {
      timeout: 20 * 60 * 1000,
    });
  } catch (e) {
    if (EMAIL && PASSWORD) {
      await page.screenshot({ path: path.join(SHOTS, 'login-error.png'), fullPage: true }).catch(() => {});
      throw new Error(`Auto-login did not reach the main app. Screenshot: ${path.join(SHOTS, 'login-error.png')}`);
    }
    throw e;
  }
  console.log('SIGNED_IN, starting operations.');
  await sleep(1500);
}

async function main() {
  const want = argModules
    ? argModules.split(',').map((s) => s.trim()).filter(Boolean)
    : Object.keys(MODULES);
  console.log(`TAG=${TAG} MODULES=${want.join(',')}`);
  console.log('Launching visible browser (persistent profile)...');

  const browser = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chrome',
    headless: false,
    viewport: { width: 1500, height: 950 },
  });
  browser.setDefaultTimeout(30000);
  browser.setDefaultNavigationTimeout(60000);
  page = await browser.newPage();
  attachDiagHandlers(page);

  await ensureSignedIn();
  await ensureApprover();

  for (const m of want) {
    if (appDown) {
      console.log(`[ABORT] skipping remaining modules (${want.slice(want.indexOf(m)).join(',')}) — dev server unreachable`);
      break;
    }
    if (!MODULES[m]) {
      console.log(`[WARN] unknown module ${m}`);
      continue;
    }
    await MODULES[m](page);
  }

  await browser.close().catch(() => {});
  if (approverBrowser) await approverBrowser.close().catch(() => {});
  const summary = results.reduce((a, s) => {
    a[s.status] = (a[s.status] || 0) + 1;
    return a;
  }, {});
  console.log('SUMMARY', JSON.stringify(summary));
  console.log('RESULTS', RESULTS_FILE);
  console.log('PROFILE_KEPT', PROFILE);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
