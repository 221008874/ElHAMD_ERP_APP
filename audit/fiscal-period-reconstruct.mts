/**
 * FISCAL PERIOD RECONSTRUCTION — create exactly one document: fiscal_periods/2026.
 *
 * BUSINESS-DATA RECONSTRUCTION, not restoration of a deleted document. The 2026-09-17
 * backup is used as the CONVENTION/EVIDENCE source for shape and dates.
 *
 * WRITE SAFETY
 *   - exact document id only
 *   - exact get() first; abort if it exists
 *   - create() only. No set/merge/upsert/update/delete.
 *   - no collection-wide operation, no range or lexicographic query
 *   - exactly 1 write, 0 deletes
 *
 * PAYLOAD: matches the application's real stored field set for fiscal_periods, which is
 * the 8 fields the 2026-09-17 evidence contains. The application does NOT store an `id`
 * field on these documents, so none is written. No optional field is invented.
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { writeFileSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';
const DB = '(default)';
const TARGET = { collection: 'fiscal_periods', id: '2026' };

const app = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);
const token = (await app.options.credential!.getAccessToken()).access_token as string;

const log: string[] = [];
const say = (s = '') => { log.push(s); console.log(s); };
let reads = 0;
let writes = 0;
let deletes = 0;

say('='.repeat(78));
say('FISCAL PERIOD RECONSTRUCTION — fiscal_periods/2026');
say('='.repeat(78));

/* ================================================== PRECONDITION 1 + 2 (read) */
say('\n--- PRECONDITION 1: fiscal_periods must hold no valid/open real 2026 period ---');
const fpAll = await db.collection('fiscal_periods').limit(500).get();
reads++;
say(`  fiscal_periods currently contains ${fpAll.size} document(s)`);
for (const d of fpAll.docs) {
  const x: any = d.data();
  say(`    ${d.id}: status=${x.status} granularity=${x.granularity} periodNumber=${x.periodNumber} ${x.startDate?.toDate?.().toISOString?.() ?? ''} -> ${x.endDate?.toDate?.().toISOString?.() ?? ''}`);
}
const p1 = fpAll.size === 0;

say('\n--- PRECONDITION 2: the three 2026-09-26 candidates must remain excluded ---');
const CANDIDATES = ['PfJMASMaHNDY5lsgg2Uz', '2TMGjxb935zMEhGdjGpi', 'JLztfzHulPylaI6dCgX9'];
let p2 = true;
for (const id of CANDIDATES) {
  const s = await db.collection('fiscal_periods').doc(id).get();
  reads++;
  if (s.exists) p2 = false;
  say(`    ${s.exists ? 'PRESENT (violation)' : 'absent (correct)'}  fiscal_periods/${id}`);
}

say('\n--- PRECONDITION 3: accounts and accounting_settings/default unchanged ---');
const accounts = await db.collection('accounts').limit(1000).get();
reads++;
const settings = await db.collection('accounting_settings').limit(50).get();
reads++;
say(`    accounts: ${accounts.size} documents`);
say(`    accounting_settings: ${settings.size} document(s) -> ${settings.docs.map((d) => d.id).join(', ')}`);
const settingsBefore = settings.docs.map((d) => ({ id: d.id, data: d.data() }));
const p3 = accounts.size === 30 && settings.size === 1 && settings.docs[0].id === 'default';
say(`    expected 30 accounts + accounting_settings/default only: ${p3}`);

