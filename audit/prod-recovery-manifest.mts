/**
 * PHASE 1 — READ ONLY. Produces the recovery manifest.
 *
 * SAFETY: this file performs ONLY `get()` calls. It contains no set/update/delete
 * and no lexicographic ID predicates. It never issues a range query — each
 * collection is read with a single bounded `limit()` snapshot.
 *
 * Usage: npx vite-node audit/prod-recovery-manifest.mts
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';
const BACKUP = resolve(REPO, 'scripts/backup-before-wipe.json');
const SNAPSHOT_LIMIT = 1000;

// ---------------------------------------------------------------- backup parse
type Typed = Record<string, unknown>;
interface BackupDoc { id: string; name: string; fields: Typed; createTime: string; updateTime: string }

function decode(v: any): any {
  if (v === null || v === undefined) return null;
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map(decode);
  if ('mapValue' in v) return decodeMap(v.mapValue?.fields ?? {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return v.bytesValue;
  return v;
}
function decodeMap(fields: Record<string, Typed>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = decode(v);
  return out;
}
/** Firestore typed values -> admin Firestore Data. */
function toAdminData(fields: Typed): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    const d = decode(v);
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(d)) {
      out[k] = new Date(d);
    } else out[k] = d;
  }
  return out;
}

const backupRaw = JSON.parse(readFileSync(BACKUP, 'utf8')) as Record<string, BackupDoc[]>;
const backup: Record<string, Map<string, BackupDoc>> = {};
for (const [col, docs] of Object.entries(backupRaw)) {
  const m = new Map<string, BackupDoc>();
  for (const d of docs ?? []) {
    const id = String(d.name ?? '').split('/').pop() ?? '';
    if (id) m.set(id, d);
  }
  backup[col] = m;
}

// ---------------------------------------------------------------- production read (READ ONLY)
const app = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);

const current: Record<string, Map<string, any>> = {};
const truncated: string[] = [];
let readOps = 0;

for (const col of Object.keys(backup)) {
  const snap = await db.collection(col).limit(SNAPSHOT_LIMIT).get();   // single bounded snapshot
  readOps++;
  if (snap.size === SNAPSHOT_LIMIT) truncated.push(col);
  const m = new Map<string, any>();
  for (const d of snap.docs) m.set(d.id, { data: d.data(), createTime: d.createTime, updateTime: d.updateTime });
  current[col] = m;
}

// ---------------------------------------------------------------- classification
const stable = (o: any): string => JSON.stringify(o, (_k, v) => (v instanceof Date ? v.toISOString() : v));
const rows: Record<string, any[]> = {};
const tally: Record<string, number> = { MISSING_FROM_CURRENT: 0, PRESENT_MATCH: 0, PRESENT_DIFFERENT: 0, CURRENT_ONLY: 0, STALE_BACKUP: 0, UNRESOLVED: 0 };

for (const col of Object.keys(backup)) {
  const b = backup[col], c = current[col];
  const list: any[] = [];
  for (const [id, bdoc] of b) {
    const cur = c.get(id);
    const bdata = toAdminData(bdoc.fields);
    if (!cur) {
      list.push({ collection: col, id, backupUpdateTime: bdoc.updateTime, currentPresence: 'ABSENT', safeToRestore: 'CANDIDATE', reason: 'present in 2026-09-17 backup, absent now' });
      tally.MISSING_FROM_CURRENT++;
    } else {
      const same = stable(bdata) === stable(cur.data);
      list.push({
        collection: col, id, backupUpdateTime: bdoc.updateTime, currentUpdateTime: cur.updateTime,
        currentPresence: 'PRESENT', safeToRestore: 'NO - ALREADY EXISTS',
        classification: same ? 'PRESENT_MATCH' : 'PRESENT_DIFFERENT',
        reason: same ? 'current content identical to backup' : 'current content differs from backup; current is newer, must not be overwritten',
      });
      tally[same ? 'PRESENT_MATCH' : 'PRESENT_DIFFERENT']++;
    }
  }
  for (const [id, cdoc] of c) {
    if (!b.has(id)) {
      list.push({ collection: col, id, currentPresence: 'PRESENT', currentUpdateTime: cdoc.updateTime, safeToRestore: 'N/A - not in backup', classification: 'CURRENT_ONLY', reason: 'exists now, not in the 2026-09-17 backup' });
      tally.CURRENT_ONLY++;
    }
  }
  rows[col] = list;
}

// ---------------------------------------------------------------- emit
const out = { generatedAt: new Date().toISOString(), project: PROJECT, backup: 'scripts/backup-before-wipe.json (2026-09-17)', readOnlySnapshotLimit: SNAPSHOT_LIMIT, truncatedCollections: truncated, readOperations: readOps, census: {}, classificationTally: tally, collections: rows };
for (const col of Object.keys(backup)) {
  const list = rows[col];
  out.census[col] = {
    backupCount: backup[col].size,
    currentCount: current[col].size,
    missing: list.filter((r) => r.classification === undefined && r.currentPresence === 'ABSENT').length,
    presentMatch: list.filter((r) => r.classification === 'PRESENT_MATCH').length,
    presentDifferent: list.filter((r) => r.classification === 'PRESENT_DIFFERENT').length,
    currentOnly: list.filter((r) => r.classification === 'CURRENT_ONLY').length,
  };
}
writeFileSync(resolve(REPO, 'audit/.recovery-manifest.json'), JSON.stringify(out, null, 2));
console.log('read operations :', readOps);
console.log('truncated       :', truncated.length ? truncated.join(', ') : 'none');
console.log('tally           :', JSON.stringify(tally));
for (const col of Object.keys(backup)) {
  const c = out.census[col];
  if (c.missing > 0 || c.currentCount === 0) {
    console.log(`  ${col.padEnd(26)} backup=${String(c.backupCount).padStart(4)} current=${String(c.currentCount).padStart(4)} missing=${String(c.missing).padStart(4)} differ=${String(c.presentDifferent).padStart(3)} curOnly=${String(c.currentOnly).padStart(3)}`);
  }
}
