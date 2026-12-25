#!/usr/bin/env node
/**
 * EMERGENCY CLEANUP for run tag PRODFEAT-20260928-k6e7s.
 *
 * The verification run was terminated before its own cleanup phase executed
 * (an output-pipeline truncation killed the process), leaving tagged fixtures
 * behind. This script removes ONLY documents whose ID contains the exact run
 * tag, plus the two tagged auth users the harness created. It refuses to touch
 * anything untagged, and refuses to operate on any singleton document id.
 *
 * It performs a targeted, known-id deletion - no scans, no queries.
 */
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, deleteApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const PROJECT = 'elhamd-erp-b755a';
const TAG = 'PRODFEAT-20260928-k6e7s';

const die = (m) => { console.error(`ABORT: ${m}`); process.exit(2); };

// Every collection the harness wrote to, from WORKFLOWS + the two seeded roles.
const COLLECTIONS = [
  'roles',
  'stocktakes', 'rfqs', 'work_centers', 'price_lists', 'inspection_plans',
  'cost_centers', 'accounts', 'depreciation_runs', 'notifications',
  'stock_bin_balances', 'stock_levels',
];
const AUTH_UIDS = [`${TAG}-admin`, `${TAG}-ro`];

/** IDs the harness could have created: <TAG>-<col> and <TAG>-<col>-unauth. */
function candidateIds(col) {
  if (col === 'roles') return [`${TAG}-role-admin`, `${TAG}-role-ro`];
  return [`${TAG}-${col}`, `${TAG}-${col}-unauth`];
}

const app = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) }, 'cleanup');
const db = getFirestore(app);
const auth = getAuth(app);

let deleted = 0, absent = 0, authDeleted = 0, authAbsent = 0;

for (const col of COLLECTIONS) {
  for (const id of candidateIds(col)) {
    // Hard guards: only ever touch an id carrying the exact run tag.
    if (!id.includes(TAG)) die(`refusing untagged id ${col}/${id}`);
    if (id === 'default') die('refusing singleton');
    const snap = await db.collection(col).doc(id).get();
    if (!snap.exists) { absent++; continue; }
    await db.collection(col).doc(id).delete();
    deleted++;
    console.log(`  deleted ${col}/${id}`);
    const after = await db.collection(col).doc(id).get();
    if (after.exists) die(`STILL PRESENT after delete: ${col}/${id}`);
  }
}

for (const uid of AUTH_UIDS) {
  if (!uid.includes(TAG)) die(`refusing untagged uid ${uid}`);
  try {
    await auth.getUser(uid);
    await auth.deleteUser(uid);
    authDeleted++;
    console.log(`  deleted auth user ${uid}`);
  } catch (e) {
    if (String(e?.code) === 'auth/user-not-found') { authAbsent++; continue; }
    die(`auth cleanup failed for ${uid}: ${e?.message ?? e}`);
  }
}

await deleteApp(app);
console.log('');
console.log(`cleanup complete: firestore deleted=${deleted} already-absent=${absent}; auth deleted=${authDeleted} already-absent=${authAbsent}`);
console.log(`run tag ${TAG}: no tagged fixture should remain.`);
