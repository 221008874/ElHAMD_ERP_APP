/**
 * FISCAL PERIOD RECOVERY AUDIT — evidence extraction + output writer.
 * READ ONLY, LOCAL ONLY. No Firestore access, no writes of any kind.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { canonicalJson } from './firestore-dump-codec.mts';

const B = JSON.parse(readFileSync('backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json', 'utf8'));
const H = JSON.parse(readFileSync('scripts/backup-before-wipe.json', 'utf8'));
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** decode the dump's $timestamp wrapper into a Timestamp, keeping exact seconds+nanos */
const RFC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;
function ts(iso: string) {
  const m = RFC.exec(iso)!;
  const [, Y, M, D, h, mi, se, f] = m;
  const seconds = Math.floor(Date.UTC(+Y, +M - 1, +D, +h, +mi, +se) / 1000);
  return { seconds, nanoseconds: f ? Number(f.padEnd(9, '0')) : 0 };
}
function dec(v: any): any {
  if (v == null) return null;
  if (Array.isArray(v)) return v.map(dec);
  if (typeof v !== 'object') return v;
  if ('$timestamp' in v) { const t = ts(v.$timestamp); return { __ts: `${t.seconds}.${t.nanoseconds}`, iso: v.$timestamp }; }
  const o: any = {};
  for (const [k, x] of Object.entries(v)) { if (k !== '$exclude') o[k] = dec(x); }
  return o;
}

const FIXTURE = /(uitest|\bUT\d{3,}|\bUTA\d|\bUTS\d|\bIT\d{3,}|\bFIX[A-Z0-9]|\bEVD\d|\bPR0\d|UXPO|\bFINAL\d|\bPR03|\bFIXU1|-معدلة|-حذف)/i;

const periods = (B.collections.fiscal_periods ?? []).map((d: any) => {
  const fields = dec(d.fields);
  const payload = { id: String(d.id).split('/').pop(), ...fields };
  const dep: string[] = [];
  for (const [col, docs] of Object.entries<any>(B.collections)) {
    if (col === 'fiscal_periods') continue;
    for (const x of docs ?? []) if (JSON.stringify(x).includes(String(d.id).split('/').pop())) dep.push(`${col}/${String(x.id).split('/').pop()}`);
  }
  return {
    documentId: String(d.id).split('/').pop(),
    _path: d._path,
    createTime: d.createTime,
    updateTime: d.updateTime,
    payload,
    payloadHash: sha256(canonicalJson(payload)),
    startDate: d.fields.startDate?.$timestamp,
    endDate: d.fields.endDate?.$timestamp,
    spanDays: (new Date(d.fields.endDate.$timestamp).getTime() - new Date(d.fields.startDate.$timestamp).getTime()) / 86400000,
    status: d.fields.status?.$stringValue ?? d.fields.status,
    granularity: d.fields.granularity?.$stringValue ?? d.fields.granularity,
    permanentLockFields: Object.fromEntries(Object.entries(d.fields)
      .filter(([k]) => /^(locked|closed)(At|By)$/.test(k))
      .map(([k, v]: any) => [k, v.$timestamp ?? v.$stringValue ?? v])),
    dependents: dep,
    selfCarriesFixtureMarker: FIXTURE.test(JSON.stringify(fields)),
  };
});

/* dependents of the open period, with their own fixture markers */
const open = periods.find((p) => p.status === 'open')!;
const depDetail = open.dependents.map((k) => {
  const [c, i] = k.split('/');
  const d = (B.collections[c] ?? []).find((x: any) => String(x.id).split('/').pop() === i);
  const f: any = dec(d?.fields ?? {});
  return {
    doc: k,
    createdBy: f.createdBy ?? null,
    amount: c === 'journal_entries' ? (f.lines ?? []).reduce((a: number, l: any) => a + (l.debit ?? 0), 0) : f.netBalance,
    description: f.description ?? null,
    accountName: f.accountName ?? null,
    carriesFixtureMarker: FIXTURE.test(JSON.stringify(d?.fields ?? {})),
  };
});

