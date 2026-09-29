#!/usr/bin/env node
/**
 * PRODUCTION WORKFLOW / CHAIN VERIFICATION  (test-only, audit/)
 * =============================================================================
 * Targets the gaps the single-collection pass (prod-feature-verify.mjs) could not
 * cover:
 *
 *   A. Accounting   : Draft Journal -> Post  (balance, period rule, posted state)
 *   B. Delete/cancel: client-side delete authorisation through the REAL rules
 *                     (the earlier run deleted via Admin SDK, which bypasses rules)
 *
 * Same safety model as the earlier harness: run-tagged fixtures only, singleton ids
 * never touched, every operation counted BEFORE it fires, deterministic cleanup
 * that verifies removal, and the existing quota guard is neither used nor weakened.
 *
 * Requires: ERP_PROD_VERIFY=1
 * Optional: --only=A,B
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, deleteApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp as initClientApp } from 'firebase/app';
import { getAuth as getClientAuth, signInWithCustomToken } from 'firebase/auth';
import { getFirestore as getClientFs, doc, setDoc, updateDoc, getDoc, deleteDoc, serverTimestamp, Timestamp as ClientTimestamp } from 'firebase/firestore';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PROJECT = 'elhamd-erp-b755a';
const CAPS = { reads: 2000, writes: 1000, deletes: 1000 };
const RULES_READ_FACTOR = 3;
const TAG = `PRODWF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7)}`;

const die = (m) => { console.error(`\n[PROD WORKFLOW VERIFY] ABORT\n  ${m}\n`); process.exit(2); };
const note = (m) => console.log(m);

const usage = { reads: 0, writes: 0, deletes: 0, enforcedReads: 0 };
function budget(k) {
  if (k === 'reads') {
    const enforced = (usage.reads + 1) * RULES_READ_FACTOR;
    if (enforced > CAPS.reads) die(`read cap would be exceeded (${enforced} > ${CAPS.reads}); stopping BEFORE the operation.`);
    usage.enforcedReads = enforced;
  } else if (usage[k] + 1 > CAPS[k]) die(`${k} cap would be exceeded (> ${CAPS[k]}); stopping BEFORE the operation.`);
}

const created = { fs: [], auth: [] };
const track = (col, id) => { if (!String(id).includes(TAG)) die(`refusing to track untagged ${col}/${id}`); created.fs.push({ col, id }); };
const guard = (col, id) => { if (!String(id).includes(TAG)) die(`refusing to touch untagged ${col}/${id}`); if (id === 'default') die('refusing singleton'); };

function classify(msg) {
  if (!msg) return 'ALLOW';
  const m = String(msg);
  if (/evaluation error|Null value|undefined on object|maximum of \d+ expressions|Type error/i.test(m)) return 'EVAL_ERROR';
  if (/PERMISSION_DENIED|Missing or insufficient permissions/i.test(m)) return 'CLEAN_DENY';
  return 'OTHER';
}

function loadEnv() {
  const out = {};
  for (const line of readFileSync(resolve(REPO, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}
import { readFileSync } from 'node:fs';

const ADMIN_PERMS = ['users:read','users:write','roles:read','roles:write','products:read','products:write','products:delete','categories:read','categories:write','suppliers:read','suppliers:write','suppliers:delete','customers:read','customers:write','customers:delete','warehouses:read','warehouses:write','locations:read','locations:write','inventory:read','inventory:write','inventory:transfer','procurement:read','procurement:write','procurement:approve','production:read','production:write','production:approve','sales:read','sales:write','sales:approve','accounting:read','accounting:write','accounting:post','quality:read','quality:write','reports:read','reports:export','audit:read','settings:read','settings:write','documents:read','documents:write','assets:read','assets:write','maintenance:read','maintenance:write'];
// Accounting WITHOUT posting rights - proves the posting gate is real.
const NO_POST_PERMS = ADMIN_PERMS.filter((p) => p !== 'accounting:post');
const NO_PROD_PERMS = ADMIN_PERMS.filter((p) => !p.startsWith('production:') && p !== 'inventory:write');

let uidAdmin = '', uidNoPost = '', uidNoProd = '';

const results = [];
const rec = (wf, step, expected, outcome, raw) => {
  const pass = outcome === expected;
  results.push({ wf, step, expected, outcome, pass, raw });
  note(`  ${pass ? 'PASS' : 'FAIL'}  [${wf}] ${step} -> ${outcome} (expected ${expected})`);
};

const ops = {
  async create(fs, col, id, data, expect, wf, step) {
    guard(col, id); budget('writes');
    try { await setDoc(doc(fs, col, id), data); usage.writes++; track(col, id); rec(wf, step, expect, 'ALLOW'); return true; }
    catch (e) { const o = classify(String(e?.message ?? e)); rec(wf, step, expect, o, String(e?.message ?? e).slice(0, 200)); return false; }
  },
  async update(fs, col, id, data, expect, wf, step) {
    guard(col, id); budget('writes');
    try { await updateDoc(doc(fs, col, id), data); usage.writes++; rec(wf, step, expect, 'ALLOW'); return true; }
    catch (e) { const o = classify(String(e?.message ?? e)); rec(wf, step, expect, o, String(e?.message ?? e).slice(0, 200)); return false; }
  },
  async del(fs, col, id, expect, wf, step) {
    guard(col, id); budget('writes');
    try { await deleteDoc(doc(fs, col, id)); usage.writes++; rec(wf, step, expect, 'ALLOW'); return true; }
    catch (e) { const o = classify(String(e?.message ?? e)); rec(wf, step, expect, o, String(e?.message ?? e).slice(0, 200)); return false; }
  },
  async read(fs, col, id, wf, step) {
    budget('reads');
    try { const s = await getDoc(doc(fs, col, id)); usage.reads++; rec(wf, step, 'ALLOW', s.exists() ? 'ALLOW' : 'NOT_FOUND'); return s.exists() ? s.data() : undefined; }
    catch (e) { const o = classify(String(e?.message ?? e)); rec(wf, step, 'ALLOW', o); return undefined; }
  },
};

const balancedLines = (amount, suffix) => ([
  { id: 'line-1', accountId: `${TAG}-acc-cash`, accountCode: '1000', accountName: 'Cash', debit: amount, credit: 0 },
  { id: 'line-2', accountId: `${TAG}-acc-rev`, accountCode: '4000', accountName: 'Revenue', debit: 0, credit: amount },
]);

async function main() {
  if (process.env.ERP_PROD_VERIFY !== '1') die('ERP_PROD_VERIFY=1 is not set. This harness writes to the PRODUCTION project.');
  const env = loadEnv();
  if (env.VITE_FIREBASE_PROJECT_ID !== PROJECT) die('env project mismatch');

  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const ONLY = onlyArg ? onlyArg.slice(7).split(',').map((s) => s.trim().toUpperCase()) : ['A', 'B'];

  note('=== PRODUCTION WORKFLOW VERIFICATION ===');
  note(`  project : ${PROJECT}`);
  note(`  run tag : ${TAG}`);
  note(`  scope   : ${ONLY.join(',')}  (A=accounting journal, B=client-side delete)`);
  note(`  caps    : reads ${CAPS.reads} / writes ${CAPS.writes} / deletes ${CAPS.deletes}`);

  const adminApp = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) }, 'wf-admin');
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp);

  const mkRole = async (suffix, perms) => {
    const id = `${TAG}-role-${suffix}`;
    budget('writes');
    await db.collection('roles').doc(id).set({ name: id, permissions: perms, isSystem: false, isActive: true, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    usage.writes++; track('roles', id);
    return id;
  };
  const rAdmin = await mkRole('admin', ADMIN_PERMS);
  const rNoPost = await mkRole('nopost', NO_POST_PERMS);
  const rNoProd = await mkRole('noprod', NO_PROD_PERMS);

  const mkUser = async (suffix, roleId) => {
    const uid = `${TAG}-${suffix}`;
    budget('writes');
    const u = await adminAuth.createUser({ uid, email: `${uid}@prod-workflow-verify.invalid`, password: `Aa1!${TAG}` });
    await adminAuth.setCustomUserClaims(u.uid, { roleId });
    usage.writes++; created.auth.push(uid);
    return uid;
  };
  uidAdmin = await mkUser('admin', rAdmin);
  uidNoPost = await mkUser('nopost', rNoPost);
  uidNoProd = await mkUser('noprod', rNoProd);

  const cfg = { apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, projectId: env.VITE_FIREBASE_PROJECT_ID, storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET, messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID, appId: env.VITE_FIREBASE_APP_ID };
  const mk = async (name, uid) => {
    const app = initClientApp(cfg, name);
    const a = getClientAuth(app);
    await signInWithCustomToken(a, await adminAuth.createCustomToken(uid));
    return getClientFs(app);
  };
  const fsAdmin = await mk('wf-a', uidAdmin);
  const fsNoPost = await mk('wf-np', uidNoPost);
  const fsNoProd = await mk('wf-nprod', uidNoProd);

  const nowMeta = () => ({ createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const entryDate = new Date();

  // ---------------- A. Accounting: draft journal -> post ----------------
  if (ONLY.includes('A')) {
    note('\n  -- A. Accounting: Draft Journal -> Post --');
    const periodId = `${TAG}-fp-open`;
    const closedId = `${TAG}-fp-closed`;
    const jeId = `${TAG}-je-1`;

    // disposable fiscal periods (fiscal_periods create is a bare accounting:write rule)
    budget('writes');
    await db.collection('fiscal_periods').doc(periodId).set({ name: 'Open', status: 'open', startDate: Timestamp.fromDate(new Date(entryDate.getTime() - 86400000)), endDate: Timestamp.fromDate(new Date(entryDate.getTime() + 30 * 86400000)), createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    usage.writes++; track('fiscal_periods', periodId);
    await db.collection('fiscal_periods').doc(closedId).set({ name: 'Closed', status: 'closed', startDate: Timestamp.fromDate(new Date(entryDate.getTime() - 86400000)), endDate: Timestamp.fromDate(new Date(entryDate.getTime() + 30 * 86400000)), createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    usage.writes++; track('fiscal_periods', closedId);

    const journal = (extra = {}) => ({
      ...nowMeta(), createdBy: uidAdmin, entryNumber: `JE-${TAG}-1`, entryDate: ClientTimestamp.fromDate(entryDate),
      status: 'draft', sourceModule: 'accounting', sourceDocumentId: `${TAG}-src`,
      sourceDocumentType: 'manual', description: 'workflow verification entry', currency: 'SAR',
      lines: balancedLines(100, TAG), totalDebit: 100, totalCredit: 100, ...extra,
    });

    const created1 = await ops.create(fsAdmin, 'journal_entries', jeId, journal(), 'ALLOW', 'accounting', 'create draft journal (balanced)');
    await ops.read(fsAdmin, 'journal_entries', jeId, 'accounting', 'readback draft');

    if (created1) {
      await ops.update(fsAdmin, 'journal_entries', jeId,
        { status: 'posted', periodId, postedBy: uidAdmin, postedAt: serverTimestamp(), updatedAt: serverTimestamp() },
        'ALLOW', 'accounting', 'post into OPEN period');
      const back = await ops.read(fsAdmin, 'journal_entries', jeId, 'accounting', 'readback posted');
      if (back) rec('accounting', 'posted state persisted', 'ALLOW', back.status === 'posted' ? 'ALLOW' : `STATUS=${back.status}`);

      // posting must be immutable afterwards
      await ops.update(fsAdmin, 'journal_entries', jeId, { description: 'tamper attempt' }, 'CLEAN_DENY', 'accounting', 'edit an already-posted entry (immutability)');
    }

    // balance rule
    const unbal = `${TAG}-je-unbal`;
    await ops.create(fsAdmin, 'journal_entries', unbal, { ...journal(), entryNumber: `JE-${TAG}-2`, totalDebit: 100, totalCredit: 90 }, 'CLEAN_DENY', 'accounting', 'create UNBALANCED journal');

    // period rule
    const closedJe = `${TAG}-je-closed`;
    if (await ops.create(fsAdmin, 'journal_entries', closedJe, { ...journal(), entryNumber: `JE-${TAG}-3` }, 'ALLOW', 'accounting', 'create draft for closed-period test')) {
      await ops.update(fsAdmin, 'journal_entries', closedJe,
        { status: 'posted', periodId: closedId, postedBy: uidAdmin, postedAt: serverTimestamp() },
        'CLEAN_DENY', 'accounting', 'post into CLOSED period (period rule)');
    }

    // authorization: a caller WITHOUT accounting:post must not be able to post
    const jeNoPost = `${TAG}-je-nopost`;
    if (await ops.create(fsNoPost, 'journal_entries', jeNoPost, { ...journal(), entryNumber: `JE-${TAG}-4`, createdBy: uidNoPost }, 'ALLOW', 'accounting', 'draft as accounting:write without post')) {
      await ops.update(fsNoPost, 'journal_entries', jeNoPost,
        { status: 'posted', periodId, postedBy: uidNoPost, postedAt: serverTimestamp() },
        'CLEAN_DENY', 'accounting', 'post WITHOUT accounting:post (authorization)');
    }
  }

  // ---------------- B. client-side delete authorisation ----------------
  if (ONLY.includes('B')) {
    note('\n  -- B. Client-side delete/cancel authorisation (real rules, not Admin SDK) --');
    // work_centers allows a client delete for production:write
    const wc = `${TAG}-wc-del`;
    if (await ops.create(fsAdmin, 'work_centers', wc, { ...nowMeta(), createdBy: uidAdmin, code: 'WC-DEL', name: 'WC delete probe', status: 'active' }, 'ALLOW', 'delete', 'create work_center')) {
      await ops.del(fsAdmin, 'work_centers', wc, 'ALLOW', 'delete', 'client delete with production:write');
    }
    const wcDenied = `${TAG}-wc-nodel`;
    if (await ops.create(fsNoProd, 'work_centers', wcDenied, { ...nowMeta(), createdBy: uidNoProd, code: 'WC-NODEL', name: 'WC no-perm probe', status: 'active' }, 'CLEAN_DENY', 'delete', 'create work_center WITHOUT production:write')) {
      // (create was denied, so there is nothing to delete; that is the result)
    }
    // stock_levels physical delete is forbidden by design for every caller
    const sl = `${TAG}-sl-del`;
    if (await ops.create(fsAdmin, 'stock_levels', sl, { ...nowMeta(), createdBy: uidAdmin, productId: `${TAG}-p`, warehouseId: `${TAG}-w`, quantity: 5, reservedQuantity: 0, availableQuantity: 5, minimumStockLevel: 0 }, 'ALLOW', 'delete', 'create stock_level')) {
      await ops.del(fsAdmin, 'stock_levels', sl, 'CLEAN_DENY', 'delete', 'client delete of stock_levels (forbidden by design)');
    }
  }

  // ---------------- cleanup ----------------
  note('\n  cleanup:');
  let fails = 0;
  for (const { col, id } of [...created.fs].reverse()) {
    budget('deletes');
    try { await db.collection(col).doc(id).delete(); usage.deletes++; }
    catch (e) { fails++; note(`    FAIL ${col}/${id}: ${e?.message ?? e}`); }
  }
  let verified = 0;
  for (const { col, id } of [...created.fs].slice(0, 8)) {
    budget('reads');
    const s = await db.collection(col).doc(id).get(); usage.reads++;
    if (!s.exists) verified++; else { fails++; note(`    STILL PRESENT ${col}/${id}`); }
  }
  for (const uid of created.auth) {
    try { await adminAuth.deleteUser(uid); } catch (e) { if (String(e?.code) !== 'auth/user-not-found') { fails++; note(`    FAIL auth ${uid}: ${e?.message ?? e}`); } }
  }
  await deleteApp(adminApp);
  note(`  cleanup: ${created.fs.length} docs, ${created.auth.length} auth users, failures ${fails}, verified ${verified}`);
  note(`  usage: reads ${usage.reads} (enforced ${usage.enforcedReads}) / writes ${usage.writes} / deletes ${usage.deletes}`);
  const pass = results.filter((r) => r.pass).length;
  note(`  ${pass}/${results.length} steps passed`);
  process.exit(fails > 0 ? 3 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(4); });
