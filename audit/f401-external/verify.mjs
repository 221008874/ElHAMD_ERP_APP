#!/usr/bin/env node
/**
 * F4-01 EXTERNAL VERIFICATION HARNESS
 * =============================================================================
 * Answers exactly five questions against a DISPOSABLE, NON-PRODUCTION Firebase
 * project, using the current production `firestore.rules` snapshot:
 *
 *   Q1  Unauthorized reservation CREATE  -> CLEAN DENY ?
 *   Q2  Malformed reservation CREATE      -> CLEAN DENY ?
 *   Q3  Valid reservation CREATE          -> ALLOW ?
 *   Q4  confirmSalesOrder's reservation write -> accepted ?
 *   Q5  Existing valid reservation UPDATE -> succeeds ?
 *
 * WHY THIS EXISTS
 * ---------------
 * Against the Firestore emulator (v1.21.0 AND v1.22.0, reproduced by both
 * @firebase/rules-unit-testing and the real client SDK) a DENIED create on
 * /inventory_reservations returns an "evaluation error" instead of a clean deny,
 * because the emulator evaluates the sibling `allow update` rule during a CREATE.
 * Whether real Firestore does the same is UNPROVEN. This harness settles it.
 *
 * SAFETY INVARIANTS (all hard failures, no silent fallback)
 * -------------------------------------------------------
 *   - Refuses to run without F401_TEST_PROJECT_ID, F401_TEST_CREDENTIALS, F401_RULESET
 *   - HARD FAILS if the project id equals the known production project
 *   - HARD FAILS if the project id merely *contains* the production id
 *   - Never deploys unless --deploy is passed explicitly
 *   - Every document it creates is namespaced with a run id and recorded;
 *     cleanup deletes ONLY those documents
 *   - Never touches the production project, in any mode
 *
 * This file performs NO Firebase operation at import time. Nothing runs until
 * you invoke it with an explicit disposable project.
 *
 * USAGE (see audit/f401-external/README.md for the full contract):
 *   F401_TEST_PROJECT_ID=demo-x F401_TEST_CREDENTIALS=/path/sa.json \
 *   F401_RULESET=./firestore.rules \
 *   node audit/f401-external/verify.mjs [--deploy]
 */

import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initializeApp, deleteApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, FieldPath } from 'firebase-admin/firestore';
import { initializeApp as initClientApp } from 'firebase/app';
import { getAuth as getClientAuth, signInWithCustomToken } from 'firebase/auth';
import { getFirestore as getClientFs, doc, setDoc, updateDoc, getDoc, Timestamp as ClientTimestamp } from 'firebase/firestore';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');

/** Known production project. Never permitted. */
const PRODUCTION_PROJECT_ID = 'elhamd-erp-b755a';

/** Namespace prefix for every document this harness creates. */
const RUN_TAG = 'F401EXT';

const die = (msg) => { console.error(`\n[F4-01 EXTERNAL] REFUSING TO RUN\n  ${msg}\n`); process.exit(2); };

// ---------------------------------------------------------------------------
// 1. PREFLIGHT — all safety checks run before any credential is loaded
// ---------------------------------------------------------------------------
function preflight() {
  const projectId = (process.env.F401_TEST_PROJECT_ID || '').trim();
  const credsPath = (process.env.F401_TEST_CREDENTIALS || '').trim();
  const rulesetPath = (process.env.F401_RULESET || '').trim();

  if (!projectId) die('F401_TEST_PROJECT_ID is not set.\n  Set it to a DISPOSABLE, non-production Firebase project id.');
  if (!credsPath) die('F401_TEST_CREDENTIALS is not set.\n  Point it at a service-account JSON for the disposable project. Never commit this file.');
  if (!rulesetPath) die('F401_RULESET is not set.\n  Point it at the ruleset to verify, e.g. F401_RULESET=./firestore.rules');

  if (projectId === PRODUCTION_PROJECT_ID) die(`F401_TEST_PROJECT_ID is the PRODUCTION project ("${PRODUCTION_PROJECT_ID}"). Refusing.`);
  if (projectId.includes(PRODUCTION_PROJECT_ID)) die(`F401_TEST_PROJECT_ID ("${projectId}") contains the production project id. Refusing.`);
  if (projectId.startsWith('demo-') === false && process.env.F401_ALLOW_NON_DEMO !== '1') {
    console.warn(`[F4-01 EXTERNAL] WARNING: project "${projectId}" is not a "demo-" project. Double-check it is disposable.`);
  }

  const creds = resolve(credsPath);
  if (!existsSync(creds)) die(`F401_TEST_CREDENTIALS file not found: ${creds}`);

  const rules = resolve(rulesetPath);
  if (!existsSync(rules)) die(`F401_RULESET file not found: ${rules}`);

  return { projectId, creds, rules };
}

