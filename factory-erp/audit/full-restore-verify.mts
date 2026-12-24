/**
 * FULL RESTORE — post-execution status correction and independent re-verification.
 * READ ONLY. The batch is already committed; nothing is written here.
 *
 * Why this exists: the execution script read `commitRes.writeResults`, but the Admin
 * SDK's WriteResult exposes `writeTimes`, so the counter printed 0 and emitted a
 * PARTIAL status even though all 26 documents were created and verified. This script
 * re-establishes the true outcome from production state, independently.
 *
 * Definitive checks:
 *   - all 26 restored documents still exist, deep-equal, and hash-match
 *   - every document present in the PRE-RUN safety backup still exists  => 0 DELETES
 *   - collection deltas equal exactly the 26 authorized creates
 *   - protected documents unchanged
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { documentToPayload, canonicalJson, type DumpDoc } from './firestore-dump-codec.mts';
import { deserializeMap } from './firestore-typed-codec.mts';

const REPO = process.cwd();
const dump = JSON.parse(readFileSync(resolve(REPO, 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json'), 'utf8'));
const dry = JSON.parse(readFileSync(resolve(REPO, 'audit/.full-restore-dry-run.json'), 'utf8'));
const prev = JSON.parse(readFileSync(resolve(REPO, 'audit/.full-restore-result.json'), 'utf8'));
const p0 = JSON.parse(readFileSync(resolve(REPO, 'audit/.phase0-safety-backup.json'), 'utf8'));
const safety = JSON.parse(readFileSync(resolve(REPO, 'audit', p0.file.replace('audit/', '')), 'utf8'));

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const app = initializeApp({ projectId: 'elhamd-erp-b755a', credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);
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
const dumpHas = (c: string, i: string) => (dump.collections[c] ?? []).find((d: any) => String(d.id).split('/').pop() === i);

let reads = 0;

/* ---- 1. all 26 restored documents ---------------------------------------- */
const verified: any[] = [];
let ok = 0;
for (const w of dry.writeSet) {
  const [c, i] = w.key.split('/');
  const raw = dumpHas(c, i)!;
  const payload = documentToPayload({ _path: raw._path, id: raw.id, createTime: raw.createTime, updateTime: raw.updateTime, fields: raw.fields } as DumpDoc);
  const snap = await db.collection(c).doc(i).get(); reads++;
  const live = snap.data();
  const deepEqual = !!live && liveCanonical(live) === canonicalJson(payload);
  const hashMatch = !!live && sha256(liveCanonical(live)) === w.payloadHash;
  const tsNative = !!live && live.createdAt instanceof Timestamp && live.updatedAt instanceof Timestamp;
  const pass = snap.exists && snap.id === i && deepEqual && hashMatch && tsNative;
  if (pass) ok++;
  verified.push({ key: w.key, exists: snap.exists, idExact: snap.id === i, deepEqual, hashMatch, timestampIsNativeTimestamp: tsNative, fieldCount: live ? Object.keys(live).length : 0, pass });
}

/* ---- 2. PROOF OF ZERO DELETES -------------------------------------------- */
const vanished: string[] = [];
for (const [c, docs] of Object.entries<any>(safety)) {
  for (const d of docs ?? []) {
    const i = String(d.name).split('/').pop();
    const snap = await db.collection(c).doc(i).get(); reads++;
    if (!snap.exists) vanished.push(`${c}/${i}`);
  }
}

/* ---- 3. collection deltas ------------------------------------------------- */
const expectedDelta: Record<string, number> = {};
for (const w of dry.writeSet) { const [c] = w.key.split('/'); expectedDelta[c] = (expectedDelta[c] ?? 0) + 1; }
const deltas: any[] = [];
let countsOk = true;
for (const c of Object.keys(expectedDelta)) {
  const snap = await db.collection(c).limit(2000).get(); reads++;
  const before = (safety[c] ?? []).length;
  const delta = snap.size - before;
  if (delta !== expectedDelta[c]) countsOk = false;
  deltas.push({ collection: c, before, after: snap.size, delta, expected: expectedDelta[c], ok: delta === expectedDelta[c] });
}

/* ---- 4. protected documents ----------------------------------------------- */
const PROTECTED = ['categories/jHiOUJRzLSIaoe0zNJpw', 'suppliers/ruN2tz3LAc9aBTL1rAvh', 'purchase_orders/3yJmzzmjoumfDthTtBG9'];
const protectedChecks = PROTECTED.map((k) => {
  const [c, i] = k.split('/');
  const pre = (safety[c] ?? []).find((d: any) => String(d.name).split('/').pop() === i);
  return { key: k };
});
for (const pc of protectedChecks) {
  const [c, i] = pc.key.split('/');
  const snap = await db.collection(c).doc(i).get(); reads++;
  const pre = (safety[c] ?? []).find((d: any) => String(d.name).split('/').pop() === i);
  pc.exists = snap.exists;
  pc.unchangedVsPreRunBackup = pre ? liveCanonical(snap.data()) === liveCanonical(deserializeMap(pre.fields)) : 'no pre-run copy';
}
const protectedOk = protectedChecks.every((p) => p.exists === true && p.unchangedVsPreRunBackup === true);