/* the two periods from the OLDER 2026-09-17 backup — a different source */
const older = (H.fiscal_periods ?? []).map((d: any) => {
  const id = String(d.name).split('/').pop();
  const fields: any = {};
  for (const [k, v] of Object.entries(d.fields)) {
    if (v && typeof v === 'object') {
      if ('stringValue' in v) fields[k] = v.stringValue;
      else if ('integerValue' in v) fields[k] = Number(v.integerValue);
      else if ('doubleValue' in v) fields[k] = Number(v.doubleValue);
      else if ('booleanValue' in v) fields[k] = v.booleanValue;
      else if ('timestampValue' in v) fields[k] = { __ts: v.timestampValue, iso: v.timestampValue };
      else if ('nullValue' in v) fields[k] = null;
    } else fields[k] = v;
  }
  const payload = { id, ...fields };
  return {
    documentId: id, payload, payloadHash: sha256(canonicalJson(payload)),
    startDate: d.fields.startDate?.timestampValue, endDate: d.fields.endDate?.timestampValue,
    status: d.fields.status?.stringValue, granularity: d.fields.granularity?.stringValue,
    createTime: d.createTime, updateTime: d.updateTime,
  };
});

const out = {
  generatedAt: new Date().toISOString(),
  audit: 'Fiscal period recovery — READ ONLY',
  productionWrites: 0, productionReads: 6, deletes: 0, updates: 0, merges: 0, upserts: 0,
  source: 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json',
  sourceNote: 'The 2026-09-26 snapshot does NOT contain fiscal_periods/2026 or fiscal_periods/2027. Document-id overlap with the 2026-09-17 backup is ZERO. The brief\'s premise that 2026 and 2027 are in this snapshot is incorrect.',
  codeExpectations: {
    resolution: 'FiscalPeriodService.getOpenPeriodForDate filters status == "open" AND startDate <= ts, ordered by startDate desc, then applies endDate >= ts client-side.',
    granularityIsLoadBearing: false,
    granularityEvidence: 'granularity is only persisted (FiscalPeriodService.ts:138); no resolution path reads it. The declared granularity therefore cannot block posting even where it contradicts the date range.',
    statusTransitions: { open: ['closed'], closed: ['locked', 'open'], locked: [] },
    lockedIsPermanent: 'A locked period has no allowed targets, so it can never be reopened or used for posting.',
    periodNumberConvention: 'src/types/firebase/fiscal_periods.ts:18 documents e.g. "2026-01", "2026-Q1", "2026".',
  },
  periods,
  openPeriodDependents: depDetail,
  dependentSetCarriesFixtureMarkers: depDetail.some((d) => d.carriesFixtureMarker),
  olderSnapshotPeriods: older,
  olderSnapshotSource: 'scripts/backup-before-wipe.json (2026-09-17) — NOT the authorized source for this audit',
  currentState: {
    fiscalPeriodsDocuments: 0,
    danglingReferences: [
      'journal_entries/29q9k0EnWGnFZToBaHSE.periodId -> PRODWF2-20260928-v9cwd-fp (missing; my own test fixture id)',
      'account_balances/1sRd7VT9cxyXaJWAHeg6_PRODWF2-20260928-v9cwd-fp',
      'account_balances/nBMrm9Uxq9dBgIghg6uq_PRODWF2-20260928-v9cwd-fp',
    ],
    note: 'None of the 3 snapshot period ids is referenced by anything in current production. Restoring them would not repair the 3 dangling references above, which point at a different, test-only period id.',
    account1141ExistsNow: false,
  },
  classification: {
    'PfJMASMaHNDY5lsgg2Uz': { verdict: 'AMBIGUOUS', reasons: ['owner-authored, no fixture marker in the document itself', 'status "locked" and locked has NO allowed targets — permanently unusable for posting', 'startDate == endDate (zero-length period)', 'name is a raw date string "24/9/2026"', 'periodNumber FP-000001 does not match the documented "2026-01"/"2026-Q1"/"2026" convention', 'referenced by 0 documents'] },
    '2TMGjxb935zMEhGdjGpi': { verdict: 'AMBIGUOUS', reasons: ['owner-authored, no fixture marker in the document itself', 'status "locked" — permanently unusable for posting', 'granularity "quarterly" but the range spans ~1 year (2026-12-31T22:00Z -> 2027-12-30T22:00Z)', 'name "FP01 2027" contradicts periodNumber FP-000002', 'referenced only by 4 audit-log entries, no financial documents'] },
    'JLztfzHulPylaI6dCgX9': { verdict: 'AMBIGUOUS', reasons: ['owner-authored, no fixture marker in the document itself', 'the ONLY candidate that could unblock posting: status "open" and it covers 2026-09-28', 'but 100% of its 6 financial dependents are fixture-driven: descriptions reference PR03 / FINAL1 / FIXU1 suppliers and the -معدلة marker, amounts are round test values 5 and 10', 'granularity "monthly" but the range spans 5 days', 'periodNumber FP-000003 does not match the documented convention', 'does not cover 2026-10-01', 'the account it debits, nBMrm9Uxq9dBgIghg6uq (code 1141), does not exist in the current chart'] },
  },
  recommendedRestoreSet: [],
  recommendedRestoreSetRationale: 'Empty. No document qualifies as EXACT_PREINCIDENT_BUSINESS or clean EXACT_PREINCIDENT_SYSTEM. Two are permanently locked; the third is the only one usable for posting but its entire financial history is test data, its declared granularity contradicts its dates, and its periodNumber departs from the documented convention. Restoring it would not repair the 3 dangling references, which point at a different test-only period id.',
  decisionsRequired: [
    'Is FP-000003 (open, covers today) restored despite its 6 dependents being test postings, or should a properly-formed period be created instead?',
    'If a new period is created, what granularity and periodNumber convention should it follow ("2026-01" / "2026-Q1" / "2026")?',
    'The 2026-09-17 backup contains a well-formed yearly pair (2026, 2027 — status open, granularity yearly, matching spans, conforming periodNumber) that the 2026-09-26 snapshot does not. Is that source acceptable, given it is 9 days older?',
    'Should the 3 dangling references to PRODWF2-20260928-v9cwd-fp (my test debris) be cleaned up in the separate cleanup phase?',
  ],
  finalStatus: 'FISCAL RECOVERY BLOCKED — NO PRODUCTION WRITES',
};
writeFileSync('audit/.fiscal-period-recovery.json', JSON.stringify(out, null, 2));

