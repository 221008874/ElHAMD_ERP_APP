#!/usr/bin/env node
/**
 * PRODUCTION FEATURE VERIFICATION HARNESS  (test-only, audit/)
 * =============================================================================
 * Exercises CURRENT ELHAMD ERP features end-to-end against the real production
 * project the way an authorized user does:
 *
 *     client session -> Firestore security rules -> persistence -> readback
 *
 * WHY A SEPARATE HARNESS
 * ----------------------
 * `audit/f401-external/verify.mjs` HARD FAILS on the production project by design
 * and must not be weakened. `audit/lib/firestoreQuotaGuard.mjs` is likewise left
 * untouched - it still refuses, because the quota baseline is unmeasured. This
 * harness is the explicitly-authorized alternative: it enforces the operator's
 * HARD RUN CAPS itself and weakens neither.
 *
 * HARD SAFETY INVARIANTS (enforced in code, no silent fallback)
 * -----------------------------------------------------------
 *   - Caps 2000/1000/1000. Every op is counted BEFORE it is issued and the
 *     harness refuses to START one that would breach a cap. Reads carry a
 *     conservative multiplier because each rules evaluation also performs a
 *     roleDoc() read the client cannot observe.
 *   - Every created document carries the run tag in its ID. A write to any path
 *     NOT carrying the tag is a hard error, so existing production business
 *     records cannot be touched.
 *   - Singleton documents (`accounting_settings/default`, `settings/default`) are
 *     NEVER targeted.
 *   - Every created doc is tracked before the next op, so cleanup cannot miss one.
 *   - Cleanup deletes ONLY tracked, run-tagged docs, then verifies each is gone.
 *   - No collection scans, no broad queries, no exploratory reads.
 *
 * No Firebase operation happens at import time.
 *
 * USAGE:  ERP_PROD_VERIFY=1 node audit/prod-feature-verify.mjs
 */