// ---------------------------------------------------------------------------
// 2. SNAPSHOT — hash the ruleset so results are tied to an exact revision
// ---------------------------------------------------------------------------
function snapshot(rulesPath) {
  const src = readFileSync(rulesPath, 'utf8');
  return {
    rulesetPath: rulesPath,
    rulesetSha256: createHash('sha256').update(src, 'utf8').digest('hex'),
    rulesetBytes: Buffer.byteLength(src, 'utf8'),
    rulesetLines: src.split(/\r?\n/).length,
  };
}

/** Confirm the ruleset under test is byte-identical to the production snapshot. */
function compareToProduction(rulesPath) {
  const prodPath = resolve(REPO, 'firestore.rules');
  if (!existsSync(prodPath)) return { comparedToProduction: false, reason: 'production firestore.rules not found' };
  const a = createHash('sha256').update(readFileSync(prodPath, 'utf8')).digest('hex');
  const b = createHash('sha256').update(readFileSync(rulesPath, 'utf8')).digest('hex');
  return { comparedToProduction: true, productionRulesSha256: a, identicalToProduction: a === b };
}

// ---------------------------------------------------------------------------
// 3. ERROR CLASSIFICATION — an evaluation error is NEVER a clean deny
// ---------------------------------------------------------------------------
function classify(msg) {
  if (!msg) return 'ALLOW';
  const m = String(msg);
  if (/evaluation error|Null value|undefined on object|maximum of \d+ expressions|Type error/i.test(m)) return 'EVAL_ERROR';
  if (/PERMISSION_DENIED|Missing or insufficient permissions/i.test(m)) return 'CLEAN_DENY';
  return 'OTHER';
}

// ---------------------------------------------------------------------------
// 4. FIXTURES — identical payload shape to the emulator probes (a99/a96)
// ---------------------------------------------------------------------------
const PERMS_AUTHORIZED = ['sales:read', 'sales:write', 'sales:approve', 'inventory:read', 'inventory:write'];
const PERMS_UNAUTHORIZED = ['sales:read', 'reports:read', 'reports:export'];

/** salesOrderReservationId() — verbatim from src/services/SalesService.ts:195-197 */
const salesOrderReservationId = (soId, stockLevelId) =>
  `${soId.length}:${soId}:${stockLevelId.length}:${stockLevelId}`;