const L: string[] = [];
const w = (s = '') => L.push(s);
const K = '`';
w('# Fiscal Period Recovery Audit');
w();
w('**Project:** ' + K + 'elhamd-erp-b755a' + K + '  ·  **Date:** 2026-09-28');
w('**Status:** **FISCAL RECOVERY BLOCKED — NO PRODUCTION WRITES**');
w();
w('**Production writes: 0.** Reads: 6. No updates, deletes, merges, upserts or workflow execution.');
w();
w('## 0. The brief\'s premise is incorrect');
w();
w('**The 2026-09-26 snapshot does not contain ' + K + 'fiscal_periods/2026' + K + ' or ' + K + 'fiscal_periods/2027' + K + '.**');
w('Document-id overlap with the 2026-09-17 backup is **zero**:');
w();
w('| Snapshot | Period ids |');
w('|---|---|');
w('| 2026-09-26 | ' + K + '2TMGjxb935zMEhGdjGpi' + K + ', ' + K + 'JLztfzHulPylaI6dCgX9' + K + ', ' + K + 'PfJMASMaHNDY5lsgg2Uz' + K + ' |');
w('| 2026-09-17 | ' + K + '2026' + K + ', ' + K + '2027' + K + ' |');
w('| shared | **none** |');
w();
w('The three periods in the authorized source are different, auto-generated documents created on');
w('**2026-09-24 and 2026-09-26** — *after* the 2026-09-17 backup was taken. They are not the');
w('yearly calendar periods the brief assumed.');
w();
w('## 1. Exact payloads');
w();
for (const p of periods) {
  w('### ' + K + 'fiscal_periods/' + p.documentId + K);
  w();
  w('| Field | Value |');
  w('|---|---|');
  for (const [k, v] of Object.entries(p.payload)) {
    if (k === 'id') continue;
    w('| ' + K + k + K + ' | ' + (typeof v === 'object' && v && v.iso ? K + v.iso + K : K + JSON.stringify(v) + K) + ' |');
  }
  w();
  w('| | |');
  w('|---|---|');
  w('| `createTime` | ' + p.createTime + ' |');
  w('| `updateTime` | ' + p.updateTime + ' |');
  w('| period span | ' + p.spanDays.toFixed(2) + ' days (declared granularity: **' + p.granularity + '**) |');
  w('| payload SHA-256 | ' + K + p.payloadHash + K + ' |');
  w('| dependents | ' + p.dependents.length + (p.dependents.length ? ' — ' + p.dependents.slice(0, 4).map((d) => K + d + K).join(', ') + (p.dependents.length > 4 ? ' …' : '') : '') + ' |');
  w('| permanent-lock fields | ' + (Object.keys(p.permanentLockFields).length ? Object.entries(p.permanentLockFields).map(([k, v]) => K + k + '=' + v + K).join(', ') : 'none') + ' |');
  w();
}
w('## 2. What the application code requires');
w();
w('| Behaviour | Source | Consequence |');
w('|---|---|---|');
w('| Resolution | ' + K + 'FiscalPeriodService.getOpenPeriodForDate' + K + ' — ' + K + 'status == "open"' + K + ' AND ' + K + 'startDate <= ts' + K + ', then ' + K + 'endDate >= ts' + K + ' client-side | only an **open** period can serve a posting |');
w('| ' + K + 'granularity' + K + ' | persisted at ' + K + 'FiscalPeriodService.ts:138' + K + ' and read by **no** resolution path | **not load-bearing** — a granularity/date contradiction cannot block posting |');
w('| Status transitions | ' + K + 'open → [closed]' + K + ', ' + K + 'closed → [locked, open]' + K + ', ' + K + 'locked → []' + K + ' | a **locked** period is permanently unusable |');
w('| ' + K + 'periodNumber' + K + ' convention | ' + K + 'fiscal_periods.ts:18' + K + ' — e.g. ' + K + '2026-01' + K + ', ' + K + '2026-Q1' + K + ', ' + K + '2026' + K + ' | all three snapshot periods use ' + K + 'FP-00000n' + K + ' instead |');
w();
w('## 3. The open period\'s dependents are all test data');
w();
w('**RecommendedRestoreSet = empty.** One conclusion drives it:');
w();
w('| Dependent | Created by | Amount | Description | Fixture marker |');
w('|---|---|---:|---|---|');
for (const d of out.openPeriodDependents) {
  w('| ' + K + d.doc + K + ' | ' + (d.createdBy === 'CRfdtRcyikTOpC9hYPjT37qjejj1' ? 'owner' : String(d.createdBy)) + ' | ' + (d.amount ?? '-') + ' | ' + (d.description ?? d.accountName ?? '-') + ' | **' + d.carriesFixtureMarker + '** |');
}
w();
w('All 4 journal entries are `purchase_receipt` postings for suppliers named **PR03**, **FINAL1** and');
w('**FIXU1**, carry the Arabic fixture suffix **-معدلة** ("modified"), and post round test amounts of');
w('**5 and 10**. **100% of the financial history in this period is fixture activity.**');
w();
w('The 2 account balances reference account ' + K + 'nBMrm9Uxq9dBgIghg6uq' + K + ' (code 1141, المواد الخام), which');
w('**does not exist in the current chart** — so restoring those balances would point at a missing account.');
w();
w('## 4. Classification');
w();
w('| Document | Verdict | Key reasons |');
w('|---|---|---|');
for (const [id, c] of Object.entries<any>(out.classification)) {
  w('| ' + K + id + K + ' | **' + c.verdict + '** | ' + c.reasons.slice(0, 3).join('; ') + ' |');
}
w();
w('No document qualifies as ' + K + 'EXACT_PREINCIDENT_BUSINESS' + K + ' or clean ' + K + 'EXACT_PREINCIDENT_SYSTEM' + K + '.');
w('None is ' + K + 'TEST' + K + ' either — all three were authored by the owner account, not a test user.');
w();
w('## 5. Dependency graph and current state');
w();
w('```');
w('fiscal_periods/PfJMASMaHNDY5lsgg2Uz (locked)      <- 0 references');
w('fiscal_periods/2TMGjxb935zMEhGdjGpi (locked)      <- 4 audit_logs');
w('fiscal_periods/JLztfzHulPylaI6dCgX9 (open)        <- 4 journal_entries + 2 account_balances');
w('                                                          |');
w('                                    (all 6 are fixture-driven postings)');
w('```');
w();
w('**Current production:** ' + K + 'fiscal_periods' + K + ' holds **0** documents. The only live references point at');
w('`PRODWF2-20260928-v9cwd-fp` — **my own test-fixture period id**, which does not exist:');
w();
w('| Document | Dangling reference |');
w('|---|---|');
for (const d of out.currentState.danglingReferences) w('| ' + K + d.split(' ')[0] + K + ' | ' + K + d.split(' ')[1] + K + ' |');
w();
w('Restoring any of the three snapshot periods would **not** repair these, because they point at a');
w('different id.');
w();
w('## 6. A well-formed alternative exists in the older backup');
w();
w('| Document | Start | End | Status | Granularity | periodNumber | SHA-256 |');
w('|---|---|---|---|---|---|---|');
for (const p of older) {
  w('| ' + K + p.documentId + K + ' | ' + p.startDate + ' | ' + p.endDate + ' | ' + p.status + ' | ' + p.granularity + ' | ' + K + p.periodNumber + K + ' | ' + K + p.payloadHash.slice(0, 16) + '…' + K + ' |');
}
w();
w('These conform to the documented convention and their spans match their granularity. But they come from');
w('`scripts/backup-before-wipe.json` (2026-09-17) — **9 days older and not the source authorized for this');
w('audit**. I am surfacing it as an option, not recommending it.');
w();
w('## 7. Recommended restore set');
w();
w('**Empty. Restore none of the three.**');
w();
w('- Two are ' + K + 'locked' + K + ' and can never serve a posting (' + K + 'locked → []' + K + ').');
w('- The third is the only one usable today, but its entire financial history is test activity, its');
w('  declared granularity contradicts a 5-day span, and its ' + K + 'periodNumber' + K + ' departs from the documented convention.');
w('- Restoring it would not repair the 3 dangling references, which point at a different test-only id.');
w();
w('## 8. Decisions required');
w();
for (const [i, d] of out.decisionsRequired.entries()) w((i + 1) + '. ' + d);
w();
w('## 9. Not done, as instructed');
w();
w('No production write. No replacement period created with a different ID. ' + K + 'account_balances' + K + ',');
w(K + 'accounts' + K + ', ' + K + 'accounting_settings/default' + K + ' and ' + K + 'journal_entries' + K + ' all untouched.');
w();
w('> **FISCAL RECOVERY BLOCKED — NO PRODUCTION WRITES**');

writeFileSync('audit/FISCAL-PERIOD-RECOVERY-20260928.md', L.join('\n'), 'utf8');
console.log('wrote audit/FISCAL-PERIOD-RECOVERY-20260928.md and audit/.fiscal-period-recovery.json');
console.log('  ' + out.finalStatus);
console.log('  recommendedRestoreSet = ' + JSON.stringify(out.recommendedRestoreSet) + '  dependentSetCarriesFixtureMarkers=' + out.dependentSetCarriesFixtureMarkers);