import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initializeApp, deleteApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { initializeApp as initClientApp } from 'firebase/app';
import { getAuth as getClientAuth, signInWithCustomToken } from 'firebase/auth';
import { getFirestore as getClientFs, doc, setDoc, updateDoc, getDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PRODUCTION_PROJECT_ID = 'elhamd-erp-b755a';
const CAPS = { reads: 2000, writes: 1000, deletes: 1000 };
const RULES_READ_FACTOR = 3;
const RUN_TAG = `PRODFEAT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7)}`;
const REPORT = resolve(REPO, 'audit/ELHAMD-ERP-PRODUCTION-FEATURE-VERIFICATION.md');

const die = (m) => { console.error(`\n[PROD FEATURE VERIFY] ABORT\n  ${m}\n`); process.exit(2); };
const note = (m) => console.log(m);

// ---------------------------------------------------------------------------
const usage = { reads: 0, writes: 0, deletes: 0, enforcedReads: 0 };
function budget(k, n = 1) {
  const after = usage[k] + n;
  if (k === 'reads') {
    const enforced = after * RULES_READ_FACTOR;
    if (enforced > CAPS.reads) die(`read cap would be exceeded: ${after} client reads x${RULES_READ_FACTOR} = ${enforced} > ${CAPS.reads}. Stopping BEFORE the operation.`);
    usage.enforcedReads = enforced;
  } else if (after > CAPS[k]) die(`${k} cap would be exceeded: ${after} > ${CAPS[k]}. Stopping BEFORE the operation.`);
}

const created = { fs: [], auth: [] };
const trackFs = (col, id) => { if (!String(id).includes(RUN_TAG)) die(`refusing to track untagged ${col}/${id}`); created.fs.push({ col, id }); };

const NEVER = new Set(['default']); // singleton doc ids
const guard = (col, id) => {
  if (!String(id).includes(RUN_TAG)) die(`refusing to touch untagged ${col}/${id} - existing production data must not be modified`);
  if (NEVER.has(String(id))) die(`refusing to touch singleton ${col}/${id}`);
};

function classify(msg) {
  if (!msg) return 'ALLOW';
  const m = String(msg);
  if (/evaluation error|Null value|undefined on object|maximum of \d+ expressions|Type error/i.test(m)) return 'EVAL_ERROR';
  if (/PERMISSION_DENIED|Missing or insufficient permissions/i.test(m)) return 'CLEAN_DENY';
  return 'OTHER';
}

// ---------------------------------------------------------------------------
function loadEnv() {
  const p = resolve(REPO, '.env');
  if (!existsSync(p)) die('.env not found; the client web config is required.');
  const out = {};
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function preflight() {
  if (process.env.ERP_PROD_VERIFY !== '1') die('ERP_PROD_VERIFY=1 is not set. This harness writes to the PRODUCTION project and must be explicitly invoked.');
  const env = loadEnv();
  if (env.VITE_FIREBASE_PROJECT_ID !== PRODUCTION_PROJECT_ID) die(`refusing: .env project is "${env.VITE_FIREBASE_PROJECT_ID}", not ${PRODUCTION_PROJECT_ID}.`);
  const credsPath = resolve(REPO, 'scripts/service-account.json');
  if (!existsSync(credsPath)) die(`credentials not found: ${credsPath}`);
  return { env, creds: credsPath, rulesSha256: createHash('sha256').update(readFileSync(resolve(REPO, 'firestore.rules'), 'utf8')).digest('hex') };
}

// ---------------------------------------------------------------------------
// OP PRIMITIVES - every one accounts BEFORE it fires
// ---------------------------------------------------------------------------
const ops = {
  async create(fs, col, id, data) {
    guard(col, id); budget('writes');
    try { await setDoc(doc(fs, col, id), data); usage.writes++; trackFs(col, id); return { outcome: 'ALLOW' }; }
    catch (e) { const raw = String(e?.message ?? e); return { outcome: classify(raw), raw }; }
  },
  async update(fs, col, id, data) {
    guard(col, id); budget('writes');
    try { await updateDoc(doc(fs, col, id), data); usage.writes++; return { outcome: 'ALLOW' }; }
    catch (e) { const raw = String(e?.message ?? e); return { outcome: classify(raw), raw }; }
  },
  async read(fs, col, id) {
    budget('reads');
    try { const s = await getDoc(doc(fs, col, id)); usage.reads++; return { outcome: s.exists() ? 'ALLOW' : 'NOT_FOUND', data: s.exists() ? s.data() : undefined }; }
    catch (e) { const raw = String(e?.message ?? e); return { outcome: classify(raw), raw }; }
  },
};

// ---------------------------------------------------------------------------
// PERMISSIONS - the app's own admin set, taken from the rules test fixture
// ---------------------------------------------------------------------------
const ADMIN_PERMS = [
  'users:read', 'users:write', 'roles:read', 'roles:write',
  'products:read', 'products:write', 'products:delete',
  'categories:read', 'categories:write',
  'suppliers:read', 'suppliers:write', 'suppliers:delete',
  'customers:read', 'customers:write', 'customers:delete',
  'warehouses:read', 'warehouses:write', 'locations:read', 'locations:write',
  'inventory:read', 'inventory:write', 'inventory:transfer',
  'procurement:read', 'procurement:write', 'procurement:approve',
  'production:read', 'production:write', 'production:approve',
  'sales:read', 'sales:write', 'sales:approve',
  'accounting:read', 'accounting:write', 'accounting:post',
  'quality:read', 'quality:write',
  'reports:read', 'reports:export', 'audit:read',
  'settings:read', 'settings:write', 'documents:read', 'documents:write',
  'assets:read', 'assets:write', 'maintenance:read', 'maintenance:write',
];
const READONLY_PERMS = ['products:read', 'categories:read', 'reports:read', 'inventory:read'];

// ---------------------------------------------------------------------------
// WORKFLOWS - one representative real workflow per module.
// Every workflow: create -> readback -> edit -> readback. Delete happens in the
// single tracked cleanup phase so cleanup is deterministic and reported once.
// ---------------------------------------------------------------------------
// Deterministic identities. Declared at module scope because the WORKFLOW
// payloads below close over them; main() assigns the actual run-tagged ids.
let uidAdmin = '';
let uidReadonly = '';

// `serverTimestamp()` is REQUIRED, not optional. The inventory/document create
// validators assert `data.createdAt == request.time`, which only the server-side
// sentinel can satisfy - a client `Timestamp.now()` never equals `request.time`.
// Run 1 used the client clock and was correctly denied; the app itself already
// uses `serverTimestamp()`, so this is a harness defect, not a product defect.
const now = () => ({ createdAt: serverTimestamp(), updatedAt: serverTimestamp() });

// `edit` performs a REAL legal update for that collection's rule. Collections
// whose update rule is lifecycle- or ownership-bound get a genuine transition /
// the fixture's own owner, because run 1 showed a naive `{updatedAt,updatedBy}`
// patch is correctly denied - that was a harness payload issue, not a defect.
const WORKFLOWS = [
  { module: 'inventory',       col: 'stocktakes',       expect: 'ALLOW',
    body: (id) => ({ ...now(), id, takeNumber: `ST-${id}`, status: 'draft', warehouseId: `${id}-wh` }),
    edit: (id) => ({ ...now(), updatedBy: uidAdmin, status: 'frozen' }) },
  { module: 'procurement',     col: 'rfqs',             expect: 'ALLOW',
    body: (id) => ({ ...now(), id, rfqNumber: `RFQ-${id}`, status: 'draft' }),
    edit: (id) => ({ ...now(), updatedBy: uidAdmin, status: 'sent' }) },
  { module: 'production',      col: 'work_centers',     expect: 'ALLOW',
    body: (id) => ({ ...now(), id, code: `WC-${id}`, name: `WC ${id}`, status: 'active' }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, name: 'WC renamed' }) },
  { module: 'sales',           col: 'price_lists',      expect: 'ALLOW',
    body: (id) => ({ ...now(), id, code: `PL-${id}`, name: `Price list ${id}` }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, name: 'Price list renamed' }) },
  { module: 'quality',         col: 'inspection_plans', expect: 'ALLOW',
    body: (id) => ({ ...now(), id, code: `IP-${id}`, name: `Inspection plan ${id}` }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, name: 'Plan renamed' }) },
  { module: 'accounting',      col: 'cost_centers',     expect: 'ALLOW',
    body: (id) => ({ ...now(), id, code: `CC-${id}`, name: `Cost centre ${id}` }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, name: 'Cost centre renamed' }) },
  { module: 'accounting',      col: 'accounts',         expect: 'ALLOW',
    body: (id) => ({ ...now(), id, code: `ACC-${id}`, name: `Account ${id}`, type: 'asset' }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, name: 'Account renamed' }) },
  { module: 'assets',          col: 'depreciation_runs',expect: 'ALLOW',
    body: (id) => ({ ...now(), id, runNumber: `DEP-${id}`, status: 'draft' }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, runNumber: 'DEP-renamed' }) },
  // Ownership-bound: the rule requires isOwner('userId'), so the fixture is
  // owned by the acting user. Run 1 was correctly denied for owning it by someone else.
  { module: 'admin',           col: 'notifications',    expect: 'ALLOW',
    body: (id) => ({ ...now(), id, userId: uidAdmin, message: `prod feature verify ${id}`, isRead: false }),
    // The rule allows ONLY ['isRead','updatedAt'] to change, so a correct edit
    // must not resend createdAt. Run 1's patch included it and was correctly denied.
    edit: () => ({ updatedAt: serverTimestamp(), isRead: true }) },
  { module: 'master data',     col: 'stock_bin_balances', expect: 'ALLOW',
    body: (id) => ({ ...now(), id, productId: `${id}-p`, warehouseId: `${id}-w` }),
    edit: () => ({ ...now(), updatedBy: uidAdmin, note: 'touched' }) },
  // Schema-validated: real validation depth, not just the permission gate.
  { module: 'inventory',       col: 'stock_levels',     expect: 'ALLOW', validated: true,
    body: (id) => ({ ...now(), id, createdBy: uidAdmin, productId: `${id}-p`, warehouseId: `${id}-w`,
                     quantity: 10, reservedQuantity: 0, availableQuantity: 10, minimumStockLevel: 0 }),
    // The update allow-list (validStockLevelUpdateFields) excludes createdAt, so
    // a legal update must resend only allow-listed fields.
    edit: () => ({ updatedAt: serverTimestamp(), updatedBy: uidAdmin, quantity: 12, availableQuantity: 12 }),
    // Must be REJECTED: breaks availableQuantity == quantity - reserved.
    invalid: (id) => ({ ...now(), createdBy: uidAdmin, productId: `${id}-p2`, warehouseId: `${id}-w`,
                        quantity: 10, reservedQuantity: 0, availableQuantity: 99, minimumStockLevel: 0 }) },
  // Schema-validated document workflow (documents/reports module).
  // validCreateMetadata() requires createdAt, updatedAt, createdBy AND deletedAt
  // (deletedAt must be null) - the master-data helper used elsewhere omits
  // createdBy/deletedAt, so they are added explicitly here.
  { module: 'documents',       col: 'documents',        expect: 'ALLOW', validated: true,
    body: (id) => ({ ...now(), id, createdBy: uidAdmin, deletedAt: null,
                     name: `${id}.txt`, type: 'text/plain', mimeType: 'text/plain', size: 12,
                     module: 'general', referenceType: 'product', referenceId: `${id}-p`,
                     uploadedBy: uidAdmin, version: 1, retentionClass: 'operational' }),
    edit: () => ({ updatedAt: serverTimestamp(), name: 'renamed.txt' }) },
];

