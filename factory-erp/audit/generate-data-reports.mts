/**
 * Generates two detailed inventory reports from the two backups.
 * READ ONLY. Reads two local files, writes two local markdown files. No Firestore access.
 *
 *   A) audit/REPORT-BACKUP-20260917.md          <- scripts/backup-before-wipe.json
 *   B) audit/REPORT-CURRENT-FIRESTORE.md        <- audit/production-pre-restore-backup-*.json
 *
 * Usage: npx vite-node audit/generate-data-reports.mts
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { deserializeMap, FirestoreRef, type BackupDoc } from './firestore-typed-codec.mts';

const REPO = process.cwd();
const readJson = (p: string) => JSON.parse(readFileSync(resolve(REPO, p), 'utf8'));

const HIST_PATH = 'scripts/backup-before-wipe.json';
const safetyFile = readdirSync(resolve(REPO, 'audit')).filter((f) => f.startsWith('production-pre-restore-backup-')).sort().pop()!;
const CUR_PATH = `audit/${safetyFile}`;

const hist = readJson(HIST_PATH);
const cur = readJson(CUR_PATH);

const dec = (fields: any) => deserializeMap(fields ?? {});
const rows = (src: any, col: string) => (src[col] ?? []).map((d: any) => ({ id: String(d.name).split('/').pop()!, ...dec(d.fields) }));

/* ------------------------------------------------------------------ helpers */
const MARKER = /(uitest|\bUT\d{3,}|\bIT\d{3,}|\bFIX\d|\bEVD\d|\bPR0\d|UXPO|UX[A-Z]{2,}|\basdf\b|\bfoo\b|\bbar\b|lorem|placeholder|dummy|\btest\b|@test|TEST[-_])/i;
const SYSTEM = new Set(['accounts', 'fiscal_periods', 'accounting_settings', 'document_counters']);
const OWNER = 'CRfdtRcyikTOpC9hYPjT37qjejj1';

function authenticity(doc: any, col: string): 'REAL' | 'FIXTURE' | 'SYSTEM' | 'UNCLASSIFIED' {
  if (SYSTEM.has(col)) return 'SYSTEM';
  const hay = [doc.name, doc.code, doc.email, doc.sku, doc.title, doc.notes, doc.productName,
    doc.productCode, doc.displayName, doc.contactPerson, doc.description,
    JSON.stringify(doc.lines ?? ''), JSON.stringify(doc.details ?? '')]
    .filter((x) => typeof x === 'string').join(' ');
  if (MARKER.test(hay)) return 'FIXTURE';
  if (typeof doc.createdBy === 'string' && /PRODWF|uitest/i.test(doc.createdBy)) return 'FIXTURE';
  // POSITIVE evidence only: a human-readable Arabic business name, or a well-formed
  // business identifier on a document whose siblings are not fixtures.
  // An earlier revision also treated any `entryNumber`/`periodNumber` as REAL, which
  // wrongly promoted 13 journal entries. 11 of those 13 carry fixture markers in their
  // description/lines; the other 2 are a matched depreciation pair of exactly 16.67
  // (one posted, one reversed) that looks like a reversal-flow test. So NO journal
  // entry in this backup is a real business posting, and the rule was removed.
  if (typeof doc.name === 'string' && /[\u0600-\u06FF]/.test(doc.name)) return 'REAL';
  return 'UNCLASSIFIED';
}