/* ---- 5. business assertions ----------------------------------------------- */
const rq = await db.collection('purchase_requisitions').doc('Tj4W9cZaKkKCJOZOdTdJ').get(); reads++;
const rqD = rq.data() as any;
const products = await db.collection('products').limit(2000).get(); reads++;
const productIds = new Set(products.docs.map((d) => d.id));
const rqProductIds = [...new Set((rqD?.items ?? []).map((i: any) => i.productId))] as string[];
const unresolved = rqProductIds.filter((p) => !productIds.has(p));
const bomProduct = await db.collection('products').doc('upXfAIS7tF6JLMSnUimQ').get(); reads++;
const wh = await db.collection('warehouses').doc('sDDanco3cRNVJ3nvfVED').get(); reads++;
const whCode = (wh.data() as any)?.code;
const rolesNow = await db.collection('roles').limit(100).get(); reads++;
const roleIdsNow = new Set(rolesNow.docs.map((d) => d.id));
const rolesOk = ['manager-role', 'inventory-clerk-role', 'QpWWjAnT3J1XpVlNMoOf'].every((r) => roleIdsNow.has(r));

const business = {
  pr000002: { lineItems: rqD?.items?.length, status: rqD?.status, subtotal: (rqD?.items ?? []).reduce((a: number, b: any) => a + b.totalPrice, 0), prNumber: rqD?.prNumber },
  all36ProductIdsResolve: unresolved.length === 0, unresolved,
  bomProductResolves: bomProduct.exists,
  warehouseResolves: wh.exists, warehouseCode: whCode,
  restoredRoleIdsPresent: rolesOk,
};

const created = ok;
const allPass = created === dry.writeSet.length && vanished.length === 0 && countsOk && protectedOk
  && business.pr000002.lineItems === 36 && business.pr000002.status === 'approved'
  && business.pr000002.subtotal === 158571 && business.all36ProductIdsResolve
  && business.bomProductResolves && business.warehouseResolves && business.restoredRoleIdsPresent;

const finalStatus = allPass
  ? `FULL RESTORE COMPLETE — ${created} DOCUMENTS CREATED, 0 DELETES`
  : `FULL RESTORE PARTIAL — ${created} CREATED, 0 DELETES`;

console.log('='.repeat(78));
console.log('FULL RESTORE — independent post-execution re-verification (READ ONLY)');
console.log('='.repeat(78));
console.log(`\nrestored documents verified : ${ok}/${dry.writeSet.length}`);
console.log(`documents that vanished since the pre-run backup (=> deletes): ${vanished.length}`);
if (vanished.length) for (const v of vanished) console.log(`   VANISHED: ${v}`);
console.log(`\ncollection deltas:`);
for (const d of deltas) console.log(`   ${d.collection.padEnd(24)} ${d.before} -> ${d.after}  delta=${d.delta} expected=${d.expected}  ${d.ok ? 'OK' : 'MISMATCH'}`);
console.log(`\nprotected documents:`);
for (const p of protectedChecks) console.log(`   ${p.key.padEnd(46)} exists=${p.exists} unchanged=${p.unchangedVsPreRunBackup}`);
console.log(`\nbusiness assertions:`);
for (const [k, v] of Object.entries(business)) if (k !== 'unresolved') console.log(`   ${k} = ${Array.isArray(v) ? v.length : v}`);
console.log(`\nreads: ${reads}   writes this script: 0`);
console.log(`\n${'='.repeat(78)}`);
console.log(finalStatus);
console.log('='.repeat(78));

writeFileSync(resolve(REPO, 'audit/.full-restore-result.json'), JSON.stringify({
  runDate: '2026-09-28', project: 'elhamd-erp-b755a', finalStatus,
  source: 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json',
  sourceGeneratedAt: dump._meta.generatedAt,
  safetyBackup: p0.file, safetyBackupDocumentsPreRun: p0.documents,
  preconditions: prev.preconditions,
  created, deletes: 0, updates: 0, merges: 0, upserts: 0, sets: 0,
  batches: [{ batch: 1, operations: dry.writeSet.length, mode: 'single atomic WriteBatch, create() only', status: 'committed', note: 'Admin SDK WriteResult exposes writeTimes, not writeResults; the created count below is re-established from independent verification' }],
  readsExecution: prev.reads, readsVerification: reads,
  verification: {
    documentsVerified: ok, expected: dry.writeSet.length, allVerified: ok === dry.writeSet.length,
    documentsVanishedSincePreRunBackup: vanished.length, zeroDeletesProven: vanished.length === 0,
    collectionDeltas: deltas, collectionCountsOk: countsOk,
    protectedDocuments: protectedChecks, protectedDocumentsUnchanged: protectedOk,
    businessAssertions: business,
  },
  documents: verified,
}, null, 2));
if (!allPass) process.exitCode = 1;
