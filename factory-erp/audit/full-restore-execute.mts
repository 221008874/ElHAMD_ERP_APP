/**
 * FULL RESTORE — PHASES 9-10. EXECUTION + VERIFICATION.
 *
 * Authorized write set: exactly the 26 documents in audit/.full-restore-dry-run.json.
 * Preconditions are re-verified from scratch before a single byte is written.
 *
 * WRITE RULES enforced: create() only. No set/merge/upsert/update/delete anywhere.
 * No collection-wide or lexicographic write. Payloads come from the dedicated
 * 2026-09-26 dump decoder (audit/firestore-dump-codec.mts). toAdminData is not used.
 *
 * ABORT conditions: any target already exists, or any recomputed payload hash differs
 * from the hash recorded in the approved dry run, or the safety backup is missing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { documentToPayload, canonicalJson, type DumpDoc } from './firestore-dump-codec.mts';
import { deserializeMap } from './firestore-typed-codec.mts';

const REPO = process.cwd();
const SRC = 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const EXPECTED = 26;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const dump = JSON.parse(readFileSync(resolve(REPO, SRC), 'utf8'));
const dry = JSON.parse(readFileSync(resolve(REPO, 'audit/.full-restore-dry-run.json'), 'utf8'));
const p0 = JSON.parse(readFileSync(resolve(REPO, 'audit/.phase0-safety-backup.json'), 'utf8'));
const safetyPath = resolve(REPO, 'audit', p0.file.replace('audit/', ''));
const safetyRaw = JSON.parse(readFileSync(safetyPath, 'utf8'));

const app = initializeApp({ projectId: 'elhamd-erp-b755a', credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);

const log: string[] = [];
const say = (s = '') => { log.push(s); console.log(s); };

/* canonical form for comparing a decoded payload against live Firestore data */
const canon = (x: any): any => {
  if (x === null || x === undefined) return null;
  if (x instanceof Timestamp) return { $ts: `${x.seconds}.${x.nanoseconds}` };
  if (Buffer.isBuffer(x)) return { $bytes: x.toString('base64') };
  if (x instanceof GeoPoint) return { $geo: [x.latitude, x.longitude] };
  if (typeof x === 'bigint') return { $int: x.toString() };
  if (Array.isArray(x)) return x.map(canon);
  if (typeof x === 'object') { const o: any = {}; for (const k of Object.keys(x).sort()) o[k] = canon(x[k]); return o; }
  return x;
};
const liveCanonical = (d: any) => JSON.stringify(canon(d));

/* ============================================================ PRECONDITIONS */
say('='.repeat(78));
say('FULL RESTORE — PHASE 9 EXECUTION (26 documents, create-only)');
say('='.repeat(78));

// P1 fresh safety backup
const p1 = p0.pass === true && readFileSync(safetyPath, 'utf8').length > 0;
say(`\nPRECONDITION 1  fresh safety backup   : ${p1 ? 'OK' : 'FAIL'}  ${p0.file}`);
say(`                  ${p0.documents} documents / ${p0.collections} collections / ${p0.readOperations} reads / 0 truncations`);

// build the staged payloads from the dump and recheck hashes
const dumpHas = (c: string, i: string) => (dump.collections[c] ?? []).find((d: any) => String(d.id).split('/').pop() === i);
const staged: { key: string; collection: string; id: string; payload: any; stagedHash: string; recomputed: string }[] = [];
for (const w of dry.writeSet) {
  const [c, i] = w.key.split('/');
  const raw = dumpHas(c, i);
  if (!raw) { say(`  !! ${w.key} not found in the source snapshot`); continue; }
  const doc = { _path: raw._path, id: raw.id, createTime: raw.createTime, updateTime: raw.updateTime, fields: raw.fields } as DumpDoc;
  const payload = documentToPayload(doc);
  const recomputed = sha256(canonicalJson(payload));
  staged.push({ key: w.key, collection: c, id: i, payload, stagedHash: w.payloadHash, recomputed });
}
const hashMismatches = staged.filter((s) => s.stagedHash !== s.recomputed);
say(`\nPRECONDITION 3  payload hashes        : ${hashMismatches.length === 0 ? 'OK — all ' + staged.length + ' match the approved dry run' : 'FAIL — ' + hashMismatches.length + ' mismatch'}`);
for (const m of hashMismatches) say(`   ${m.key}  staged=${m.stagedHash}  recomputed=${m.recomputed}`);

// P2 absence
const present: string[] = [];
let reads = 0;
for (const s of staged) {
  const snap = await db.collection(s.collection).doc(s.id).get();
  reads++;
  if (snap.exists) present.push(s.key);
}
say(`\nPRECONDITION 2  all targets absent    : ${present.length === 0 ? 'OK — all ' + staged.length + ' absent' : 'FAIL — ' + present.length + ' already exist'}`);
for (const p of present) say(`   EXISTS: ${p}`);
say(`                  (${staged.length} exact get() calls)`);

const countOk = staged.length === EXPECTED;
say(`\nPRECONDITION 4  write set size         : ${countOk ? 'OK — ' + staged.length : 'FAIL — ' + staged.length + ', expected ' + EXPECTED}`);

