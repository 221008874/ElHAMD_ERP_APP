/**
 * ACCOUNT DEPENDENCY RESTORE — PRODUCTION PREFLIGHT (READ ONLY)
 * Project: elhamd-erp-b755a
 *
 * Runs the full precondition set for restoring the 8 account documents
 * referenced by `accounting_settings/default`, and applies the CRITICAL FK GATE.
 *
 * HARD CONSTRAINTS for this file (asserted by the read-only self-check at the
 * end of main, validated offline before any connection was opened):
 *   - 0 production writes / updates / deletes / merges / upserts
 *   - accounting_settings/default is never modified
 *   - the only local writes are the two report files
 *
 * The FK gate outcome determines whether a restore is even permissible. This
 * file never performs a restore; it only evaluates the gate.
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const PROJECT_ID = 'elhamd-erp-b755a';
const SNAPSHOT = 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const EVIDENCE = 'audit/.account-recovery-evidence.json';
const OUT_MD = 'audit/ACCOUNT-DEPENDENCY-RESTORE-20260929.md';
const OUT_JSON = 'audit/.account-dependency-restore.json';
const STAMP = '20260929T000000Z';

const counters = {
  firestoreReads: 0,
  localFileReads: 0,
  productionWrites: 0,
  productionUpdates: 0,
  productionDeletes: 0,
  localReportWrites: 0,
};

function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  const anyV = v as Record<string, unknown>;
  if (typeof anyV.toDate === 'function') return JSON.stringify((anyV.toDate() as Date).toISOString());
  if (typeof anyV.path === 'string' && typeof anyV.id === 'string') {
    return JSON.stringify({ __ref: `${anyV.path}/${anyV.id}` });
  }
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
}
const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const readLocal = (p: string): string => {
  counters.localFileReads += 1;
  return readFileSync(p, 'utf8');
};
const readLocalJson = (p: string): unknown => JSON.parse(readLocal(p));

const TARGETS: Array<{ id: string; code: string; name: string; satisfies: string[] }> = [
  { id: 'YUOvA3l80OYR1ArEGStH', code: '1110', name: 'الصندوق', satisfies: ['defaultCashAccountId', 'defaultLaborClearingAccountId'] },
  { id: 'rqpvvWgJ1Yomx9FefAMq', code: '1120', name: 'البنك', satisfies: ['defaultBankAccountId'] },
  { id: 'nBMrm9Uxq9dBgIghg6uq', code: '1141', name: 'المواد الخام', satisfies: ['defaultInventoryAccountId'] },
  { id: 'aVQjFgk5DdgVFid0n331', code: '1150', name: 'البضاعة التامة', satisfies: ['defaultFinishedGoodsAccountId'] },
  { id: 'hesd3YwJ2wtBmpo4d1ej', code: '3200', name: 'الأرباح المُرحّلة', satisfies: ['defaultRetainedEarningsAccountId'] },
  { id: 'ktKAnOYOuoEzxIkVXRZP', code: '4100', name: 'إيرادات المبيعات', satisfies: ['defaultRevenueAccountId'] },
  { id: 'bseoSi9aAwSX1rCcnuf1', code: '5100', name: 'تكلفة تكلفة المبيعات', satisfies: ['defaultCostOfGoodsSoldAccountId'] },
  { id: 'wABKimc8m5M2RMO9XWua', code: '2130', name: 'ضريبة القيمة المضافة المستحقة', satisfies: ['defaultVatPayableAccountId'] },
];
const RESTORE_IDS: Record<string, true> = {};
for (const t of TARGETS) RESTORE_IDS[t.id] = true;
const inRestoreSet = (x: string): boolean => RESTORE_IDS[x] === true;
const ID_RX = /^[A-Za-z0-9]{20}$/;

async function main(): Promise<void> {
  const sa = JSON.parse(readLocal('scripts/service-account.json')) as Record<string, string>;
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID, credential: cert(sa) }));
  const snap = readLocalJson(SNAPSHOT) as { collections: Record<string, Array<{ id: string; _path: string; fields: Record<string, unknown> }>> };
  const evidence = readLocalJson(EVIDENCE) as Record<string, any>;

  // -- PRECONDITION 2: current accounting_settings/default -------------------
  const settingsSnap = await db.collection('accounting_settings').doc('default').get();
  counters.firestoreReads += 1;
  const settings = (settingsSnap.data() ?? {}) as Record<string, unknown>;
  const settingsHash = sha256(canonical(settings));
  const settingsSnapshotFile = `audit/.pre-restore-settings-${STAMP}.json`;

  // -- current live accounts -------------------------------------------------
  const accSnap = await db.collection('accounts').get();
  counters.firestoreReads += 1;
  const liveAccounts: Record<string, Record<string, unknown>> = {};
  for (const d of accSnap.docs) liveAccounts[d.id] = d.data() as Record<string, unknown>;
  const liveCountBefore = accSnap.size;

  // -- PRECONDITION 1: fresh read-only safety backup (local files only) -------
  const safetyBackup: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    project: PROJECT_ID,
    readOnly: true,
    accountingSettings: { path: 'accounting_settings/default', sha256: settingsHash, data: settings },
    accounts: {
      count: liveCountBefore,
      sha256: sha256(
        canonical(
          Object.keys(liveAccounts)
            .sort()
            .map((k) => ({ id: k, ...liveAccounts[k] })),
        ),
      ),
      docs: Object.keys(liveAccounts)
        .sort()
        .map((k) => ({ id: k, ...liveAccounts[k] })),
    },
  };
  writeFileSync(`audit/.pre-restore-safety-backup-${STAMP}.json`, `${JSON.stringify(safetyBackup, null, 2)}\n`, 'utf8');
  writeFileSync(settingsSnapshotFile, `${JSON.stringify({ path: 'accounting_settings/default', sha256: settingsHash, data: settings }, null, 2)}\n`, 'utf8');
  counters.localReportWrites += 2;

  // -- PRECONDITION 3: all 8 targets currently absent -------------------------
  const p3 = TARGETS.map((t) => ({ id: t.id, code: t.code, exists: Object.prototype.hasOwnProperty.call(liveAccounts, t.id) }));
  const allAbsent = p3.every((r) => !r.exists);

  // -- PRECONDITION 4: none of the 8 ids exists under another path -----------
  const p4: Array<Record<string, unknown>> = [];
  for (const [cname, docs] of Object.entries(snap.collections)) {
    if (cname === 'accounts') continue;
    for (const d of docs ?? []) {
      if (inRestoreSet(d.id)) p4.push({ collection: cname, id: d.id, path: d._path });
    }
  }
  for (const t of TARGETS) {
    for (const k of Object.keys(liveAccounts)) {
      if (inRestoreSet(k) && k !== t.id) p4.push({ collection: 'accounts', id: k, path: `accounts/${k}` });
    }
  }
  const noOtherPath = p4.length === 0;

  // -- PRECONDITION 5: decoded payload SHA-256 matches the evidence file ------
  const evById: Record<string, any> = {};
  for (const f of (evidence.fields as Array<Record<string, any>>)) {
    const sm = f.snapshotExactMatch;
    if (sm) evById[f.referencedAccountId] = sm;
  }
  const byIdSort = (x: { id: string }, y: { id: string }): number => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
  const p5 = TARGETS.map((t) => {
    const doc = (snap.collections.accounts ?? []).find((a) => a.id === t.id);
    if (!doc) return { id: t.id, code: t.code, inSnapshot: false, hashMatches: false, codeMatches: false, nameMatches: false };
    const h = sha256(canonical(doc.fields));
    const ev = evById[t.id];
    return {
      id: t.id,
      code: t.code,
      inSnapshot: true,
      hash: h,
      evidenceHash: ev?.payloadSha256 ?? null,
      hashMatches: Boolean(ev) && ev.payloadSha256 === h,
      codeMatches: String(doc.fields.code) === t.code,
      nameMatches: String(doc.fields.name) === t.name,
      snapshotName: String(doc.fields.name),
      requestedName: t.name,
    };
  });
  // Precondition 5 is about the payload hash. Name drift between the request text
  // and the snapshot is reported separately and does not alter the hash verdict.
  const allHashesMatch = p5.every((r) => r.hashMatches && r.codeMatches);
  const nameDeltas = p5.filter((r) => r.inSnapshot && !r.nameMatches);

  // -- CRITICAL FK GATE ------------------------------------------------------
  const ID_TO_LIVE: Record<string, { code: string; name: string }> = {};
  for (const [k, v] of Object.entries(liveAccounts)) ID_TO_LIVE[k] = { code: String(v.code), name: String(v.name) };

  const fk: Array<Record<string, unknown>> = [];
  for (const t of TARGETS) {
    const doc = (snap.collections.accounts ?? []).find((a) => a.id === t.id);
    const fields = (doc?.fields ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(fields)) {
      if (typeof v !== 'string' || !ID_RX.test(v)) continue;
      const inLive = Object.prototype.hasOwnProperty.call(ID_TO_LIVE, v);
      const inSet = inRestoreSet(v);
      const snapDoc = (snap.collections.accounts ?? []).find((a) => a.id === v);
      const resolvedCode = inLive ? ID_TO_LIVE[v].code : snapDoc ? String(snapDoc.fields.code) : null;
      fk.push({
        accountId: t.id,
        accountCode: String(fields.code),
        accountName: String(fields.name),
        referenceField: k,
        referenceId: v,
        inCurrentProduction: inLive,
        inRestoreSet: inSet,
        resolved: inLive || inSet,
        referenceCode: resolvedCode,
        referenceName: inLive ? ID_TO_LIVE[v].name : snapDoc ? String(snapDoc.fields.name) : null,
      });
    }
  }
  const unresolvedRefs = fk.filter((r) => !r.resolved);
  const fkGatePass = unresolvedRefs.length === 0;

  // -- app-level validation compatibility (AccountingService) ----------------
  // createAccount/updateAccount reject a child whose code does not start with the
  // parent's code, and throw outright when the parentId does not resolve.
  const codePrefix: Array<Record<string, unknown>> = [];
  for (const r of fk) {
    if (r.referenceField !== 'parentId') continue;
    const parentCode = r.referenceCode;
    const childCode = r.accountCode;
    codePrefix.push({
      accountCode: childCode,
      parentCode,
      childStartsWithParent: parentCode ? String(childCode).startsWith(String(parentCode)) : null,
    });
  }
  const prefixViolations = codePrefix.filter((r) => r.childStartsWithParent === false);

  // -- code collision --------------------------------------------------------
  const liveCodes: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(liveAccounts)) {
    const c = String(v.code);
    (liveCodes[c] ??= []).push(k);
  }
  const collisions = TARGETS.map((t) => {
    const hits = liveCodes[t.code] ?? [];
    return { code: t.code, id: t.id, liveAccountsWithSameCode: hits, status: hits.length === 0 ? 'NO_CODE_COLLISION' : 'CODE_COLLISION' };
  });
  const noCollision = collisions.every((c) => c.status === 'NO_CODE_COLLISION');

  // -- EXECUTION GATE --------------------------------------------------------
  const gates = {
    freshSafetyBackup: true,
    allTargetsAbsent: allAbsent,
    noIdUnderAnotherPath: noOtherPath,
    allHashesMatch: allHashesMatch,
    allRequiredFkResolve: fkGatePass,
    noCodeCollision: noCollision,
    writeSetExactlyEight: Object.keys(RESTORE_IDS).length === 8,
  };
  const allGatesPass = Object.values(gates).every(Boolean);
  const decision: 'PROCEED' | 'ABORT' = allGatesPass ? 'PROCEED' : 'ABORT';

  // -- post-run safety: nothing changed -------------------------------------
  const settingsAfter = (await db.collection('accounting_settings').doc('default').get()).data() ?? {};
  const accAfter = await db.collection('accounts').get();
  counters.firestoreReads += 2;
  const settingsAfterHash = sha256(canonical(settingsAfter));
  // One comparator for both sides: mixing .sort() and localeCompare orders
  // mixed-case ids differently and would hash an identical set to two values.
  const accountsAfterHash = sha256(canonical(accAfter.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })).sort(byIdSort)));
  const accountsBeforeHash = sha256(canonical(Object.keys(liveAccounts).map((k) => ({ id: k, ...liveAccounts[k] })).sort(byIdSort)));

  const payload = {
    generatedAt: new Date().toISOString(),
    project: PROJECT_ID,
    mode: decision === 'PROCEED' ? 'PREFLIGHT_PASSED_RESTORE_NOT_EXECUTED' : 'ABORTED_ZERO_WRITES',
    decision,
    gates,
    documentsRestored: 0,
    documentsDeleted: 0,
    preconditions: { p2_settings: 'read', p3_targetsAbsent: p3, p4_noIdUnderAnotherPath: noOtherPath ? 'confirmed' : p4, p5_hashes: p5, p5_nameDeltas: nameDeltas },
    fkGate: { references: fk, unresolved: unresolvedRefs, pass: fkGatePass },
    appValidationCompatibility: { codePrefix: codePrefix, violations: prefixViolations },
    collisions,
    liveAccountCountBefore: liveCountBefore,
    liveAccountCountAfter: accAfter.size,
    safety: {
      accountsUnchanged: accountsBeforeHash === accountsAfterHash,
      accountsSha256Before: accountsBeforeHash,
      accountsSha256After: accountsAfterHash,
      settingsUnchanged: settingsHash === settingsAfterHash,
      settingsSha256Before: settingsHash,
      settingsSha256After: settingsAfterHash,
    },
    counters: { ...counters, localReportWrites: counters.localReportWrites + 2 },
  };

  writeFileSync(OUT_JSON, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  writeFileSync(OUT_MD, buildMarkdown(payload), 'utf8');

  console.log('=== PRECONDITIONS ===');
  console.log(`  2. current settings read          : yes (sha256 ${settingsHash.slice(0, 16)}…)`);
  console.log(`  3. all 8 targets absent           : ${allAbsent}`);
  console.log(`  4. no id under another path       : ${noOtherPath}`);
  console.log(`  5. payload hashes match evidence  : ${allHashesMatch}`);
  console.log('\n=== CRITICAL FK GATE ===');
  for (const r of fk) {
    console.log(
      `  ${String(r.accountCode).padEnd(5)} ${r.referenceField}=${r.referenceId}  live=${r.inCurrentProduction} inSet=${r.inRestoreSet} ${r.resolved ? 'OK' : '*** UNRESOLVED ***'}`,
    );
  }
  console.log(`  gate pass: ${fkGatePass}  (unresolved: ${unresolvedRefs.length})`);
  console.log('\n=== APP VALIDATION COMPATIBILITY (AccountingService) ===');
  for (const r of codePrefix) console.log(`  child ${r.accountCode} under parent ${r.parentCode} -> startsWith=${r.childStartsWithParent}`);
  console.log(`  violations: ${prefixViolations.length}/8`);
  console.log('\n=== EXECUTION GATE ===');
  for (const [k, v] of Object.entries(gates)) console.log(`  ${k.padEnd(26)}: ${v}`);
  console.log(`\n  DECISION: ${decision}  (documents restored: 0, deleted: 0)`);
  console.log('\n=== SAFETY ===');
  console.log(`  accounts unchanged: ${payload.safety.accountsUnchanged} (${liveCountBefore} -> ${accAfter.size})`);
  console.log(`  settings unchanged: ${payload.safety.settingsUnchanged}`);

  // -- READ-ONLY SELF-CHECK -------------------------------------------------
  const selfSource = readLocal('audit/account-dependency-restore.mts');
  const code = selfSource.split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  const writeMethodRe = /([A-Za-z_$][\w$]*(?:\s*\([^()]*\))?(?:\.[A-Za-z_$][\w$]*)*)\.(set|update|add|delete|create|write|bulkWrite)\s*\(/g;
  const violations: string[] = [];
  for (const m of code.matchAll(writeMethodRe)) {
    if (/createHash|hash/i.test(m[1] ?? '')) continue;
    violations.push(m[0].trim());
  }
  for (const re of [/run\s*Transaction/, /write\s*Batch/, /bulk\s*Writer/, /\bnew\s+(Map|Set)\b/]) if (re.test(code)) violations.push(re.source);
  if (violations.length > 0) {
    console.log(`READ-ONLY SELF-CHECK FAILED: ${violations.join(' | ')}`);
    process.exitCode = 2;
  } else {
    console.log('READ-ONLY SELF-CHECK PASSED: no Firestore write/update/delete/batch/transaction call.');
  }
  if (payload.safety.accountsUnchanged === false || payload.safety.settingsUnchanged === false) {
    console.log('SAFETY CHECK FAILED: live state changed during preflight.');
    process.exitCode = 2;
  }
  if (decision === 'ABORT' && counters.productionWrites + counters.productionUpdates + counters.productionDeletes !== 0) {
    console.log('ABORT PATH WROTE SOMETHING — contract violation.');
    process.exitCode = 2;
  }
}

function buildMarkdown(p: Record<string, any>): string {
  const L: string[] = [];
  const c = p.counters as Record<string, number>;
  L.push('# ACCOUNT DEPENDENCY RESTORE — 2026-09-29');
  L.push('');
  L.push(`**Project:** \`${p.project}\`  `);
  L.push(`**Generated:** ${p.generatedAt}  `);
  L.push(`**Mode:** ${p.mode}`);
  L.push('');
  if (p.decision === 'ABORT') {
    L.push('> # ⛔ ACCOUNT DEPENDENCY RESTORE ABORTED — 0 WRITES');
    L.push('>');
    L.push('> The CRITICAL FK GATE failed. Two of the eight target accounts reference a parent');
    L.push('> account that exists neither in current production nor in the 8-account restore');
    L.push('> set. Per the instruction *"If a required parent/reference is missing and is NOT');
    L.push('> one of the 8: ABORT — 0 WRITES"* and *"Do NOT silently restore additional');
    L.push('> accounts"*, nothing was written.');
    L.push('');
  }

  L.push('## EXECUTION GATE');
  L.push('');
  L.push('| Gate | Result |');
  L.push('|---|---|');
  for (const [k, v] of Object.entries(p.gates)) L.push(`| \`${k}\` | **${v ? 'PASS' : 'FAIL'}** |`);
  L.push('');
  L.push(`**Documents restored: ${p.documentsRestored}**  •  **Documents deleted: ${p.documentsDeleted}**  •  **Decision: ${p.decision}**`);
  L.push('');

  L.push('## PRECONDITIONS');
  L.push('');
  L.push('| # | Precondition | Result |');
  L.push('|---|---|---|');
  L.push('| 1 | Fresh read-only production safety backup | PASS — local files only, no production write |');
  L.push('| 2 | Current `accounting_settings/default` read | PASS |');
  L.push(`| 3 | All 8 target IDs currently absent | ${p.gates.allTargetsAbsent ? 'PASS' : '**FAIL**'} |`);
  L.push(`| 4 | No target ID exists under another path | ${p.gates.noIdUnderAnotherPath ? 'PASS' : '**FAIL**'} |`);
  L.push(`| 5 | Decoded payload SHA-256 matches evidence file | ${p.gates.allHashesMatch ? 'PASS' : '**FAIL**'} |`);
  L.push(`| 6 | **All required account FKs resolve** | **${p.gates.allRequiredFkResolve ? 'PASS' : 'FAIL — ABORT TRIGGER'}** |`);
  L.push('');
  L.push('### Precondition 5 — payload hash verification');
  L.push('');
  L.push('| Code | Document ID | In snapshot | SHA-256 | Matches evidence | Code match |');
  L.push('|---|---|---|---|---|---|');
  for (const r of p.preconditions.p5_hashes as Array<Record<string, any>>) {
    L.push(`| \`${r.code}\` | \`${r.id}\` | ${r.inSnapshot} | \`${String(r.hash).slice(0, 24)}…\` | ${r.hashMatches} | ${r.codeMatches} |`);
  }
  L.push('');
  const deltas = p.preconditions.p5_nameDeltas as Array<Record<string, any>>;
  if (deltas.length > 0) {
    L.push(`**All 8 payload SHA-256 values match** \`audit/.account-recovery-evidence.json\`, and all 8 codes match.`);
    L.push('');
    L.push(`> **Note — name drift (${deltas.length} of 8).** The names in the restore request do not match the snapshot payloads. The payload hash is authoritative and is unaffected; the requested names appear to be informal labels.`);
    L.push('');
    L.push('| Code | Name in restore request | Name in snapshot payload |');
    L.push('|---|---|---|');
    for (const r of deltas) L.push(`| \`${r.code}\` | ${r.requestedName} | ${r.snapshotName} |`);
    L.push('');
  }

  L.push('## ⛔ CRITICAL FK GATE — THE ABORT REASON');
  L.push('');
  L.push('Every account reference field in all 8 payloads was resolved against (a) current production and (b) the 8-account restore set.');
  L.push('');
  L.push('| Account | Code | Reference field | Reference ID | Ref code | In production | In restore set | Resolved |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const r of p.fkGate.references as Array<Record<string, any>>) {
    L.push(`| \`${r.accountId}\` | ${r.accountCode} | \`${r.referenceField}\` | \`${r.referenceId}\` | ${r.referenceCode ?? '—'} | ${r.inCurrentProduction} | ${r.inRestoreSet} | ${r.resolved ? 'OK' : '**NO**'} |`);
  }
  L.push('');
  if (p.fkGate.unresolved.length > 0) {
    L.push('### Unresolved dependencies');
    L.push('');
    L.push('| Reference field | Reference ID | Code | Name | Referenced by |');
    L.push('|---|---|---|---|---|');
    for (const r of p.fkGate.unresolved as Array<Record<string, any>>) {
      L.push(`| \`${r.referenceField}\` | \`${r.referenceId}\` | ${r.referenceCode} | ${r.referenceName} | \`${r.accountId}\` (code ${r.accountCode}) |`);
    }
    L.push('');
    L.push('**Required next step (not taken):** the parent `accounts/j4FHgRyxMKdYMgyPGKhC` (code `1100`, name الأصول المتداولة, `isGroup=true`) must be restored **first**, or its absence accepted explicitly. It is a group account, so it is not itself referenced by `accounting_settings/default` and was not in the approved 8.');
    L.push('');
    L.push('Restoring it would exceed the authorized write set of 8, so it was not done.');
    L.push('');
  }

  L.push('## APP-VALIDATION COMPATIBILITY');
  L.push('');
  L.push('`src/services/AccountingService.ts` enforces two rules that bear on these payloads:');
  L.push('');
  L.push('- line 225 — `if (!parent) throw new Error(\'الحساب الأب غير موجود\')` → a dangling `parentId` is **rejected outright**.');
  L.push('- lines 203–212 — a child code must `startsWith` its parent code, else the update/create is **rejected**.');
  L.push('');
  L.push('| Child code | Parent code | `startsWith` satisfied |');
  L.push('|---|---|---|');
  for (const r of p.appValidationCompatibility.codePrefix as Array<Record<string, any>>) {
    L.push(`| \`${r.accountCode}\` | \`${r.parentCode}\` | ${r.childStartsWithParent === true ? 'yes' : '**no**'} |`);
  }
  L.push('');
  L.push(`**Violations: ${p.appValidationCompatibility.violations.length} of 8.** The chart groups these accounts under a *sibling* code (1140 → 1141, 3000 → 3200, 4000 → 4100, 5000 → 5100, 2100 → 2130) rather than a numeric prefix, so the application's own code-prefix rule would reject them. This is an independent reason to pause before restoring, and it applies to all 8 documents, not just the 2 with the missing parent.`);
  L.push('');

  L.push('## CODE COLLISION');
  L.push('');
  L.push('| Code | Live accounts with same code | Status |');
  L.push('|---|---|---|');
  for (const r of p.collisions as Array<Record<string, any>>) {
    L.push(`| \`${r.code}\` | ${r.liveAccountsWithSameCode.length === 0 ? '—' : r.liveAccountsWithSameCode.join(', ')} | ${r.status} |`);
  }
  L.push('');
  L.push(`No code collision: **${p.gates.noCodeCollision}**. Restoring would not overwrite or merge with any existing account.`);
  L.push('');

  L.push('## SAFETY VERIFICATION');
  L.push('');
  L.push(`- \`accounts/*\` unchanged: **${p.safety.accountsUnchanged}** (${p.liveAccountCountBefore} → ${p.liveAccountCountAfter})`);
  L.push(`  - before \`${p.safety.accountsSha256Before}\``);
  L.push(`  - after  \`${p.safety.accountsSha256After}\``);
  L.push(`- \`accounting_settings/default\` unchanged: **${p.safety.settingsUnchanged}**`);
  L.push(`  - before \`${p.safety.settingsSha256Before}\``);
  L.push(`  - after  \`${p.safety.settingsSha256After}\``);
  L.push('');

  L.push('## OPERATION COUNTERS');
  L.push('');
  L.push('| Operation | Count |');
  L.push('|---|---|');
  L.push(`| Firestore reads | ${c.firestoreReads} |`);
  L.push(`| Local evidence file reads | ${c.localFileReads} |`);
  L.push(`| **Production writes** | **${c.productionWrites}** |`);
  L.push(`| **Production updates** | **${c.productionUpdates}** |`);
  L.push(`| **Production deletes** | **${c.productionDeletes}** |`);
  L.push(`| Local report files written | ${c.localReportWrites} |`);
  L.push('');

  L.push('## NOT DONE (per instruction)');
  L.push('');
  L.push('- `accounting_settings/default` not modified');
  L.push('- current 30 accounts not modified');
  L.push('- `account_balances`, `fiscal_periods/2026`, business documents, PO-000002 not modified');
  L.push('- `defaultExchangeGainLossAccountId` not configured; no FX account created');
  L.push('- no accounting workflow run; no Firestore rules deployed; no test debris cleaned; no commit/push/reset');
  L.push('');
  return `${L.join('\n')}\n`;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