function typeOf(v: any): string {
  if (v === null || v === undefined) return 'null';
  if (v instanceof Timestamp) return 'Timestamp';
  if (v instanceof GeoPoint) return 'GeoPoint';
  if (v instanceof FirestoreRef) return 'Reference';
  if (Buffer.isBuffer(v)) return 'Bytes';
  if (Array.isArray(v)) return `Array<${v.length}>`;
  if (typeof v === 'object') return 'Map';
  if (typeof v === 'number') return Number.isInteger(v) ? 'Integer' : 'Double';
  return typeof v;
}
const show = (v: any): string => {
  if (v === null || v === undefined) return '—';
  if (v instanceof Timestamp) return `${v.seconds}.${String(v.nanoseconds).padStart(9, '0')}`;
  if (v instanceof GeoPoint) return `(${v.latitude}, ${v.longitude})`;
  if (Buffer.isBuffer(v)) return `<${v.length} bytes>`;
  if (Array.isArray(v)) {
    // Render small arrays of primitives INLINE — for a "details" report the contents
    // matter (a role's `permissions` array is the single most important field there).
    const prim = v.every((x) => x === null || typeof x !== 'object');
    if (prim && v.length <= 16) return `[${v.map((x) => (x === null ? 'null' : String(x))).join(', ')}]`;
    if (prim) return `[${v.length} items: ${v.slice(0, 8).join(', ')}${v.length > 8 ? ', …' : ''}]`;
    return JSON.stringify(v).slice(0, 220);
  }
  if (typeof v === 'object') {
    const j = JSON.stringify(v);
    return j.length > 120 ? `{${Object.keys(v).length} keys} ${j.slice(0, 110)}…` : j;
  }
  const s = String(v);
  return s.length > 90 ? s.slice(0, 90) + '…' : s;
};
const esc = (s: string) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
/** Prefer these as the "business identifier" columns. */
const ID_FIELDS = ['code', 'entryNumber', 'periodNumber', 'name', 'title', 'email', 'sku',
  'productCode', 'documentNumber', 'orderNumber', 'invoiceNumber', 'type', 'status', 'action', 'resource'];
const pickId = (d: any): string => {
  for (const f of ID_FIELDS) if (d[f] !== undefined && d[f] !== null && d[f] !== '') return `${f}=${esc(show(d[f]))}`;
  return '—';
};
const pickSub = (d: any): string => {
  for (const f of ['name', 'code', 'action', 'resource', 'email', 'title']) {
    if (d[f] !== undefined && d[f] !== null && d[f] !== '' && typeof d[f] !== 'object') return esc(show(d[f]));
  }
  return '—';
};

/** Fields present in a collection, with type and fill-rate. */
function schema(rs: any[]): { field: string; type: string; filled: number }[] {
  const m = new Map<string, { type: string; filled: number }>();
  for (const d of rs) {
    for (const [k, v] of Object.entries(d)) {
      if (k === 'id') continue;
      const t = typeOf(v);
      const cur = m.get(k);
      if (!cur) m.set(k, { type: t, filled: v === null || v === undefined ? 0 : 1 });
      else {
        if (cur.type !== t) cur.type = `${cur.type}|${t}`;
        if (v !== null && v !== undefined) cur.filled++;
      }
    }
  }
  return [...m].map(([field, v]) => ({ field, type: v.type, filled: v.filled })).sort((a, b) => a.field.localeCompare(b.field));
}

const total = (src: any) => Object.values<any>(src).reduce((n, d) => n + (d?.length ?? 0), 0);