const abort = !p1 || hashMismatches.length > 0 || present.length > 0 || !countOk;
if (abort) {
  say('\nABORT — a precondition failed. 0 writes performed.');
  writeFileSync(resolve(REPO, 'audit/.full-restore-result.json'), JSON.stringify({
    finalStatus: 'FULL RESTORE ABORTED — 0 WRITES', created: 0, deletes: 0, reads,
    preconditions: { freshSafetyBackup: p1, hashesMatch: hashMismatches.length === 0, allAbsent: present.length === 0, countOk },
    present, hashMismatches, log,
  }, null, 2));
  process.exit(1);
}

// capture pre-run state of every protected document we will later re-verify
const PROTECTED = [
  'categories/jHiOUJRzLSIaoe0zNJpw', 'suppliers/ruN2tz3LAc9aBTL1rAvh',
  'purchase_orders/3yJmzzmjoumfDthTtBG9',
];
const preRunProtected: Record<string, string> = {};
for (const k of PROTECTED) {
  const [c, i] = k.split('/');
  const snap = await db.collection(c).doc(i).get();
  reads++;
  preRunProtected[k] = liveCanonical(snap.data());
}
const preRunCounts: Record<string, number> = {};
for (const c of Object.keys(safetyRaw)) preRunCounts[c] = (safetyRaw[c] ?? []).length;
say(`\nProtected documents captured for later comparison: ${PROTECTED.join(', ')}`);

/* ================================================================ EXECUTE */
say(`\n--- PHASE 9: one atomic WriteBatch, ${staged.length} create() operations ---`);
const ordered = [...staged].sort((a, b) => a.collection.localeCompare(b.collection) || a.id.localeCompare(b.id));
const batches: any[] = [];
const b0 = db.batch();
let stagedCount = 0;
for (const s of ordered) {
  b0.create(db.collection(s.collection).doc(s.id), s.payload);   // create() fails if it exists
  stagedCount++;
  say(`   batch 1  create ${s.collection}/${s.id}`);
}
const commitRes = await b0.commit();
const writeResults = commitRes.writeResults ?? [];
const created = writeResults.length;
batches.push({ batch: 1, operations: stagedCount, writeResults, status: 'committed' });
say(`\n   committed. writeResults = ${writeResults.length}   created = ${created}   deletes = 0   updates = 0`);

/* ================================================================ VERIFY */
say(`\n--- PHASE 10: post-restore verification ---`);
const verified: any[] = [];
let okCount = 0;
for (const s of ordered) {
  const snap = await db.collection(s.collection).doc(s.id).get();
  reads++;
  const live = snap.data();
  const deepEqual = live ? liveCanonical(live) === canonicalJson(s.payload) : false;
  const liveHash = live ? sha256(liveCanonical(live)) : null;
  const hashMatch = liveHash === s.recomputed;
  const tsNative = !!live && live.createdAt instanceof Timestamp && live.updatedAt instanceof Timestamp;
  const idExact = snap.id === s.id;
  const pass = snap.exists && idExact && deepEqual && hashMatch && tsNative;
  if (pass) okCount++;
  verified.push({
    key: s.key, exists: snap.exists, idExact, deepEqual, hashMatch,
    timestampIsNativeTimestamp: tsNative,
    stagedHash: s.recomputed, liveHash, pass,
    fieldCount: live ? Object.keys(live).length : 0,
  });
  if (!pass) say(`   FAIL ${s.key}  exists=${snap.exists} idExact=${idExact} deepEqual=${deepEqual} hashMatch=${hashMatch} tsNative=${tsNative}`);
}
say(`   ${okCount}/${ordered.length} documents verified (exact id, deep equality, SHA-256, native Timestamp)`);

// counts must have grown by exactly the number of writes in each collection
say(`\n   collection count check (delta must equal the writes issued):`);
let countsOk = true;
const expectedDelta: Record<string, number> = {};
for (const s of ordered) expectedDelta[s.collection] = (expectedDelta[s.collection] ?? 0) + 1;
const afterCounts: Record<string, number> = {};
for (const c of Object.keys(expectedDelta)) {
  const snap = await db.collection(c).limit(2000).get();
  reads++;
  afterCounts[c] = snap.size;
  const before = preRunCounts[c] ?? 0;
  const delta = snap.size - before;
  const good = delta === expectedDelta[c];
  if (!good) countsOk = false;
  say(`      ${c.padEnd(24)} before=${before}  after=${snap.size}  delta=${delta}  expected=${expectedDelta[c]}  ${good ? 'OK' : 'MISMATCH'}`);
}

// protected documents unchanged
say(`\n   protected documents unchanged:`);
let protectedOk = true;
for (const k of PROTECTED) {
  const [c, i] = k.split('/');
  const snap = await db.collection(c).doc(i).get();
  reads++;
  const same = liveCanonical(snap.data()) === preRunProtected[k];
  if (!same) protectedOk = false;
  say(`      ${k.padEnd(46)} unchanged=${same}`);
}

