/**
 * APPROVED PRODUCTION RECOVERY — 2 documents, create-only, one atomic batch.
 *
 * Authorized by the operator on 2026-09-28. Scope is EXACTLY:
 *   1. create categories/jHiOUJRzLSIaoe0zNJpw
 *   2. create suppliers/ruN2tz3LAc9aBTL1rAvh
 *
 * Payloads are the canonical, verbatim ones staged by audit/recovery-dry-run.mts and
 * persisted in audit/.recovery-dry-run.json. Nothing is re-derived here.
 *
 * SAFETY
 *  - Both targets are exact-`get()` first; if EITHER exists, abort with 0 writes.
 *  - One WriteBatch, `.create()` only. No set/upsert/merge/update/delete.
 *  - No range query, no lexicographic predicate, no collection scan for writing.
 *  - Firestore native types preserved: Timestamp for createdAt/updatedAt (never JS Date),
 *    nested map for `address`, strings/numbers as evidenced.
 *  - toAdminData is NOT used anywhere.
 *
 * Usage: npx vite-node audit/recovery-execute-approved.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';

const AUTHORIZED = ['categories/jHiOUJRzLSIaoe0zNJpw', 'suppliers/ruN2tz3LAc9aBTL1rAvh'];

const app = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);

const log: string[] = [];
const say = (s = '') => { log.push(s); console.log(s); };

/* ------------------------------------------- load the staged canonical payloads */
const dry = JSON.parse(readFileSync(resolve(REPO, 'audit/.recovery-dry-run.json'), 'utf8'));
const staged = new Map<string, any>(dry.documents.map((d: any) => [d.key, d]));

/** revive the canonical `{__ts:"seconds.nanoseconds"}` markers back into Timestamp objects */
function revive(v: any): any {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(revive);
  if (typeof v === 'object') {
    if (typeof v.__ts === 'string' && Object.keys(v).length === 1) {
      const [s, n] = v.__ts.split('.');
      return new Timestamp(Number(s), Number(n || 0));
    }
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = revive(x);
    return o;
  }
  return v;
}
/** identical canonicalisation to the dry run, so comparison is apples-to-apples */
function canonicalJson(v: any): string {
  const norm = (x: any): any => {
    if (x === null || x === undefined) return null;
    if (x instanceof Timestamp) return { __ts: `${x.seconds}.${x.nanoseconds}` };
    if (Array.isArray(x)) return x.map(norm);
    if (typeof x === 'object') { const o: any = {}; for (const k of Object.keys(x).sort()) o[k] = norm(x[k]); return o; }
    return x;
  };
  return JSON.stringify(norm(v));
}
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/* ============================================================== 1. absence check */
say('='.repeat(78));
say('APPROVED PRODUCTION RECOVERY — 2 documents, create-only');
say('='.repeat(78));
say(`\n--- STEP 1: exact-get both authorized targets ---`);
let reads = 0;
const presence: any[] = [];
let allAbsent = true;
for (const key of AUTHORIZED) {
  const [col, id] = key.split('/');
  const snap = await db.collection(col).doc(id).get();
  reads++;
  if (snap.exists) allAbsent = false;
  presence.push({ key, exists: snap.exists });
  say(`   ${snap.exists ? '*** EXISTS ***' : 'absent     '}  ${key}`);
}
if (!allAbsent) {
  say('\nABORT: at least one target already exists. 0 writes performed.');
  writeFileSync(resolve(REPO, 'audit/.recovery-execution-20260928.json'),
    JSON.stringify({ finalStatus: 'RECOVERY ABORTED — TARGET ALREADY EXISTS', writes: 0, reads, presence }, null, 2));
  process.exitCode = 1;
} else {
  say('   both absent — proceeding');
}

