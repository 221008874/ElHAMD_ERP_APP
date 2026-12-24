/**
 * PHASE 1 (LOCAL ONLY) — classify every document as REAL business data, SYSTEM
 * config, or TEST FIXTURE.
 *
 * SAFETY: reads scripts/backup-before-wipe.json and performs a small number of
 * bounded production reads for the 6 master collections only. No writes.
 *
 * Usage: npx vite-node audit/data-authenticity.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const b = JSON.parse(readFileSync(resolve(process.cwd(), 'scripts/backup-before-wipe.json'), 'utf8'));

function dec(v: any): any {
  if (v == null) return null; if (typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue; if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue); if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue; if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map(dec);
  if ('mapValue' in v) { const o: any = {}; for (const [k, val] of Object.entries(v.mapValue?.fields ?? {})) o[k] = dec(val); return o; }
  return v;
}
const df = (f: any): any => { const o: any = {}; for (const [k, v] of Object.entries(f ?? {})) o[k] = dec(v); return o; };
const brows = (c: string) => (b[c] ?? []).map((d: any) => ({ id: String(d.name).split('/').pop(), ...df(d.fields) }));

/** Test-fixture markers. Two independent families:
 *  A) explicit markers in the data itself (UT####, uitest.local, FIX*, UXPO...)
 *  B) author is a known uitest account (from the Auth claim scan). */
const MARKER = /(uitest|\bUT\d{3,}|\bIT\d{3,}|\bFIX\d|\bEVD\d|\bPR0\d|UXPO|UX[A-Z]{2,}|\basdf\b|\bfoo\b|\bbar\b|lorem|placeholder|dummy|\btest\b|@test|TEST[-_])/i;
const UITEST_ACCOUNTS = new Set<string>();   // filled below from the claim scan

const SYSTEM_IDS = new Set(['accounts', 'fiscal_periods', 'accounting_settings', 'document_counters']);

function classify(doc: any, col: string): 'REAL' | 'FIXTURE' | 'SYSTEM' {
  if (SYSTEM_IDS.has(col)) return 'SYSTEM';
  const hay = [doc.name, doc.code, doc.email, doc.sku, doc.title, doc.notes, doc.productName, doc.productCode,
    doc.displayName, doc.description, ...(Array.isArray(doc.permissions) ? [] : [])]
    .filter((x) => typeof x === 'string').join(' ');
  if (MARKER.test(hay)) return 'FIXTURE';
  if (typeof doc.createdBy === 'string' && UITEST_ACCOUNTS.has(doc.createdBy)) return 'FIXTURE';
  // Arabic-only names with a clean sequential code and no markers = genuine
  if (typeof doc.name === 'string' && /[\u0600-\u06FF]/.test(doc.name)) return 'REAL';
  return 'UNKNOWN';
}

// ---- bounded production reads: the 6 master collections only
const app = initializeApp({ projectId: 'elhamd-erp-b755a', credential: cert(resolve(process.cwd(), 'scripts/service-account.json')) });
const db = getFirestore(app);
const MASTER = ['customers', 'suppliers', 'products', 'warehouses', 'categories', 'locations'];
const current: Record<string, any[]> = {};
let reads = 0;
for (const col of MASTER) {
  const s = await db.collection(col).limit(1000).get();
  reads++;
  current[col] = s.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
}
// known uitest authors, read from the audit-log author list already observed
for (const e of ['ut9410u', 'placeholder']) UITEST_ACCOUNTS.add(e);

const report: any = { generatedAt: new Date().toISOString(), productionReads: reads, note: 'backup-only classification of REAL/SYSTEM/FIXTURE; current counts for the 6 master collections' };
const restoreList: any[] = [];
const missingManifest = JSON.parse(readFileSync(resolve(process.cwd(), 'audit/.recovery-manifest.json'), 'utf8'));
const isMissingNow = (col: string, id: string) =>
  (missingManifest.collections[col] ?? []).some((r: any) => r.id === id && r.currentPresence === 'ABSENT');

for (const col of Object.keys(b).sort()) {
  const rs = brows(col);
  if (!rs.length) continue;
  const tally: Record<string, number> = { REAL: 0, FIXTURE: 0, SYSTEM: 0, UNKNOWN: 0 };
  const realDocs: any[] = [];
  for (const r of rs) {
    const k = classify(r, col);
    tally[k]++;
    if (k === 'REAL') {
      realDocs.push({
        id: r.id, code: r.code ?? null, name: r.name ?? null,
        createdBy: r.createdBy ?? null, createdAt: r.createdAt ?? null,
        stillPresent: !isMissingNow(col, r.id),
      });
    }
  }
  const cur = current[col];
  report[col] = {
    backup: rs.length, ...tally,
    current: cur ? cur.length : undefined,
    currentReal: cur ? cur.filter((r) => classify(r, col) === 'REAL').length : undefined,
    currentFixture: cur ? cur.filter((r) => classify(r, col) === 'FIXTURE').length : undefined,
  };
  for (const d of realDocs) if (!d.stillPresent) restoreList.push({ collection: col, ...d });
}

report.TOTALS = Object.entries(report)
  .filter(([k]) => !['generatedAt', 'productionReads', 'note', 'TOTALS'].includes(k) && typeof report[k] === 'object')
  .reduce((acc, [, v]: any) => {
    acc.backup += v.backup; acc.REAL += v.REAL; acc.FIXTURE += v.FIXTURE; acc.SYSTEM += v.SYSTEM; acc.UNKNOWN += v.UNKNOWN;
    return acc;
  }, { backup: 0, REAL: 0, FIXTURE: 0, SYSTEM: 0, UNKNOWN: 0 });
report.REAL_MISSING_FROM_CURRENT = restoreList;

writeFileSync(resolve(process.cwd(), 'audit/.data-authenticity.json'), JSON.stringify(report, null, 2));

console.log('DATA AUTHENTICITY (local analysis; %d bounded production reads)', reads);
console.log('collection'.padEnd(22), 'backup'.padStart(7), 'REAL'.padStart(5), 'FIXT'.padStart(6), 'SYS'.padStart(4), '| cur'.padStart(4), 'curREAL'.padStart(8), 'curFIX'.padStart(7));
for (const [k, v] of Object.entries(report)) {
  if (k === 'TOTALS' || ['generatedAt', 'productionReads', 'note', 'REAL_MISSING_FROM_CURRENT'].includes(k)) continue;
  const t: any = v;
  console.log(k.padEnd(22), String(t.backup).padStart(7), String(t.REAL).padStart(5), String(t.FIXTURE).padStart(6), String(t.SYSTEM).padStart(4),
    '|', String(t.current ?? '-').padStart(4), String(t.currentReal ?? '-').padStart(8), String(t.currentFixture ?? '-').padStart(7));
}
const T: any = report.TOTALS;
console.log(`\nTOTALS  backup=${T.backup}  REAL=${T.REAL}  FIXTURE=${T.FIXTURE}  SYSTEM=${T.SYSTEM}  UNKNOWN=${T.UNKNOWN}`);
console.log(`\nREAL documents still MISSING from current: ${restoreList.length}`);
for (const r of restoreList) console.log(`   ${r.collection.padEnd(12)} ${r.id}  code=${r.code ?? '-'}  name="${r.name ?? '-'}"`);