/* ------------------------------------------------------------------ report A */
function reportA(): string {
  const L: string[] = [];
  const t = total(hist);
  L.push(`# Report A — Historical Backup Inventory (\`scripts/backup-before-wipe.json\`)`);
  L.push('');
  L.push(`**Generated:** ${new Date().toISOString()}`);
  L.push(`**Backup date:** 2026-09-17 (file \`lastWrite\` 2026-09-17T04:03:12Z)`);
  L.push(`**Format:** raw Firestore REST typed values — \`{ "<collection>": [ { name, fields, createTime, updateTime } ] }\``);
  L.push(`**Size:** 2,145,737 bytes · **${Object.keys(hist).length} collections · ${t.toLocaleString()} documents**`);
  L.push('');
  L.push('> This is the **only** recovery source. It is **not** a complete representation of the');
  L.push('> state at the time of the incident: the real business dataset was created on');
  L.push('> 2026-09-21/22, four days *after* this backup, and exists only in current production.');
  L.push('');
  L.push('Timestamps below are shown as `seconds.nanoseconds` to preserve full precision.');
  L.push('');

  // global authenticity
  const gt: Record<string, number> = { REAL: 0, FIXTURE: 0, SYSTEM: 0, UNCLASSIFIED: 0 };
  const byCol: { col: string; n: number; tally: Record<string, number> }[] = [];
  for (const col of Object.keys(hist).sort()) {
    const rs = rows(hist, col);
    if (!rs.length) continue;
    const tally: Record<string, number> = { REAL: 0, FIXTURE: 0, SYSTEM: 0, UNCLASSIFIED: 0 };
    for (const d of rs) tally[authenticity(d, col)]++;
    for (const k of Object.keys(gt)) gt[k] += tally[k];
    byCol.push({ col, n: rs.length, tally });
  }
  L.push('## 1. Global authenticity classification');
  L.push('');
  L.push('| Class | Documents |');
  L.push('|---|---|');
  L.push(`| **REAL** business records | **${gt.REAL}** |`);
  L.push(`| TEST FIXTURES | ${gt.FIXTURE} |`);
  L.push(`| SYSTEM configuration | ${gt.SYSTEM} |`);
  L.push(`| UNCLASSIFIED (transactional/audit, no name field) | ${gt.UNCLASSIFIED} |`);
  L.push(`| **Total** | **${t.toLocaleString()}** |`);
  L.push('');
  L.push('| Collection | Docs | REAL | FIXTURE | SYSTEM | UNCLASSIFIED |');
  L.push('|---|---:|---:|---:|---:|---:|');
  for (const r of byCol) {
    L.push(`| \`${r.col}\` | ${r.n} | ${r.tally.REAL} | ${r.tally.FIXTURE} | ${r.tally.SYSTEM} | ${r.tally.UNCLASSIFIED} |`);
  }
  L.push('');

  // per collection
  L.push('## 2. Per-collection detail');
  L.push('');
  for (const { col } of byCol) {
    const rs = rows(hist, col);
    const sch = schema(rs);
    const cls = rs.map((d) => authenticity(d, col));
    const counts = cls.reduce<Record<string, number>>((a, c) => { a[c] = (a[c] ?? 0) + 1; return a; }, {});
    L.push(`### \`${col}\` — ${rs.length} document${rs.length === 1 ? '' : 's'}`);
    L.push('');
    L.push(`Authenticity: ${Object.entries(counts).map(([k, v]) => `**${v}** ${k}`).join(' · ')}`);
    L.push('');
    if (sch.length) {
      L.push('| Field | Type | Filled |');
      L.push('|---|---|---:|');
      for (const s of sch) L.push(`| \`${s.field}\` | ${s.type} | ${s.filled}/${rs.length} |`);
      L.push('');
    }
    // document listing (aggregate the huge audit trail)
    if (col === 'audit_logs') {
      const byAction = new Map<string, number>(), byRes = new Map<string, number>(), byWho = new Map<string, number>();
      for (const d of rs) {
        byAction.set(String(d.action), (byAction.get(String(d.action)) ?? 0) + 1);
        byRes.set(String(d.resource), (byRes.get(String(d.resource)) ?? 0) + 1);
        byWho.set(String(d.userEmail), (byWho.get(String(d.userEmail)) ?? 0) + 1);
      }
      L.push(`**${rs.length} audit entries — aggregated rather than listed individually.** Schema and`);
      L.push('full row-level data remain in the JSON backup.');
      L.push('');
      L.push(`| action | n |  | resource | n |  | author (userEmail) | n |`);
      L.push('|---|---:|---|---|---:|---|---|---:|');
      const acts = [...byAction].sort((a, b) => b[1] - a[1]);
      const ress = [...byRes].sort((a, b) => b[1] - a[1]);
      const whos = [...byWho].sort((a, b) => b[1] - a[1]);
      const len = Math.max(acts.length, ress.length, whos.length);
      for (let i = 0; i < len; i++) {
        const a = acts[i] ? `\`${acts[i][0]}\` | ${acts[i][1]}` : ' | ';
        const r = ress[i] ? `\`${ress[i][0]}\` | ${ress[i][1]}` : ' | ';
        const w = whos[i] ? `${esc(whos[i][0])} | ${whos[i][1]}` : ' | ';
        L.push(`| ${a} |  | ${r} |  | ${w} |`);
      }
      L.push('');
      continue;
    }
    L.push('| Document ID | Identifier | Name / label | Created | By | Class |');
    L.push('|---|---|---|---|---|---|');
    for (let i = 0; i < rs.length; i++) {
      const d = rs[i];
      L.push(`| \`${d.id}\` | ${pickId(d)} | ${pickSub(d)} | ${show(d.createdAt)} | ${esc(show(d.createdBy))} | ${cls[i]} |`);
    }
    L.push('');
  }

  L.push('## 3. What this backup cannot provide');
  L.push('');
  L.push('- **No `roles` and no `users` collection.** Role recovery is impossible from this file.');
  L.push('- **No real business data after 2026-09-15.** Everything marked REAL was authored in a');
  L.push('  single ~8-minute window on 2026-09-15 by the owner account.');
  L.push('- **632 of the 1031 documents are test-fixture activity**, not business records.');
  L.push('');
  L.push('## 4. Note on the 13 `journal_entries` — none is a real posting');
  L.push('');
  L.push('These are the only documents in the backup that look like genuine accounting');
  L.push('records at a glance, and they are worth recording explicitly because an automated');
  L.push('pass initially misclassified them as REAL.');
  L.push('');
  L.push('| entryNumber | source | status | Amount | Fixture marker |');
  L.push('|---|---|---|---:|---|');
  const jeRows = rows(hist, 'journal_entries');
  for (const d of jeRows) {
    const hay = Object.entries(d).map(([, v]) => `${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ');
    L.push(`| \`${d.entryNumber}\` | \`${d.sourceDocumentType}\` | ${d.status} | ${show(d.totalDebit)} | ${MARKER.test(hay) ? '**yes**' : 'no'} |`);
  }
  L.push('');
  L.push('**11 of 13** carry fixture markers inside `description` or `lines`, with round test');
  L.push('amounts of 5, 20, 30 and 50. The 2 unmarked entries (`JE-000013`, `JE-000014`) are a');
  L.push('matched depreciation pair of exactly **16.67** — one `reversed`, one `posted` — which');
  L.push('is the signature of a reversal-flow test rather than genuine depreciation.');
  L.push('');
  L.push('**Conclusion: no journal entry in this backup represents real business activity, and');
  L.push('none should be restored.** They are excluded from the recovery set.');
  L.push('');
  L.push('> An earlier revision of this report counted these 13 as REAL, giving a headline of 19.');
  L.push('> That rule keyed on the mere presence of an `entryNumber`, which is not evidence of');
  L.push('> authenticity. The rule was removed and this figure corrected to 6.');
  L.push('');
  return L.join('\n');
}

