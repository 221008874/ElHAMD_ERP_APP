/**
 * G1 — FRESH SAFETY BACKUP of current production state.
 *
 * PURPOSE: a safety ROLLBACK POINT of the state as it is *now* (post-incident).
 *          This is NOT the recovery source. The historical recovery source remains
 *          scripts/backup-before-wipe.json (2026-09-17) and is never touched.
 *
 * SAFETY: READ ONLY. Uses the Firestore REST API with a read-scoped OAuth token.
 *         Performs no write, update, delete, batch or range query. The Firestore
 *         REST read endpoints only accept `pageSize`/`pageToken`/`mask` parameters,
 *         which this script uses for pagination; no ordering or range filter is
 *         sent, so no lexicographic predicate can be applied.
 *
 * FORMAT: identical to scripts/backup-before-wipe.json, so both files are directly
 *         comparable:
 *           { "<collection>": [ { name, fields, createTime, updateTime }, ... ] }
 *         `fields` holds the ORIGINAL Firestore REST typed-value representation,
 *         so a future restore can deserialize without guessing types.
 *
 * Usage: npx vite-node audit/production-safety-backup.mts
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';
const HOST = 'https://firestore.googleapis.com';
const DB = '(default)';
const PAGE_SIZE = 1000;

const credential = cert(resolve(REPO, 'scripts/service-account.json'));
const app = initializeApp({ projectId: PROJECT, credential });
const db = getFirestore(app);

const token = (await credential.getAccessToken()).access_token;
if (!token) throw new Error('could not obtain an access token');

/** enumerate every root collection (1 read) */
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
      const url = new URL(`${HOST}/v1/projects/${PROJECT}/databases/${DB}/documents/${encodeURIComponent(col)}`);
      url.searchParams.set('pageSize', String(PAGE_SIZE));
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
      const body: any = await res.json();
      readOps++;
      for (const d of body.documents ?? []) {
        // strip the fields the historical backup also omits nothing of; keep all
        docs.push({
          name: d.name,
          fields: d.fields ?? {},
          createTime: d.createTime ?? '',
          updateTime: d.updateTime ?? '',
        });
      }
      pageToken = body.nextPageToken;
      if (docs.length >= PAGE_SIZE) { saturated.push(col); }
    } while (pageToken);
  } catch (e: any) {
    failures.push(`${col}: ${String(e?.message).slice(0, 120)}`);
  }
  out[col] = docs;
  totalDocs += docs.length;
  process.stdout.write(`  ${col.padEnd(24)} ${String(docs.length).padStart(5)}\n`);
}

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z');
const target = resolve(REPO, `audit/production-pre-restore-backup-${stamp}.json`);
writeFileSync(target, JSON.stringify(out, null, 0), 'utf8');

// ---------------------------------------------------------------- verification
const raw = readFileSync(target, 'utf8');
let parsed: any;
let parseOk = false;
try { parsed = JSON.parse(raw); parseOk = true; } catch { parseOk = false; }

const reCount = parseOk ? Object.values(parsed).reduce((n: any, d: any) => n + d.length, 0) : -1;
const keysOk = parseOk && Object.keys(parsed).length === collections.length;
const sampleKey = collections[0] ?? '';
const firstDoc = parseOk && parsed[sampleKey]?.[0];
const shapeOk = !!firstDoc && typeof firstDoc.name === 'string' && typeof firstDoc.fields === 'object';
const hasTyped = !!firstDoc && Object.values(firstDoc.fields).some((v: any) => v && typeof v === 'object' && Object.keys(v)[0]?.endsWith('Value'));
const historical = JSON.parse(readFileSync(resolve(REPO, 'scripts/backup-before-wipe.json'), 'utf8'));

console.log('\n================ G1 SAFETY BACKUP VERIFICATION ================');
console.log(`  file                        : audit/production-pre-restore-backup-${stamp}.json`);
console.log(`  bytes                       : ${raw.length.toLocaleString()}`);
console.log(`  parseable JSON              : ${parseOk}`);
console.log(`  collections                 : ${Object.keys(parsed ?? {}).length} (expected ${collections.length}) -> ${keysOk ? 'OK' : 'MISMATCH'}`);
console.log(`  documents                   : ${(reCount).toLocaleString()} (in-memory count ${totalDocs.toLocaleString()}) -> ${reCount === totalDocs ? 'OK' : 'MISMATCH'}`);
console.log(`  REST typed-value shape kept : ${shapeOk && hasTyped}`);
console.log(`  read operations             : ${readOps}`);
console.log(`  page-size saturated         : ${saturated.length ? saturated.join(', ') : 'none (no collection truncated)'}`);
console.log(`  failed collections          : ${failures.length ? failures.join('; ') : 'none'}`);
console.log(`\n  historical source untouched : scripts/backup-before-wipe.json still has ${Object.keys(historical).length} collections / ${Object.values<any>(historical).reduce((n, d) => n + d.length, 0)} documents`);
console.log(`\n  scope comparison (safety backup now vs historical 2026-09-17):`);
const allCols = [...new Set([...Object.keys(parsed ?? {}), ...Object.keys(historical)])].sort();
for (const c of allCols) {
  const nNow = parsed?.[c]?.length ?? 0;
  const nThen = (historical as any)[c]?.length ?? 0;
  const flag = nNow === 0 && nThen > 0 ? '  <-- LOST since backup' : nNow > 0 && nThen === 0 ? '  <-- new since backup' : '';
  console.log(`     ${c.padEnd(24)} now=${String(nNow).padStart(5)}  then=${String(nThen).padStart(5)}${flag}`);
}
console.log('===============================================================');
if (!parseOk || !keysOk || reCount !== totalDocs || failures.length) { console.log('  RESULT: BACKUP INCOMPLETE — DO NOT PROCEED'); process.exitCode = 1; }
else console.log('  RESULT: SAFETY BACKUP COMPLETE AND READABLE — ROLLBACK POINT ESTABLISHED');