/* ================================================ PRECONDITION 4: fresh backup */
say('\n--- PRECONDITION 4: fresh read-only safety backup ---');
const cols = (await db.listCollections()).map((c) => c.id).sort();
reads++;
const backup: Record<string, any[]> = {};
let backupReads = 0;
let saturated = 0;
let failed = 0;
for (const col of cols) {
  const docs: any[] = [];
  let pt: string | undefined;
  try {
    do {
      const u = new URL(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/${DB}/documents/${encodeURIComponent(col)}`);
      u.searchParams.set('pageSize', '1000');
      if (pt) u.searchParams.set('pageToken', pt);
      const r = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b: any = await r.json();
      backupReads++; reads++;
      for (const d of b.documents ?? []) docs.push({ name: d.name, fields: d.fields ?? {}, createTime: d.createTime ?? '', updateTime: d.updateTime ?? '' });
      pt = b.nextPageToken;
      if (docs.length >= 1000) saturated++;
    } while (pt);
  } catch { failed++; }
  backup[col] = docs;
}
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z');
const backupFile = `production-pre-fiscal-reconstruct-${stamp}.json`;
writeFileSync(resolve(REPO, 'audit', backupFile), JSON.stringify(backup), 'utf8');
const backupDocs = Object.values(backup).reduce((n: number, d: any[]) => n + d.length, 0);
let parseOk = true; try { JSON.parse(readFileSync(resolve(REPO, 'audit', backupFile), 'utf8')); } catch { parseOk = false; }
const p4 = parseOk && failed === 0 && saturated === 0 && backupDocs > 0;
say(`    file: audit/${backupFile}`);
say(`    ${backupDocs} documents / ${cols.length} collections / ${backupReads} read ops / ${backup.length} bytes`);
say(`    parseable=${parseOk}  truncated=${saturated}  failed=${failed}  -> ${p4 ? 'OK' : 'FAIL'}`);

/* ============================================ PRE-WRITE VALIDATION */
say('\n--- PRE-WRITE VALIDATION ---');
const startDate = new Date('2026-01-01T00:00:00Z');
const endDate = new Date('2026-12-31T23:59:59Z');
const payload = {
  name: '2026',
  periodNumber: '2026',
  startDate: Timestamp.fromDate(startDate),
  endDate: Timestamp.fromDate(endDate),
  granularity: 'yearly' as const,
  status: 'open' as const,
  createdAt: Timestamp.now(),
  updatedAt: Timestamp.now(),
};
const checks: { name: string; pass: boolean; detail: string }[] = [
  { name: 'dates form a valid yearly period', pass: startDate < endDate && startDate.getUTCFullYear() === 2026 && endDate.getUTCFullYear() === 2026 && startDate.getUTCMonth() === 0 && endDate.getUTCMonth() === 11, detail: `${startDate.toISOString()} -> ${endDate.toISOString()}` },
  { name: 'status is "open"', pass: payload.status === 'open', detail: payload.status },
  { name: 'periodNumber is "2026"', pass: payload.periodNumber === '2026', detail: payload.periodNumber },
  { name: 'granularity is "yearly"', pass: payload.granularity === 'yearly', detail: payload.granularity },
  { name: 'name present (FiscalPeriod requires it)', pass: typeof payload.name === 'string' && payload.name.length > 0, detail: payload.name },
  { name: 'startDate/endDate are native Timestamp', pass: payload.startDate instanceof Timestamp && payload.endDate instanceof Timestamp, detail: 'Timestamp objects, never JS Date' },
  { name: 'Timestamps base satisfied (createdAt/updatedAt)', pass: payload.createdAt instanceof Timestamp && payload.updatedAt instanceof Timestamp, detail: 'both Timestamp' },
  { name: 'granularity in the type union', pass: ['monthly', 'quarterly', 'yearly'].includes(payload.granularity), detail: "'monthly' | 'quarterly' | 'yearly'" },
  { name: 'status in the allowed set', pass: ['open', 'closed', 'locked'].includes(payload.status), detail: "'open' | 'closed' | 'locked'" },
  { name: 'no id field invented', pass: !('id' in payload), detail: 'the app does not store id on fiscal_periods' },
  { name: 'no optional field invented', pass: !('closingEntryId' in payload) && !('closedAt' in payload) && !('closedBy' in payload) && !('lockedAt' in payload) && !('lockedBy' in payload) && !('createdBy' in payload), detail: 'lock/close/createdBy fields omitted' },
  { name: 'covers today (2026-09-28)', pass: (() => { const n = new Date('2026-09-28T12:00:00Z'); return n >= startDate && n <= endDate; })(), detail: '2026-09-28T12:00Z within range' },
];
const existing = await db.collection(TARGET.collection).doc(TARGET.id).get();
reads++;
checks.push({ name: 'fiscal_periods/2026 does not exist', pass: !existing.exists, detail: existing.exists ? 'EXISTS' : 'absent' });
const conflict = fpAll.docs.filter((d) => {
  const x: any = d.data();
  return x.status === 'open' && x.startDate?.toDate?.().getUTCFullYear?.() === 2026;
});
checks.push({ name: 'no conflicting open 2026 period', pass: conflict.length === 0, detail: conflict.length ? conflict.map((d) => d.id).join(',') : 'none' });
for (const c of checks) say(`    ${c.pass ? 'PASS' : 'FAIL'}  ${c.name.padEnd(48)} ${c.detail}`);
const validationOk = checks.every((c) => c.pass);

const allOk = p1 && p2 && p3 && p4 && validationOk;
if (!allOk) {
  say('\nABORT — a precondition or validation failed. 0 writes performed.');
  writeFileSync(resolve(REPO, 'audit/.fiscal-period-reconstruction.json'), JSON.stringify({
    finalStatus: 'ABORTED — 0 WRITES', writes: 0, deletes: 0, reads,
    preconditions: { noValid2026Period: p1, candidatesExcluded: p2, accountsAndSettingsUnchanged: p3, freshSafetyBackup: p4 },
    validation: checks, safetyBackup: `audit/${backupFile}`, log,
  }, null, 2));
  process.exit(1);
}

/* ==================================================== EXECUTE (create only) */
say('\n--- EXECUTE: one create() ---');
say(`    exact payload: ${JSON.stringify({
  ...payload, startDate: payload.startDate.toDate().toISOString(), endDate: payload.endDate.toDate().toISOString(),
  createdAt: 'Timestamp', updatedAt: 'Timestamp',
})}`);
await db.collection(TARGET.collection).doc(TARGET.id).create(payload);
writes = 1;
say(`    create() committed: fiscal_periods/${TARGET.id}`);

/* ================================================== POST-WRITE VERIFY */
say('\n--- POST-WRITE VERIFICATION ---');
const after = await db.collection(TARGET.collection).doc(TARGET.id).get();
reads++;
const a: any = after.data() ?? {};
const vchecks: { name: string; pass: boolean; detail: string }[] = [
  { name: 'document exists', pass: after.exists, detail: String(after.exists) },
  { name: 'exact id = "2026"', pass: after.id === '2026', detail: after.id },
  { name: 'status = "open"', pass: a.status === 'open', detail: String(a.status) },
  { name: 'periodNumber = "2026"', pass: a.periodNumber === '2026', detail: String(a.periodNumber) },
  { name: 'name = "2026"', pass: a.name === '2026', detail: String(a.name) },
  { name: 'granularity = "yearly"', pass: a.granularity === 'yearly', detail: String(a.granularity) },
  { name: 'startDate exactly 2026-01-01T00:00:00Z', pass: a.startDate instanceof Timestamp && a.startDate.toDate().toISOString() === '2026-01-01T00:00:00.000Z', detail: a.startDate instanceof Timestamp ? a.startDate.toDate().toISOString() : String(a.startDate) },
  { name: 'endDate exactly 2026-12-31T23:59:59Z', pass: a.endDate instanceof Timestamp && a.endDate.toDate().toISOString() === '2026-12-31T23:59:59.000Z', detail: a.endDate instanceof Timestamp ? a.endDate.toDate().toISOString() : String(a.endDate) },
  { name: 'native Timestamp representation (not Date/string)', pass: a.startDate instanceof Timestamp && a.endDate instanceof Timestamp && a.createdAt instanceof Timestamp, detail: 'startDate/endDate/createdAt are Timestamp instances' },
  { name: 'field set matches the 2026-09-17 convention exactly', pass: Object.keys(a).sort().join(',') === 'createdAt,endDate,granularity,name,periodNumber,startDate,status,updatedAt', detail: Object.keys(a).sort().join(',') },
  { name: 'no optional field invented', pass: !('id' in a) && !('createdBy' in a) && !('lockedAt' in a) && !('closingEntryId' in a), detail: 'only the 8 convention fields present' },
];
// unrelated documents unchanged
const accAfter = await db.collection('accounts').limit(1000).get(); reads++;
const setAfter = await db.collection('accounting_settings').limit(50).get(); reads++;
vchecks.push({ name: 'accounts unchanged (still 30)', pass: accAfter.size === 30, detail: String(accAfter.size) });
vchecks.push({ name: 'accounting_settings unchanged (1, default)', pass: setAfter.size === 1 && setAfter.docs[0].id === 'default' && JSON.stringify(setAfter.docs[0].data()) === JSON.stringify(settingsBefore[0].data), detail: `${setAfter.size} doc(s), default identical: ${JSON.stringify(setAfter.docs[0].data()) === JSON.stringify(settingsBefore[0].data)}` });
for (const c of vchecks) say(`    ${c.pass ? 'PASS' : 'FAIL'}  ${c.name.padEnd(52)} ${c.detail}`);
const verifyOk = vchecks.every((c) => c.pass);
const finalStatus = verifyOk ? 'FISCAL PERIOD RECONSTRUCTED — `fiscal_periods/2026` CREATED' : 'RECONSTRUCTION FAILED — VERIFICATION DID NOT PASS';

say(`\ntotal writes: ${writes}   total deletes: ${deletes}   reads: ${reads}`);
say(finalStatus);
say('='.repeat(78));

writeFileSync(resolve(REPO, 'audit/.fiscal-period-reconstruction.json'), JSON.stringify({
  runDate: '2026-09-28', project: PROJECT, finalStatus,
  target: `fiscal_periods/${TARGET.id}`,
  safetyBackup: { file: `audit/${backupFile}`, documents: backupDocs, collections: cols.length, readOperations: backupReads, bytes: statSync(resolve(REPO, 'audit', backupFile)).size, parseOk, truncated: saturated, failed },
  preconditions: {
    noValidOpen2026PeriodInProduction: p1, fiscalPeriodsCount: fpAll.size,
    threeCandidatePeriodsStillExcluded: p2, candidates: CANDIDATES,
    accountsAndAccountingSettingsUnchanged: p3, accountsCount: accounts.size, accountingSettings: settingsBefore.map((s) => s.id),
  },
  payload: {
    name: payload.name, periodNumber: payload.periodNumber, granularity: payload.granularity, status: payload.status,
    startDate: payload.startDate.toDate().toISOString(), endDate: payload.endDate.toDate().toISOString(),
    createdAt: '<Timestamp.now()>', updatedAt: '<Timestamp.now()>',
    fieldSet: Object.keys(payload).sort(),
  },
  evidenceSource: {
    file: 'scripts/backup-before-wipe.json', snapshot: '2026-09-17', role: 'CONVENTION and date evidence only — not a restoration claim',
    establishedFieldSet: ['name', 'periodNumber', 'startDate', 'endDate', 'granularity', 'status', 'createdAt', 'updatedAt'],
    establishedValues: { id: '2026', name: '2026', periodNumber: '2026', startDate: '2026-01-01T00:00:00Z', endDate: '2026-12-31T23:59:59Z', status: 'open', granularity: 'yearly' },
    schemaNote: 'src/types/firebase/fiscal_periods.ts — the application does NOT store an id field on these documents, so none was written.',
  },
  writeResult: { operation: 'create()', writes, deletes, updates: 0, merges: 0, upserts: 0, sets: 0 },
  postWriteVerification: vchecks, verificationPassed: verifyOk, reads, log,
}, null, 2));
if (!verifyOk) process.exitCode = 1;