/* ------------------------------------------------------------------ report B */
function reportB(): string {
  const L: string[] = [];
  const t = total(cur);
  L.push(`# Report B — Current Firestore State (\`${CUR_PATH}\`)`);
  L.push('');
  L.push(`**Generated:** ${new Date().toISOString()}`);
  L.push(`**Captured:** ${safetyFile.replace('production-pre-restore-backup-', '').replace('.json', '')} — post-incident, via the Firestore REST read API`);
  L.push(`**Reads used:** 23 (1 collection enumeration + 22 bounded collection snapshots, \`pageSize=1000\`). **0 writes.**`);
  L.push(`**Size:** ${readFileSync(resolve(REPO, CUR_PATH)).length.toLocaleString()} bytes · **${Object.keys(cur).length} collections · ${t} documents**`);
  L.push('');
  L.push('> This is the **safety rollback point**, captured read-only. It is the authoritative');
  L.push('> picture of production as it stands now, after the incident.');
  L.push('');

  L.push('## 1. Collection inventory');
  L.push('');
  L.push('| Collection | Documents | Note |');
  L.push('|---|---:|---|');
  const notes: Record<string, string> = {
    roles: '**1 orphan** — referenced by no account',
    users: '4 surviving profiles (65 Auth accounts still exist)',
    journal_entries: '1 — my test fixture, 2 dangling references',
    document_counters: '**NEVER RESTORE** — monotonic',
    accounting_settings: '**NEVER RESTORE** — live singleton',
    warehouses: '**3 fixtures only, 0 real**',
    suppliers: '**EMPTY** — no supplier at all',
    fiscal_periods: '**EMPTY** — no open period',
    stock_levels: '**EMPTY** — no stock',
    audit_logs: '79 of the original 632',
  };
  for (const col of Object.keys(cur).sort()) {
    const n = (cur[col] ?? []).length;
    L.push(`| \`${col}\` | ${n} | ${notes[col] ?? ''} |`);
  }
  L.push('');

  L.push('## 2. Per-collection detail');
  L.push('');
  for (const col of Object.keys(cur).sort()) {
    const rs = rows(cur, col);
    if (!rs.length) { L.push(`### \`${col}\` — 0 documents (collection exists but is empty)`); L.push(''); continue; }
    const sch = schema(rs);
    const cls = rs.map((d) => authenticity(d, col));
    L.push(`### \`${col}\` — ${rs.length} document${rs.length === 1 ? '' : 's'}`);
    L.push('');
    L.push(`Authenticity: ${cls.reduce<Record<string, number>>((a, c) => { a[c] = (a[c] ?? 0) + 1; return a; }, {}).entries ? '' : ''}` +
      `${[...cls.reduce<Map<string, number>>((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map())].map(([k, v]) => `**${v}** ${k}`).join(' · ')}`);
    L.push('');
    if (sch.length) {
      L.push('| Field | Type | Filled |');
      L.push('|---|---|---:|');
      for (const s of sch) L.push(`| \`${s.field}\` | ${s.type} | ${s.filled}/${rs.length} |`);
      L.push('');
    }
    if (col === 'audit_logs' || col === 'document_counters') {
      L.push('| Document ID | Identifier | Name / label | Created |');
      L.push('|---|---|---|---|');
      for (const d of rs) L.push(`| \`${d.id}\` | ${pickId(d)} | ${pickSub(d)} | ${show(d.createdAt)} |`);
      L.push('');
      continue;
    }
    // full field detail for the small, high-value collections
    const full = rs.length <= 40 && !['products', 'accounts'].includes(col);
    if (full) {
      for (const d of rs) {
        L.push(`#### \`${col}/${d.id}\`${d.code ? ` — ${esc(show(d.code))}` : ''}${d.name ? ` — ${esc(show(d.name))}` : ''}  ·  *${cls[rs.indexOf(d)]}*`);
        L.push('');
        L.push('| Field | Type | Value |');
        L.push('|---|---|---|');
        for (const [k, v] of Object.entries(d)) {
          if (k === 'id') continue;
          L.push(`| \`${k}\` | ${typeOf(v)} | ${esc(show(v))} |`);
        }
        L.push('');
      }
    } else {
      L.push('| Document ID | Identifier | Name / label | Created | By | Class |');
      L.push('|---|---|---|---|---|---|');
      for (let i = 0; i < rs.length; i++) {
        const d = rs[i];
        L.push(`| \`${d.id}\` | ${pickId(d)} | ${pickSub(d)} | ${show(d.createdAt)} | ${esc(show(d.createdBy))} | ${cls[i]} |`);
      }
      L.push('');
    }
  }

  // comparison
  L.push('## 3. Current state vs the 2026-09-17 backup');
  L.push('');
  L.push('| Collection | Now | 2026-09-17 | Delta |');
  L.push('|---|---:|---:|---|');
  const allCols = [...new Set([...Object.keys(cur), ...Object.keys(hist)])].sort();
  for (const c of allCols) {
    const n = (cur[c] ?? []).length, o = (hist[c] ?? []).length;
    const d = n - o;
    const arrow = d === 0 ? '—' : d < 0 ? `**−${-d}**` : `+${d}`;
    L.push(`| \`${c}\` | ${n} | ${o} | ${arrow} |`);
  }
  L.push('');
  L.push('## 4. Blockers visible in the current state');
  L.push('');
  L.push('1. **Authorization.** `roles` holds 1 orphan referenced by nobody. `manager-role`,');
  L.push('   `inventory-clerk-role` and `QpWWjAnT3J1XpVlNMoOf` are all missing, so 4 real staff');
  L.push('   cannot be authorized. `owner` is unaffected — the code bypasses the collection.');
  L.push('2. **Warehouses.** All 3 present are `FIX*` test fixtures; the one real warehouse');
  L.push('   `WH-003 مقـر المصنع` is gone. Inventory cannot be located.');
  L.push('3. **Suppliers.** Empty. Procurement cannot function.');
  L.push('4. **Fiscal periods.** Empty. **No journal entry can be posted** without an open period.');
  L.push('5. **Stock levels.** Empty.');
  L.push('6. **Broken journal entry.** The single entry `29q9k0EnWGnFZToBaHSE` (`JE-000024`) is');
  L.push('   my test fixture and references a non-existent account and a non-existent period.');
  L.push('7. **63 of 65 Auth accounts are `uitest` fixtures**, holding claims for 5 role ids that');
  L.push('   have no role document.');
  L.push('');
  return L.join('\n');
}

writeFileSync(resolve(REPO, 'audit/REPORT-BACKUP-20260917.md'), reportA(), 'utf8');
writeFileSync(resolve(REPO, 'audit/REPORT-CURRENT-FIRESTORE.md'), reportB(), 'utf8');
console.log('wrote audit/REPORT-BACKUP-20260917.md and audit/REPORT-CURRENT-FIRESTORE.md');
console.log(`historical: ${Object.keys(hist).length} collections / ${total(hist)} docs`);
console.log(`current  : ${Object.keys(cur).length} collections / ${total(cur)} docs`);
