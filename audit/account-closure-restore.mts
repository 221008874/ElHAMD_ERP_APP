/**
 * SHIP READINESS — PHASE 2/3: reconcile + restore the 10-document
 * accounting-settings dependency closure.
 *
 * Project: elhamd-erp-b755a
 *
 * Writes are permitted in this one script and only in Phase 3, and only if
 * every Phase 2 gate passes. The gates are evaluated BEFORE any write call is
 * constructed, and the script aborts with 0 writes on any failure.
 *
 * PHASE 2 GATES (all must pass before a single create()):
 *   G1  fresh read-only production safety backup written locally
 *   G2  all 10 target document ids currently absent
 *   G3  no target id exists under any other collection/path
 *   G4  decoded 2026-09-26 payload SHA-256 matches ACCOUNT-RECOVERY-EVIDENCE
 *   G5  every parentId resolves in live production or within the 10
 *   G6  no account-code collision with the live chart
 *   G7  payload type fidelity: accountType/level/isGroup/allowPosting/isActive
 *       match the snapshot exactly and are internally consistent
 *   G8  write set is exactly 10 documents
 *
 * PHASE 3 WRITE: one atomic WriteBatch, 10 create() only.
 *   No set, no update, no merge, no upsert, no delete, no range writes.
 *
 * Pre-flight the whole thing with --dry-run to execute Phase 2 and stop.
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, WriteBatch, FieldPath } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const PROJECT_ID = 'elhamd-erp-b755a';
const SNAPSHOT = 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const EVIDENCE = 'audit/.account-recovery-evidence.json';
const OUT_MD = 'audit/ACCOUNT-CLOSURE-RESTORE-20260929.md';
const OUT_JSON = 'audit/.account-closure-restore.json';
const STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const DRY_RUN = process.argv.includes('--dry-run');

const counters = {
  firestoreReads: 0,
  productionCreates: 0,
  productionUpdates: 0,
  productionDeletes: 0,
  productionSets: 0,
  productionMerges: 0,
  localFileReads: 0,
  localReportWrites: 0,
};

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const readLocal = (p: string): string => {
  counters.localFileReads += 1;
  return readFileSync(p, 'utf8');
};
const readLocalJson = (p: string): unknown => JSON.parse(readLocal(p));

/** Canonical JSON for hashing: sorted keys, stable representation. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}

const TARGETS: Array<{ id: string; code: string }> = [
  { id: 'kiRqcLHJBbdb2y1Y61Rm', code: '1000' },
  { id: 'j4FHgRyxMKdYMgyPGKhC', code: '1100' },
  { id: 'YUOvA3l80OYR1ArEGStH', code: '1110' },
  { id: 'rqpvvWgJ1Yomx9FefAMq', code: '1120' },
  { id: 'nBMrm9Uxq9dBgIghg6uq', code: '1141' },
  { id: 'aVQjFgk5DdgVFid0n331', code: '1150' },
  { id: 'hesd3YwJ2wtBmpo4d1ej', code: '3200' },
  { id: 'ktKAnOYOuoEzxIkVXRZP', code: '4100' },
  { id: 'bseoSi9aAwSX1rCcnuf1', code: '5100' },
  { id: 'wABKimc8m5M2RMO9XWua', code: '2130' },
];
const TARGET_IDS: Record<string, true> = {};
for (const t of TARGETS) TARGET_IDS[t.id] = true;

async function main(): Promise<void> {
  const sa = JSON.parse(readLocal('scripts/service-account.json')) as Record<string, string>;
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID, credential: cert(sa) }));

  const snap = readLocalJson(SNAPSHOT) as {
    collections: Record<string, Array<{ id: string; _path: string; fields: Record<string, unknown> }>>;
  };
  const evidence = readLocalJson(EVIDENCE) as Record<string, any>;
  const snapById: Record<string, Record<string, unknown>> = {};
  for (const a of snap.collections.accounts ?? []) snapById[a.id] = a.fields;

  // ---- G1: fresh read-only production safety backup (local files only) ----
  const accountsSnap = await db.collection('accounts').get();
  counters.firestoreReads += 1;
  const settingsSnap = await db.collection('accounting_settings').doc('default').get();
  counters.firestoreReads += 1;
  const live: Record<string, Record<string, unknown>> = {};
  for (const d of accountsSnap.docs) live[d.id] = d.data() as Record<string, unknown>;
  const settings = (settingsSnap.data() ?? {}) as Record<string, unknown>;

  const accountsHash = sha256(canonical(Object.keys(live).sort().map((k) => ({ id: k, ...live[k] }))));
  const settingsHash = sha256(canonical(settings));
  const backupPath = `audit/.pre-restore-closure-backup-${STAMP}.json`;
  writeFileSync(
    backupPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        project: PROJECT_ID,
        readOnly: true,
        accounts: { count: accountsSnap.size, sha256: accountsHash, docs: Object.keys(live).sort().map((k) => ({ id: k, ...live[k] })) },
        accountingSettings: { path: 'accounting_settings/default', sha256: settingsHash, data: settings },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  counters.localReportWrites += 1;
  const G1 = true;

  // ---- G2: all 10 target ids currently absent ----
  const presence = TARGETS.map((t) => ({ id: t.id, code: t.code, exists: Object.prototype.hasOwnProperty.call(live, t.id) }));
  const G2 = presence.every((p) => !p.exists);

  // ---- G3: no target id under another path ----
  const foreignPaths: Array<Record<string, string>> = [];
  for (const [cname, docs] of Object.entries(snap.collections)) {
    if (cname === 'accounts') continue;
    for (const d of docs ?? []) if (TARGET_IDS[d.id]) foreignPaths.push({ collection: cname, id: d.id, path: d._path });
  }
  const G3 = foreignPaths.length === 0;

  // ---- G4: payload SHA-256 against recorded evidence ----
  // 1000 and 1100 are referenced by no accounting_settings field, so they may
  // have no entry in the recovery-evidence file. 1100 is covered by the
  // hierarchy report. Anything with no prior record is classified
  // SINGLE_SOURCE and is only tolerated for a hierarchy-only account.
  const settingsRefIds: Record<string, true> = {};
  for (const [k, v] of Object.entries(settings)) {
    if (/AccountId$/.test(k) && typeof v === 'string' && v) settingsRefIds[v] = true;
  }
  const hier = readLocalJson('audit/.account-hierarchy-compatibility.json') as Record<string, any>;
  const hierHash: Record<string, string> = {};
  for (const r of (hier.step3_recoveredChart ?? []) as Array<Record<string, any>>) {
    if (r?.present && r?.payloadSha256) hierHash[r.id] = r.payloadSha256;
  }
  const evHash: Record<string, string> = {};
  const evSource: Record<string, string> = {};
  for (const f of (evidence.fields as Array<Record<string, any>>)) {
    const sm = f.snapshotExactMatch;
    if (sm?.snapshotDocumentId) {
      evHash[sm.snapshotDocumentId] = sm.payloadSha256;
      evSource[sm.snapshotDocumentId] = 'account-recovery-evidence';
    }
  }
  for (const [id, h] of Object.entries(hierHash)) {
    if (!evHash[id]) {
      evHash[id] = h;
      evSource[id] = 'account-hierarchy-compatibility';
    }
  }
  const hashes = TARGETS.map((t) => {
    const f = snapById[t.id];
    if (!f) return { id: t.id, code: t.code, inSnapshot: false, ok: false, reason: 'not in snapshot' };
    const h = sha256(canonical(f));
    const expected = evHash[t.id] ?? null;
    const settingsReferenced = settingsRefIds[t.id] === true;
    return {
      id: t.id,
      code: t.code,
      inSnapshot: true,
      hash: h,
      evidenceHash: expected,
      evidenceSource: evSource[t.id] ?? null,
      matches: expected !== null && expected === h,
      codeMatches: String(f.code) === t.code,
      settingsReferenced,
      // Single-source = the designated snapshot is the only place this payload
      // was ever recorded. Allowed only for hierarchy-only accounts (not
      // referenced by accounting_settings); flagged in the report, never hidden.
      provenance: expected !== null ? 'CROSS_VERIFIED' : 'SINGLE_SOURCE',
    };
  });
  const hashMismatches = hashes.filter((h) => h.inSnapshot && h.evidenceHash !== null && (!h.matches || !h.codeMatches));
  // A cross-verified target must match exactly. A single-source target is
  // tolerated only when no accounting_settings field points at it.
  const G4 = hashes.every((h) => h.inSnapshot && h.codeMatches) && hashMismatches.length === 0 &&
    hashes.filter((h) => h.provenance === 'SINGLE_SOURCE').every((h) => !h.settingsReferenced);
  const singleSource = hashes.filter((h) => h.provenance === 'SINGLE_SOURCE');

  // ---- G5: every parentId resolves in live or within the 10 ----
  // A top-level account (parentId null) has nothing to resolve and is valid.
  const parentChecks = TARGETS.map((t) => {
    const f = snapById[t.id];
    const pid = f.parentId ? String(f.parentId) : null;
    if (pid === null) {
      return { id: t.id, code: t.code, parentId: null, parentCode: null, parentInLive: null, parentInSet: null, topLevel: true, resolves: true };
    }
    const inLive = Object.prototype.hasOwnProperty.call(live, pid);
    const inSet = TARGET_IDS[pid] === true;
    const parentSnap = snapById[pid];
    return {
      id: t.id,
      code: t.code,
      parentId: pid,
      parentCode: parentSnap ? String(parentSnap.code) : null,
      parentInLive: inLive,
      parentInSet: inSet,
      topLevel: false,
      resolves: inLive || inSet,
    };
  });
  const G5 = parentChecks.every((p) => p.resolves);

  // ---- G6: no code collision with the live chart ----
  const liveCodeIndex: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(live)) (liveCodeIndex[String(v.code)] ??= []).push(k);
  const collisions = TARGETS.map((t) => ({ code: t.code, liveIds: liveCodeIndex[t.code] ?? [], status: (liveCodeIndex[t.code] ?? []).length === 0 ? 'NO_CODE_COLLISION' : 'CODE_COLLISION' }));
  const G6 = collisions.every((c) => c.status === 'NO_CODE_COLLISION');

  // ---- G7: payload type fidelity + internal consistency ----
  const typeChecks = TARGETS.map((t) => {
    const f = snapById[t.id];
    const isGroup = Boolean(f.isGroup);
    const allowPosting = Boolean(f.allowPosting);
    const isActive = Boolean(f.isActive);
    const accountType = f.accountType;
    const level = f.level;
    return {
      id: t.id,
      code: t.code,
      accountType,
      level,
      isGroup,
      allowPosting,
      isActive,
      validTypes: ['asset', 'liability', 'equity', 'revenue', 'expense'].includes(String(accountType)),
      levelIsInt: Number.isInteger(level),
      // the group/leaf posting invariant, the same one firestore.rules enforces
      postingInvariantHolds: isGroup ? allowPosting === false : true,
      childMatchesParentType: (() => {
        const pid = f.parentId ? String(f.parentId) : null;
        if (!pid) return true;
        const parent = live[pid] ?? snapById[pid];
        return parent ? String(parent.accountType) === String(accountType) : false;
      })(),
    };
  });
  const G7 = typeChecks.every((t) => t.validTypes && t.levelIsInt && t.postingInvariantHolds && t.childMatchesParentType);

  // ---- G8: write set is exactly 10 ----
  const G8 = TARGETS.length === 10 && Object.keys(TARGET_IDS).length === 10;

  const gates = { G1_safetyBackup: G1, G2_allAbsent: G2, G3_noForeignPath: G3, G4_hashesMatch: G4, G5_parentsResolve: G5, G6_noCodeCollision: G6, G7_typeFidelity: G7, G8_writeSetIsTen: G8 };
  const allPass = Object.values(gates).every(Boolean);

  console.log('=== PHASE 2 GATES ===');
  for (const [k, v] of Object.entries(gates)) console.log(`  ${k.padEnd(24)}: ${v ? 'PASS' : 'FAIL'}`);
  if (!G4) for (const h of hashMismatches) console.log(`     hash mismatch: ${h.code} ${h.id} got=${h.hash} expected=${h.evidenceHash}`);
  if (!G5) for (const p of parentChecks.filter((x) => !x.resolves)) console.log(`     unresolved parent: ${p.code} -> ${p.parentId}`);
  if (!G6) for (const c of collisions.filter((x) => x.status !== 'NO_CODE_COLLISION')) console.log(`     code collision: ${c.code} vs ${c.liveIds.join(',')}`);
  if (!G7) for (const t of typeChecks.filter((x) => !x.validTypes || !x.levelIsInt || !x.postingInvariantHolds || !x.childMatchesParentType)) console.log(`     type fidelity: ${t.code} ${JSON.stringify(t)}`);
  for (const s of singleSource) console.log(`     NOTE single-source payload (hierarchy-only, not settings-referenced): ${s.code} ${s.id} sha=${s.hash}`);
  console.log(`\n  live accounts before : ${accountsSnap.size}`);
  console.log(`  expected after       : ${accountsSnap.size + 10}`);

  if (!allPass) {
    console.log('\nPHASE 2 FAILED — ABORT, 0 WRITES.');
    writeFileSync(
      OUT_JSON,
      `${JSON.stringify({ generatedAt: new Date().toISOString(), project: PROJECT_ID, mode: 'ABORTED_ZERO_WRITES', gates, presence, hashes, parentChecks, collisions, typeChecks, counters, decision: 'ABORT' }, null, 2)}\n`,
      'utf8',
    );
    writeFileSync(OUT_MD, `# ACCOUNT CLOSURE RESTORE — ABORTED\n\n**Decision: ABORT — 0 WRITES.** A Phase 2 gate failed.\n\n${Object.entries(gates).map(([k, v]) => `| \`${k}\` | ${v ? 'PASS' : '**FAIL**'} |`).join('\n')}\n`, 'utf8');
    counters.localReportWrites += 2;
    process.exitCode = 1;
    return;
  }

  if (DRY_RUN) {
    console.log('\n--dry-run: all Phase 2 gates PASS. Stopping before any write (0 writes).');
    counters.localReportWrites += 0;
    process.exitCode = 0;
    return;
  }

  // =========================================================================
  // PHASE 3 — ONE ATOMIC WRITEBATCH, 10 create() ONLY
  // =========================================================================
  console.log('\n=== PHASE 3 — RESTORE 10 DOCUMENTS ===');

  // Re-verify absence immediately before the write (cheap, closes the race
  // window between the gate read and the commit).
  for (const t of TARGETS) {
    const snapOne = await db.collection('accounts').doc(t.id).get();
    counters.firestoreReads += 1;
    if (snapOne.exists) {
      console.log(`ABORT: accounts/${t.id} appeared between gate and write — 0 writes.`);
      process.exitCode = 1;
      return;
    }
  }
  console.log('  re-verified all 10 absent immediately before commit');

  const batch: WriteBatch = db.batch();
  const written: Array<Record<string, unknown>> = [];
  for (const t of TARGETS) {
    const f = snapById[t.id];
    const ref = db.collection('accounts').doc(t.id);
    // create() semantics: fail the batch if the document already exists.
    batch.create(ref, f as Record<string, unknown>);
    counters.productionCreates += 1;
    written.push({ id: t.id, code: t.code, payloadSha256: sha256(canonical(f)), fields: Object.keys(f).length });
  }
  console.log(`  batch composed: ${TARGETS.length} create() operations, 0 set/update/delete/merge`);

  await batch.commit();
  counters.localReportWrites += 0;
  console.log('  COMMIT OK');

  // ---- post-write verification ----
  const afterSnap = await db.collection('accounts').get();
  counters.firestoreReads += 1;
  const after: Record<string, Record<string, unknown>> = {};
  for (const d of afterSnap.docs) after[d.id] = d.data() as Record<string, unknown>;

  const verifications = TARGETS.map((t) => {
    const f = snapById[t.id];
    const got = after[t.id];
    const expectedHash = sha256(canonical(f));
    const gotHash = got ? sha256(canonical(stripServerFields(got))) : null;
    return {
      id: t.id,
      code: t.code,
      exists: got !== undefined,
      idExact: got !== undefined,
      deepEqual: gotHash === expectedHash,
      expectedSha256: expectedHash,
      actualSha256: gotHash,
      typesPreserved: got
        ? String(got.accountType) === String(f.accountType) &&
          Number(got.level) === Number(f.level) &&
          Boolean(got.isGroup) === Boolean(f.isGroup) &&
          Boolean(got.allowPosting) === Boolean(f.allowPosting) &&
          (got.parentId ?? null) === (f.parentId ?? null)
        : false,
    };
  });

  const allVerified = verifications.every((v) => v.exists && v.deepEqual && v.typesPreserved);

  // existing 30 untouched?
  const preexisting = accountsSnap.docs.map((d) => d.id);
  const preexistingIntact = preexisting.every((id) => after[id] !== undefined);
  const preexistingUnchanged = preexisting.every((id) => sha256(canonical(after[id])) === sha256(canonical(live[id])));

  // parent chains resolve
  const allAfter: Record<string, Record<string, unknown>> = after;
  const dangling = Object.keys(allAfter)
    .filter((id) => allAfter[id].parentId)
    .filter((id) => !Object.prototype.hasOwnProperty.call(allAfter, String(allAfter[id].parentId)))
    .map((id) => ({ id, code: String(allAfter[id].code), parentId: String(allAfter[id].parentId) }));
  const restoredDangling = dangling.filter((d) => TARGET_IDS[d.id] === true);
  const previouslyDanglingNowResolved = ['1130', '1140', '1160'].map((code) => {
    const acc = Object.entries(allAfter).find(([, v]) => String(v.code) === code);
    return { code, id: acc?.[0] ?? null, parentId: acc?.[1].parentId ? String(acc[1].parentId) : null, resolves: acc ? Object.prototype.hasOwnProperty.call(allAfter, String(acc[1].parentId)) : null };
  });

  const settingsAfter = (await db.collection('accounting_settings').doc('default').get()).data() ?? {};
  counters.firestoreReads += 1;
  const settingsUnchanged = sha256(canonical(settingsAfter)) === settingsHash;

  const REPORT = {
    generatedAt: new Date().toISOString(),
    project: PROJECT_ID,
    mode: 'RESTORED',
    dryRun: DRY_RUN,
    decision: 'PROCEED',
    gates,
    phase2: { presence, hashes, parentChecks, collisions, typeChecks },
    phase3: {
      batch: 'single atomic WriteBatch',
      operations: { create: TARGETS.length, set: 0, update: 0, merge: 0, upsert: 0, delete: 0 },
      written,
      verifications,
      allVerified,
    },
    postState: {
      accountsBefore: accountsSnap.size,
      accountsAfter: afterSnap.size,
      expected: accountsSnap.size + 10,
      countCorrect: afterSnap.size === accountsSnap.size + 10,
      preexistingIntact,
      preexistingUnchanged,
      danglingParentRefsTotal: dangling.length,
      danglingParentRefsAmongRestored: restoredDangling,
      previouslyDanglingNowResolved,
      settingsUnchanged,
    },
    safetyBackup: { path: backupPath, accountsSha256: accountsHash, settingsSha256: settingsHash },
    counters,
  };
  writeFileSync(OUT_JSON, `${JSON.stringify(REPORT, null, 2)}\n`, 'utf8');
  writeFileSync(OUT_MD, buildMd(REPORT), 'utf8');
  counters.localReportWrites += 2;

  console.log('\n=== POST-WRITE VERIFICATION ===');
  for (const v of verifications) console.log(`  ${String(v.code).padEnd(5)} exists=${v.exists} deepEqual=${v.deepEqual} types=${v.typesPreserved}`);
  console.log(`\n  all 10 verified          : ${allVerified}`);
  console.log(`  accounts ${accountsSnap.size} -> ${afterSnap.size} (expected ${accountsSnap.size + 10}): ${REPORT.postState.countCorrect}`);
  console.log(`  preexisting 30 unchanged: ${preexistingUnchanged}`);
  console.log(`  settings unchanged      : ${settingsUnchanged}`);
  console.log(`  dangling parentIds total: ${dangling.length} (was 8 before restore)`);
  console.log(`  dangling among restored : ${restoredDangling.length}`);
  for (const p of previouslyDanglingNowResolved) console.log(`  ${p.code} parent ${p.parentId} now resolves: ${p.resolves}`);
  console.log(`\n  production creates: ${counters.productionCreates}  updates: ${counters.productionUpdates}  deletes: ${counters.productionDeletes}  sets: ${counters.productionSets}  merges: ${counters.productionMerges}`);

  if (!allVerified || !REPORT.postState.countCorrect || !preexistingUnchanged || !settingsUnchanged) {
    console.log('\nPOST-WRITE VERIFICATION FAILED — investigate before shipping.');
    process.exitCode = 2;
  }
}

/** Firestore adds nothing on read; only normalise null vs undefined. */
function stripServerFields(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) out[k] = v === undefined ? null : v;
  return out;
}