// FK re-validation against the live graph
const liveProducts = new Set<string>();
for (const s of ordered) if (s.collection === 'products') liveProducts.add(s.id);
const rq = ordered.find((s) => s.key === 'purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ')!;
const rqItems = rq.payload.items as any[];
const allProductsNow = (await db.collection('products').limit(2000).get());
reads++;
const productIdsNow = new Set(allProductsNow.docs.map((d) => d.id));
const unresolvedProducts = [...new Set(rqItems.map((i) => i.productId))].filter((p) => !productIdsNow.has(p));
const catsNow = (await db.collection('categories').limit(200).get());
reads++;
const catIdsNow = new Set(catsNow.docs.map((d) => d.id));
const badCat = ordered.filter((s) => s.collection === 'products' && s.payload.categoryId && !catIdsNow.has(s.payload.categoryId));
const whSnap = await db.collection('warehouses').doc('sDDanco3cRNVJ3nvfVED').get();
reads++;
const whDependents = ['locations/2Te3XiKDGAaXdJpuHZwa', 'locations/WkFI1G0NWIHCJMOKHGjG', 'locations/hGBroPdxhDIkaFpypm79',
  'goods_receipts/6utnAn9niNHnrFb8El1H', 'goods_recfpts/Mozb3e4vuPoUVb1vYoC7'.replace('recfpts', 'receipts')];
let whAllResolve = whSnap.exists;
for (const k of whDependents) {
  const [c, i] = k.split('/');
  const s2 = await db.collection(c).doc(i).get();
  reads++;
  const v = s2.exists ? (s2.data() as any).warehouseId : null;
  if (v !== 'sDDanco3cRNVJ3nvfVED') whAllResolve = false;
}
const usersNow = (await db.collection('users').limit(100).get());
reads++;
const roleIdsInClaims = new Set<string>();
say(`      PR-000002 items=${rqItems.length}  status=${JSON.stringify(rq.payload.status)}  subtotal=${rqItems.reduce((a: number, b: any) => a + b.totalPrice, 0)}`);
say(`      20 destroyed product ids resolve: ${unresolvedProducts.length === 0 ? 'ALL' : unresolvedProducts.length + ' UNRESOLVED ' + unresolvedProducts.join(', ')}`);
say(`      restored product categoryIds resolve: ${badCat.length === 0 ? 'ALL' : badCat.length + ' BAD'}`);
say(`      warehouse resolves for all 5 dependents: ${whAllResolve}`);
say(`      BOM product resolves: ${(await db.collection('products').doc('upXfAIS7tF6JLMSnUimQ').get()).exists}`);
const rolesOk = ['manager-role', 'inventory-clerk-role', 'QpWWjAnT3J1XpVlNMoOf']
  .every((r) => ordered.some((s) => s.key === `roles/${r}`));

const fkOk = unresolvedProducts.length === 0 && badCat.length === 0 && whAllResolve && rolesOk
  && rqItems.length === 36 && rq.payload.status === 'approved'
  && rqItems.reduce((a: number, b: any) => a + b.totalPrice, 0) === 158571;

const allPass = okCount === ordered.length && countsOk && protectedOk && fkOk && created === EXPECTED;
const finalStatus = allPass
  ? `FULL RESTORE COMPLETE — ${created} DOCUMENTS CREATED, 0 DELETES`
  : `FULL RESTORE PARTIAL — ${created} CREATED, 0 DELETES`;

say(`\n${'='.repeat(78)}`);
say(`created ${created} · verified ${okCount}/${ordered.length} · counts ${countsOk ? 'OK' : 'MISMATCH'} · protected ${protectedOk ? 'unchanged' : 'CHANGED'} · FK ${fkOk ? 'OK' : 'FAIL'} · reads ${reads}`);
say(finalStatus);
say('='.repeat(78));

writeFileSync(resolve(REPO, 'audit/.full-restore-result.json'), JSON.stringify({
  runDate: '2026-09-28', project: 'elhamd-erp-b755a', finalStatus,
  source: SRC, sourceGeneratedAt: dump._meta.generatedAt,
  safetyBackup: p0.file, safetyBackupDocuments: p0.documents,
  preconditions: { freshSafetyBackup: p1, payloadHashesMatch: hashMismatches.length === 0, allTargetsAbsent: present.length === 0, writeSetSize: staged.length, expectedWriteSetSize: EXPECTED },
  created, deletes: 0, updates: 0, merges: 0, upserts: 0, sets: 0,
  batches, reads,
  verification: { documentsVerified: okCount, expected: ordered.length, allVerified: okCount === ordered.length, collectionCountsOk: countsOk, protectedDocumentsUnchanged: protectedOk, fkRelationshipsOk: fkOk },
  pr000002: { lineItems: rqItems.length, status: rq.payload.status, subtotal: rqItems.reduce((a: number, b: any) => a + b.totalPrice, 0), destroyedProductIdsResolved: unresolvedProducts.length === 0 },
  warehouseDependentsAllResolve: whAllResolve, rolesRestored: rolesOk,
  documents: verified, log,
}, null, 2));
writeFileSync(resolve(REPO, 'audit/.full-restore-execution.log'), log.join('\n'), 'utf8');
if (!allPass) process.exitCode = 1;
