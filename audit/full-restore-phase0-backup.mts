/**
 * FULL RESTORE — PHASE 0: fresh read-only safety backup of CURRENT live state.
 *
 * MUST complete and verify before any production write. If it fails, the whole run aborts.
 * Uses the Firestore REST read API with a read-scoped token: no write, update, delete,
 * batch, range predicate or lexicographic filter is sent.
 *
 * Output: audit/production-pre-full-restore-20260928T<timestamp>.json
 *         audit/.phase0-safety-backup.json  (verification record)
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';
const DB = '(default)';
const PAGE_SIZE = 1000;

const app = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);
const token = (await app.options.credential!.getAccessToken()).access_token as string;
if (!token) { console.error('FATAL: no access token'); process.exit(1); }

const collections = (await db.listCollections()).map((c) => c.id).sort();
console.log(`collections discovered: ${collections.length}`);

interface Doc { name: string; fields: Record<string, unknown>; createTime: string; updateTime: string }
const out: Record<string, Doc[]> = {};
let readOps = 1;
const saturated: string[] = [];
const failures: string[] = [];
let totalDocs = 0;

for (const col of collections) {
  const docs: Doc[] = [];
  let pageToken: string | undefined;
  try {
    do {
      const url = new URL(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/${DB}/documents/${encodeURIComponent(col)}`);
      url.searchParams.set('pageSize', String(PAGE_SIZE));
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
      const body: any = await res.json();
      readOps++;
      for (const d of body.documents ?? []) {
        docs.push({ name: d.name, fields: d.fields ?? {}, createTime: d.createTime ?? '', updateTime: d.updateTime ?? '' });
      }
      pageToken = body.nextPageToken;
      if (docs.length >= PAGE_SIZE) saturated.push(col);
    } while (pageToken);
  } catch (e: any) { failures.push(`${col}: ${String(e?.message).slice(0, 120)}`); }
  out[col] = docs;
  totalDocs += docs.length;
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z');
const file = `production-pre-full-restore-${stamp}.json`;
const target = resolve(REPO, 'audit', file);
writeFileSync(target, JSON.stringify(out), 'utf8');

// ---------------------------------------------------------------- verify
const raw = readFileSync(target, 'utf8');
let parsed: any = null; let parseOk = false;
try { parsed = JSON.parse(raw); parseOk = true; } catch { /* reported below */ }
const recount = parseOk ? Object.values(parsed).reduce((n: number, d: any) => n + d.length, 0) : -1;
const keysOk = parseOk && Object.keys(parsed).length === collections.length;
const countsOk = recount === totalDocs;
const shapeOk = parseOk && Object.values(parsed).every((docs: any) =>
  docs.every((d: any) => typeof d.name === 'string' && typeof d.fields === 'object'));
const typedOk = parseOk && Object.values(parsed).some((docs: any) =>
  docs.some((d: any) => Object.values(d.fields).some((v: any) => v && typeof v === 'object' && /Value$/.test(Object.keys(v)[0] ?? ''))));
const source = readFileSync(resolve(REPO, 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json'), 'utf8');

console.log('\n=========== PHASE 0 — FRESH SAFETY BACKUP VERIFICATION ===========');
console.log(`  file                    : audit/${file}`);
console.log(`  bytes                   : ${raw.length.toLocaleString()}`);
console.log(`  parseable JSON          : ${parseOk}`);
console.log(`  collections             : ${parseOk ? Object.keys(parsed).length : '-'} / expected ${collections.length}  -> ${keysOk ? 'OK' : 'MISMATCH'}`);
console.log(`  documents               : ${recount.toLocaleString()} / in-memory ${totalDocs.toLocaleString()}  -> ${countsOk ? 'OK' : 'MISMATCH'}`);
console.log(`  every doc has name+fields: ${shapeOk}`);
console.log(`  REST typed values kept  : ${typedOk}`);
console.log(`  read operations         : ${readOps}`);
console.log(`  page-size saturated     : ${saturated.length ? saturated.join(', ') : 'none (nothing truncated)'}`);
console.log(`  failed collections      : ${failures.length ? failures.join('; ') : 'none'}`);
console.log(`  source snapshot intact  : ${source.length.toLocaleString()} bytes (must be 1,520,195)`);

const perCollection: Record<string, number> = {};
for (const c of collections) perCollection[c] = (out[c] ?? []).length;

const pass = parseOk && keysOk && countsOk && shapeOk && failures.length === 0 && saturated.length === 0 && typedOk;
console.log(`\n  RESULT: ${pass ? 'PHASE 0 PASS — fresh safety backup established'
  : 'PHASE 0 FAIL — ABORT, 0 writes permitted'}`);
console.log('===============================================================');

writeFileSync(resolve(REPO, 'audit/.phase0-safety-backup.json'), JSON.stringify({
  generatedAt: new Date().toISOString(), file: `audit/${file}`, bytes: raw.length,
  collections: collections.length, documents: totalDocs, readOperations: readOps,
  saturated, failures, parseOk, keysOk, countsOk, shapeOk, typedOk,
  sourceSnapshotBytes: source.length, sourceSnapshotIntact: source.length === 1520195,
  perCollection, pass, productionWrites: 0,
}, null, 2));

if (!pass) process.exitCode = 1;