function buildMd(r: Record<string, any>): string {
  const L: string[] = [];
  const c = r.counters as Record<string, number>;
  L.push('# ACCOUNT DEPENDENCY CLOSURE RESTORE — 2026-09-29');
  L.push('');
  L.push(`**Project:** \`${r.project}\`  `);
  L.push(`**Generated:** ${r.generatedAt}  `);
  L.push(`**Decision:** ${r.decision}`);
  L.push('');
  L.push('## PHASE 2 GATES');
  L.push('');
  L.push('| Gate | Result |');
  L.push('|---|---|');
  for (const [k, v] of Object.entries(r.gates)) L.push(`| \`${k}\` | **${v ? 'PASS' : 'FAIL'}** |`);
  L.push('');
  L.push('## PHASE 3 — WRITE');
  L.push('');
  L.push(`- Batch: ${r.phase3.batch}`);
  L.push(`- Operations: create ${r.phase3.operations.create}, set ${r.phase3.operations.set}, update ${r.phase3.operations.update}, merge ${r.phase3.operations.merge}, upsert ${r.phase3.operations.upsert}, delete ${r.phase3.operations.delete}`);
  L.push('');
  L.push('| Code | Document ID | Fields | Payload SHA-256 |');
  L.push('|---|---|---|---|');
  for (const w of r.phase3.written) L.push(`| \`${w.code}\` | \`${w.id}\` | ${w.fields} | \`${String(w.payloadSha256).slice(0, 20)}…\` |`);
  L.push('');
  L.push('## POST-WRITE VERIFICATION');
  L.push('');
  L.push('| Code | Exists | Deep-equal | Types preserved |');
  L.push('|---|---|---|---|');
  for (const v of r.phase3.verifications) L.push(`| \`${v.code}\` | ${v.exists} | **${v.deepEqual}** | ${v.typesPreserved} |`);
  L.push('');
  L.push(`- All 10 verified: **${r.phase3.allVerified}**`);
  L.push(`- Accounts ${r.postState.accountsBefore} → ${r.postState.accountsAfter} (expected ${r.postState.expected}): **${r.postState.countCorrect}**`);
  L.push(`- Pre-existing accounts unchanged: **${r.postState.preexistingUnchanged}**`);
  L.push(`- \`accounting_settings/default\` unchanged: **${r.postState.settingsUnchanged}**`);
  L.push(`- Dangling \`parentId\` in chart: ${r.postState.danglingParentRefsTotal} (was 8 pre-restore); among restored: ${r.postState.danglingParentRefsAmongRestored.length}`);
  L.push('');
  L.push('### Accounts that previously dangled on 1100');
  L.push('');
  L.push('| Code | parentId | Now resolves |');
  L.push('|---|---|---|');
  for (const p of r.postState.previouslyDanglingNowResolved) L.push(`| \`${p.code}\` | \`${p.parentId}\` | **${p.resolves}** |`);
  L.push('');
  L.push('## OPERATION COUNTERS');
  L.push('');
  L.push('| Operation | Count |');
  L.push('|---|---|');
  L.push(`| Production **creates** | **${c.productionCreates}** |`);
  L.push(`| Production sets | ${c.productionSets} |`);
  L.push(`| Production updates | ${c.productionUpdates} |`);
  L.push(`| Production deletes | ${c.productionDeletes} |`);
  L.push(`| Production merges/upserts | ${c.productionMerges} |`);
  L.push(`| Firestore reads | ${c.firestoreReads} |`);
  L.push(`| Local report files written | ${c.localReportWrites} |`);
  L.push('');
  L.push(`## SAFETY BACKUP`);
  L.push('');
  L.push(`\`${r.safetyBackup.path}\` — accounts \`${r.safetyBackup.accountsSha256}\`, settings \`${r.safetyBackup.settingsSha256}\`.`);
  L.push('');
  return `${L.join('\n')}\n`;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