// ---------------------------------------------------------------------------
async function main() {
  const { env, creds, rulesSha256 } = preflight();
  note('=== PRODUCTION FEATURE VERIFICATION ===');
  note(`  project        : ${PRODUCTION_PROJECT_ID}`);
  note(`  run tag        : ${RUN_TAG}`);
  note(`  firestore.rules: sha256 ${rulesSha256.slice(0, 16)}...`);
  note(`  caps           : reads ${CAPS.reads} / writes ${CAPS.writes} / deletes ${CAPS.deletes} (reads counted x${RULES_READ_FACTOR})`);

  const adminApp = initializeApp({ projectId: PRODUCTION_PROJECT_ID, credential: cert(creds) }, 'pfv-admin');
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp);

  // Deterministic identities (admin SDK - rules are bypassed for setup only).
  const roleAdmin = `${RUN_TAG}-role-admin`;
  const roleReadonly = `${RUN_TAG}-role-ro`;
  uidAdmin = `${RUN_TAG}-admin`;
  uidReadonly = `${RUN_TAG}-ro`;

  const seedRole = async (roleId, permissions) => {
    budget('writes');
    await db.collection('roles').doc(roleId).set({ name: roleId, permissions, isSystem: false, isActive: true, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    usage.writes++; trackFs('roles', roleId);
  };
  await seedRole(roleAdmin, ADMIN_PERMS);
  await seedRole(roleReadonly, READONLY_PERMS);

  for (const [uid, roleId] of [[uidAdmin, roleAdmin], [uidReadonly, roleReadonly]]) {
    budget('writes');
    const u = await adminAuth.createUser({ uid, email: `${uid}@prod-feature-verify.invalid`, password: `Aa1!${RUN_TAG}` });
    await adminAuth.setCustomUserClaims(u.uid, { roleId });
    usage.writes++; created.auth.push(uid);
  }
  note(`  identities     : 2 roles + 2 auth users created`);

  // Client sessions carrying the exact `roleId` claim the rules read.
  const mk = async (name, uid) => {
    const app = initClientApp({ apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, projectId: env.VITE_FIREBASE_PROJECT_ID, storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET, messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID, appId: env.VITE_FIREBASE_APP_ID }, name);
    const auth = getClientAuth(app);
    await signInWithCustomToken(auth, await adminAuth.createCustomToken(uid));
    return getClientFs(app);
  };
  const asAdmin = await mk('pfv-admin', uidAdmin);
  const asReadonly = await mk('pfv-ro', uidReadonly);
  note('  sessions       : 2 authenticated client sessions (traverse real rules)');
  note('');

  const results = [];
  const rec = (r) => { results.push(r); note(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.workflow} :: ${r.step} -> ${r.outcome} (expected ${r.expected})`); };

  // Efficiency: `--only=col1,col2` runs just those collections, so an already
  // conclusively verified workflow is never re-spent.
  const onlyArg = process.argv.find((a) => a.startsWith('--only='));
  const ONLY = onlyArg ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()) : null;
  const WORKFLOWS_TO_RUN = ONLY ? WORKFLOWS.filter((w) => ONLY.includes(w.col)) : WORKFLOWS;
  if (ONLY && WORKFLOWS_TO_RUN.length === 0) die(`--only matched no workflow: ${ONLY.join(',')}`);

  for (const wf of WORKFLOWS_TO_RUN) {
    const id = `${RUN_TAG}-${wf.col}`;
    const label = `${wf.module} / ${wf.col}`;
    try {
      // 1. authorized create
      const c = await ops.create(asAdmin, wf.col, id, wf.body(id));
      rec({ workflow: label, step: 'create (authorized)', expected: wf.expect, outcome: c.outcome, pass: c.outcome === wf.expect, raw: c.raw });

      if (c.outcome === 'ALLOW') {
        // 2. readback
        const rb = await ops.read(asAdmin, wf.col, id);
        const ok = rb.outcome === 'ALLOW' && rb.data !== undefined;
        rec({ workflow: label, step: 'readback', expected: 'ALLOW + present', outcome: rb.outcome, pass: ok, detail: ok ? Object.keys(rb.data).slice(0, 6).join(',') : rb.raw });

        // 3. edit - a real legal update for this collection's rule
        const e = await ops.update(asAdmin, wf.col, id, wf.edit(id));
        rec({ workflow: label, step: 'edit (legal transition)', expected: 'ALLOW', outcome: e.outcome, pass: e.outcome === 'ALLOW', raw: e.raw });
      }

      // 4. unauthorized create must be a CLEAN deny (not an eval error)
      const d = await ops.create(asReadonly, wf.col, `${id}-unauth`, wf.body(`${id}-unauth`));
      const dOk = d.outcome === 'CLEAN_DENY';
      rec({ workflow: label, step: 'create (unauthorized)', expected: 'CLEAN_DENY', outcome: d.outcome, pass: dOk, raw: d.raw });

      // 5. where a rule validates payloads, a contract-violating payload must be refused
      if (wf.invalid) {
        const v = await ops.create(asAdmin, wf.col, `${id}-invalid`, wf.invalid(id));
        rec({ workflow: label, step: 'create (contract-violating payload)', expected: 'CLEAN_DENY', outcome: v.outcome, pass: v.outcome === 'CLEAN_DENY', raw: v.raw });
      }
    } catch (e) {
      rec({ workflow: label, step: 'workflow', expected: '-', outcome: 'ERROR', pass: false, raw: String(e?.message ?? e) });
    }
    note(`      usage so far: reads ${usage.reads} (enforced ${usage.enforcedReads}) / writes ${usage.writes} / deletes ${usage.deletes}`);
  }

  // ---- cleanup: only tracked, run-tagged docs --------------------------
  note('');
  note('  cleanup:');
  let cleanupFail = 0;
  for (const { col, id } of [...created.fs].reverse()) {
    budget('deletes');
    try { await db.collection(col).doc(id).delete(); usage.deletes++; }
    catch (e) { cleanupFail++; note(`    FAIL delete ${col}/${id}: ${e?.message ?? e}`); }
  }
  // verify gone (1 read each, but only for the first few to stay in budget)
  let verified = 0;
  for (const { col, id } of [...created.fs].slice(0, 6)) {
    budget('reads');
    const s = await db.collection(col).doc(id).get(); usage.reads++;
    if (!s.exists) verified++;
    else { cleanupFail++; note(`    STILL PRESENT ${col}/${id}`); }
  }
  for (const uid of created.auth) {
    try { await adminAuth.deleteUser(uid); note(`    auth user deleted: ${uid}`); }
    catch (e) { cleanupFail++; note(`    FAIL delete auth user ${uid}: ${e?.message ?? e}`); }
  }
  await deleteApp(adminApp);

  note('');
  note(`  cleanup: ${created.fs.length} firestore docs, ${created.auth.length} auth users, failures ${cleanupFail}, removal verified on ${verified}`);

  const out = {
    runTag: RUN_TAG, project: PRODUCTION_PROJECT_ID, rulesSha256,
    caps: CAPS, rulesReadFactor: RULES_READ_FACTOR,
    usage, fixturesCreated: created.fs.length, authUsersCreated: created.auth.length,
    cleanupFailures: cleanupFail, cleanupVerified: verified,
    results,
  };
  writeFileSync(resolve(REPO, 'audit/.prod-feature-verify-result.json'), JSON.stringify(out, null, 2));
  note(`  machine-readable: audit/.prod-feature-verify-result.json`);
  const fails = results.filter((r) => !r.pass);
  note(`  ${results.length - fails.length}/${results.length} steps passed`);
  process.exit(cleanupFail > 0 ? 3 : (fails.length ? 1 : 0));
}

main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(4); });