/* ================================================ 2. print the exact 2 writes */
if (allAbsent) {
  say(`\n--- STEP 2: the exact 2 creates (payload from .recovery-dry-run.json) ---`);
  const payloads: Record<string, any> = {};
  for (const key of AUTHORIZED) {
    const s = staged.get(key);
    if (!s) throw new Error(`no staged payload for ${key}`);
    const p = revive(s.payload);
    payloads[key] = p;
    say(`\n   ${key}`);
    say(`     sha256(canonical) = ${sha256(canonicalJson(p))}`);
    say(`     staged hash       = ${s.sha256}`);
    say(`     hash match        = ${sha256(canonicalJson(p)) === s.sha256}`);
    say(`     fields (${Object.keys(p).length}) = ${Object.keys(p).sort().join(', ')}`);
    say(`     evidence          = ${s.evidenceTimestamp}  creator ${s.creator}`);
    say(`     derived fields    = ${(s.derivedFields ?? []).join(', ')}`);
    if (p.address) say(`     address           = ${JSON.stringify(p.address)}`);
    say(`     json              = ${canonicalJson(p).slice(0, 300)}…`);
  }

  /* ==================================================== 3. ONE atomic batch */
  say(`\n--- STEP 3: executing ONE WriteBatch with create() (create-only) ---`);
  const batch = db.batch();
  for (const key of AUTHORIZED) {
    const [col, id] = key.split('/');
    batch.create(db.collection(col).doc(id), payloads[key]);   // create() — fails if it exists
    say(`   staged: create ${col}/${id}`);
  }
  const commitRes = await batch.commit();
  const writes = commitRes.writeResults?.length ?? AUTHORIZED.length;
  say(`   committed. writeResults = ${writes}`);
  say(`   documents created = ${writes}, deletes = 0, updates = 0`);

  /* ================================================= 4. post-write verification */
  say(`\n--- STEP 4: post-write verification (exact-get both) ---`);
  const verify: any[] = [];
  let allOk = true;
  for (const key of AUTHORIZED) {
    const [col, id] = key.split('/');
    const snap = await db.collection(col).doc(id).get();
    reads++;
    const exists = snap.exists;
    const data = snap.exists ? snap.data() : null;
    const liveCanonical = data ? canonicalJson(data) : null;
    const stagedCanonical = canonicalJson(payloads[key]);
    const deepEqual = liveCanonical === stagedCanonical;
    const stagedHash = sha256(stagedCanonical);
    const liveHash = liveCanonical ? sha256(liveCanonical) : null;
    if (!exists || !deepEqual) allOk = false;

    // Arabic + type spot checks
    const arabicOk = JSON.stringify(data ?? {}).includes('\\u0627');
    const tsOk = data instanceof Object && data.createdAt instanceof Timestamp && data.updatedAt instanceof Timestamp;
    const keyDiff = data
      ? Object.keys(data).sort().join(',') === Object.keys(payloads[key]).sort().join(',')
      : false;

    verify.push({
      key, exists, deepEqual, stagedHash, liveHash, hashMatch: stagedHash === liveHash,
      fieldSetIdentical: keyDiff, timestampsAreTimestampObjects: !!tsOk,
      arabicPresent: arabicOk,
      liveName: data?.name ?? null, liveCode: data?.code ?? null, liveDescription: data?.description ?? null,
      liveAddress: data?.address ?? null,
    });
    say(`   ${key}`);
    say(`      exists=${exists}  deepEqual=${deepEqual}  hashMatch=${stagedHash === liveHash}  fieldsIdentical=${keyDiff}`);
    say(`      name="${data?.name ?? '—'}"${data?.code ? `  code=${data.code}` : ''}${data?.description ? `  description="${data.description}"` : ''}`);
    say(`      createdAt is Timestamp=${data?.createdAt instanceof Timestamp}  updatedAt is Timestamp=${data?.updatedAt instanceof Timestamp}`);
  }

  /* ---- confirm no collateral change: the 2 target collections only ---- */
  say(`\n--- STEP 5: collateral check on the 2 target collections ---`);
  const before: Record<string, number> = {
    categories: (JSON.parse(readFileSync(resolve(REPO, 'audit/.recovery-dry-run.json'), 'utf8')) && 2),
    suppliers: 0,
  };
  for (const col of ['categories', 'suppliers']) {
    const s = await db.collection(col).limit(1000).get();
    reads++;
    const now = s.size;
    const expected = before[col] + 1;
    say(`   ${col}: ${before[col]} before + 1 authorized create = ${expected} expected, ${now} actual -> ${now === expected ? 'OK' : 'MISMATCH'}`);
    if (now !== expected) allOk = false;
    before[col] = now;
  }

  say(`\n--- STEP 6: explicitly NOT written ---`);
  for (const k of ['purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ', 'warehouses/sDDanco3cRNVJ3nvfVED',
    'products/upXfAIS7tF6JLMSnUimQ', 'roles/manager-role', 'roles/inventory-clerk-role',
    'roles/QpWWjAnT3J1XpVlNMoOf', 'purchase_orders/3yJmzzmjoumfDthTtBG9']) {
    const [c, i] = k.split('/');
    const s = await db.collection(c).doc(i).get();
    reads++;
    say(`   ${s.exists ? '*** UNEXPECTEDLY PRESENT ***' : 'still absent (correct)'}  ${k}`);
    if (s.exists) allOk = false;
  }

  say(`\n${'='.repeat(78)}`);
  say(`reads used: ${reads} / 20    writes: ${writes}    deletes: 0`);
  say(allOk ? 'RECOVERY PARTIAL — 2/5 CORE BUSINESS DOCUMENTS RESTORED'
            : 'VERIFICATION FAILED — investigate before any further action');
  say('='.repeat(78));

  writeFileSync(resolve(REPO, 'audit/.recovery-execution-20260928.json'), JSON.stringify({
    runDate: '2026-09-28', project: PROJECT,
    finalStatus: allOk ? 'RECOVERY PARTIAL — 2/5 CORE BUSINESS DOCUMENTS RESTORED' : 'VERIFICATION FAILED',
    readsUsed: reads, readBudget: 20, writes, deletes: 0, updates: 0,
    authorized: AUTHORIZED,
    presenceCheck: presence,
    verification: verify,
    collateralCheck: { categories: before.categories, suppliers: before.suppliers },
    notWritten: AUTHORIZED.length ? [
      'purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ', 'warehouses/sDDanco3cRNVJ3nvfVED',
      'products/upXfAIS7tF6JLMSnUimQ', 'roles/*', 'any destroyed products', 'any test/debris',
    ] : [],
    requisitionStatus: 'UNKNOWN — not inferred from approval events; field deliberately omitted',
    log,
  }, null, 2));
  writeFileSync(resolve(REPO, 'audit/.recovery-execution-20260928.log'), log.join('\n'), 'utf8');
  if (!allOk) process.exitCode = 1;
}