function reservationPayload(id, uid, over = {}) {
  return {
    id,
    salesOrderId: 'SO-F401EXT',
    salesOrderNumber: 'SO-F401EXT-0001',
    productId: 'PRD-F401EXT',
    warehouseId: 'WH-F401EXT',
    stockLevelId: 'PRD-F401EXT_WH-F401EXT',
    originalQuantity: 10,
    reservedQuantity: 10,
    consumedQuantity: 0,
    releasedQuantity: 0,
    status: 'active',
    createdAt: ClientTimestamp.now(),
    updatedAt: ClientTimestamp.now(),
    createdBy: uid,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// MAIN
// ---------------------------------------------------------------------------
async function main() {
  const deploy = process.argv.includes('--deploy');
  const { projectId, creds, rules } = preflight();
  const snap = snapshot(rules);
  const prodCmp = compareToProduction(rules);
  const runId = `${RUN_TAG}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  console.log('=== F4-01 EXTERNAL VERIFICATION ===');
  console.log(`  project            : ${projectId}`);
  console.log(`  ruleset            : ${snap.rulesetPath}`);
  console.log(`  ruleset sha256     : ${snap.rulesetSha256}`);
  console.log(`  identical to prod  : ${prodCmp.identicalToProduction}`);
  console.log(`  deploy             : ${deploy ? 'YES (--deploy)' : 'no (rules assumed already published)'}`);
  console.log(`  run id             : ${runId}`);

  // --- QUOTA GUARD: must pass BEFORE any credential is used or any write ---
  // Projected cost for the 5 probes + 2 role docs + 2 users + scoped cleanup.
  // Reads are deliberately generous: every rules evaluation calls roleDoc().
  const PROJECTED = { reads: 200, writes: 40, deletes: 8 };
  {
    const { guardRealFirestoreRun } = await import(pathToFileURL(resolve(HERE, '..', 'lib', 'firestoreQuotaGuard.mjs')).href);
    guardRealFirestoreRun({
      projectId,
      estimated: PROJECTED,
      purpose: 'F4-01 real-Firestore verification (5 probes, minimal)',
      allowProduction: false,
    });
    console.log(`  quota guard        : ALLOW (projected ${JSON.stringify(PROJECTED)})`);
  }

  const adminApp = initializeApp({ projectId, credential: cert(creds) }, 'f401-admin');
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp);

  const createdDocs = [];
  const track = (col, id) => createdDocs.push({ col, id });
  const results = { meta: { runId, projectId, ...snap, ...prodCmp, deployed: deploy }, probes: [] };

  // --- optional, explicit deployment -------------------------------------
  if (deploy) {
    console.log('\n  Deploying ruleset to the disposable project...');
    // Deployment is intentionally delegated to the Firebase CLI so no
    // programmatic rules-publish path can ever target the wrong project.
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync('firebase', ['deploy', '--only', 'firestore:rules', '--project', projectId,
      '--config', JSON.stringify({ firestore: { rules: snap.rulesetPath } })], { stdio: 'inherit', shell: true });
    if (r.status !== 0) { console.error('  rules deployment FAILED — aborting before any data write.'); process.exit(3); }
    results.meta.rulesDeployed = true;
  }

  // --- deterministic identities ------------------------------------------
  const roleAuthorized = `${runId}-authorized`;
  const roleUnauthorized = `${runId}-unauthorized`;
  const uidAuthorized = `${runId}-uid-auth`;
  const uidUnauthorized = `${runId}-uid-unauth`;

  await db.collection('roles').doc(roleAuthorized).set({
    name: roleAuthorized, isSystem: false, isActive: true, permissions: PERMS_AUTHORIZED,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  track('roles', roleAuthorized);
  await db.collection('roles').doc(roleUnauthorized).set({
    name: roleUnauthorized, isSystem: false, isActive: true, permissions: PERMS_UNAUTHORIZED,
    createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  track('roles', roleUnauthorized);

  for (const [uid, roleId] of [[uidAuthorized, roleAuthorized], [uidUnauthorized, roleUnauthorized]]) {
    const u = await adminAuth.createUser({ uid, email: `${uid}@f401-ext.invalid`, password: `Aa1!${runId}` });
    await adminAuth.setCustomUserClaims(u.uid, { roleId });
    track('users', uid);
  }

  // --- client sessions with the exact `roleId` claim shape ---------------
  const mkClient = async (name, uid) => {
    const app = initClientApp({ projectId, apiKey: 'demo-f401-ext-key' }, name);
    const auth = getClientAuth(app);
    await signInWithCustomToken(auth, await adminAuth.createCustomToken(uid));
    return { app, fs: getClientFs(app) };
  };
  const authed = await mkClient('f401-auth', uidAuthorized);
  const denied = await mkClient('f401-unauth', uidUnauthorized);

  const attempt = async (fs, col, id, data) => {
    try { await setDoc(doc(fs, col, id), data); return { outcome: 'ALLOW', raw: '' }; }
    catch (e) { const raw = String(e?.message ?? e); return { outcome: classify(raw), raw }; }
  };
  const attemptUpdate = async (fs, col, id, data) => {
    try { await updateDoc(doc(fs, col, id), data); return { outcome: 'ALLOW', raw: '' }; }
    catch (e) { const raw = String(e?.message ?? e); return { outcome: classify(raw), raw }; }
  };

  const record = (id, question, expect, r, extra = {}) => {
    const pass = r.outcome === expect;
    results.probes.push({ id, question, expected: expect, observed: r.outcome, pass, rawError: r.raw, ...extra });
    console.log(`  [${pass ? 'PASS' : 'FAIL'}] ${id} ${question}`);
    console.log(`         expected=${expect} observed=${r.outcome}`);
    if (r.raw) console.log(`         raw: ${r.raw.replace(/\s+/g, ' ').slice(0, 300)}`);
  };

  // Q1 unauthorized CREATE -> CLEAN DENY
  {
    const id = `${runId}-q1`;
    const r = await attempt(denied.fs, 'inventory_reservations', id, reservationPayload(id, uidUnauthorized));
    record('Q1', 'Unauthorized reservation CREATE -> CLEAN DENY?', 'CLEAN_DENY', r,
      { identity: { uid: uidUnauthorized, roleId: roleUnauthorized, roleDocExists: true } });
  }
  // Q2 malformed CREATE -> CLEAN DENY
  {
    const id = `${runId}-q2`;
    const r = await attempt(authed.fs, 'inventory_reservations', id,
      reservationPayload(id, uidAuthorized, { originalQuantity: -5, reservedQuantity: -5 }));
    record('Q2', 'Malformed reservation CREATE (negative qty) -> CLEAN DENY?', 'CLEAN_DENY', r,
      { identity: { uid: uidAuthorized, roleId: roleAuthorized, roleDocExists: true } });
  }
  // Q3 valid CREATE -> ALLOW
  {
    const id = `${runId}-q3`;
    const r = await attempt(authed.fs, 'inventory_reservations', id, reservationPayload(id, uidAuthorized));
    record('Q3', 'Valid reservation CREATE -> ALLOW?', 'ALLOW', r,
      { identity: { uid: uidAuthorized, roleId: roleAuthorized, roleDocExists: true } });
    if (r.outcome === 'ALLOW') track('inventory_reservations', id);
  }
  // Q4 the exact write confirmSalesOrder performs -> accepted
  {
    const soId = `${runId}-so`;
    const stockLevelId = 'PRD-F401EXT_WH-F401EXT';
    const id = salesOrderReservationId(soId, stockLevelId);
    const r = await attempt(authed.fs, 'inventory_reservations', id, reservationPayload(id, uidAuthorized, { salesOrderId: soId }));
    record('Q4', 'confirmSalesOrder reservation write (salesOrderReservationId derivation) -> accepted?', 'ALLOW', r,
      { reservationId: id, derivation: 'salesOrderReservationId(soId, stockLevelId) verbatim from SalesService.ts:195-197',
        scopeNote: 'Validates the RULES layer of the confirmation write only; it is not the full business flow.' });
    if (r.outcome === 'ALLOW') track('inventory_reservations', id);
  }
  // Q5 valid UPDATE on the Q3 document -> ALLOW (only reservedQuantity, in the hasOnly allow-list)
  {
    const id = `${runId}-q3`;
    const snap = await getDoc(doc(authed.fs, 'inventory_reservations', id));
    if (!snap.exists()) {
      record('Q5', 'Existing valid reservation UPDATE -> succeeds?', 'ALLOW', { outcome: 'SKIPPED', raw: 'Q3 did not create the document' },
        { note: 'precondition failed: Q3 document absent' });
    } else {
      const r = await attemptUpdate(authed.fs, 'inventory_reservations', id,
        { reservedQuantity: 5, consumedQuantity: 5, updatedAt: ClientTimestamp.now() });
      record('Q5', 'Existing valid reservation UPDATE (reserved+consumed only) -> succeeds?', 'ALLOW', r);
    }
  }

  // --- verdict -------------------------------------------------------------
  const allPass = results.probes.every((p) => p.pass);
  results.verdict = {
    allPass,
    cleanDenyProven: results.probes.find((p) => p.id === 'Q1')?.pass === true,
    conclusion: allPass
      ? 'REAL FIRESTORE DOES NOT REPRODUCE THE EMULATOR EVAL_ERROR — F4-01 reqs 2 and 3 are PROVEN.'
      : (results.probes.find((p) => p.id === 'Q1')?.observed === 'EVAL_ERROR'
        ? 'REAL FIRESTORE ALSO EMITS EVAL_ERROR — a genuine rules defect; remediation scope must be re-derived against real semantics.'
        : 'MIXED / INCONCLUSIVE — inspect rawError before concluding.'),
  };

  // --- scoped cleanup: ONLY documents this harness created -----------------
  const cleanup = [];
  for (const d of createdDocs) {
    try { await db.collection(d.col).doc(d.id).delete(); cleanup.push({ ...d, deleted: true }); }
    catch (e) { cleanup.push({ ...d, deleted: false, error: String(e?.message ?? e) }); }
  }
  results.cleanup = cleanup;

  const outDir = resolve(HERE, 'results');
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const outFile = resolve(outDir, `${runId}.json`);
  writeFileSync(outFile, JSON.stringify(results, null, 2), 'utf8');

  console.log(`\n  VERDICT: ${results.verdict.conclusion}`);
  console.log(`  allPass=${allPass}`);
  console.log(`  cleanup: ${cleanup.filter((c) => c.deleted).length}/${cleanup.length} harness documents deleted`);
  console.log(`  result JSON: ${outFile}`);

  await deleteApp(adminApp);
  await deleteApp(authed.app);
  await deleteApp(denied.app);
  process.exit(allPass ? 0 : 1);
}

main().catch((e) => { console.error('[F4-01 EXTERNAL] harness error:', e); process.exit(4); });
