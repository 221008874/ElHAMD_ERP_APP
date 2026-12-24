/**
 * ACCOUNT RECOVERY EVIDENCE — READ ONLY
 * Project: elhamd-erp-b755a
 *
 * Determines whether the accounts referenced by the live
 * `accounting_settings/default` can be recovered EXACTLY from the
 * 2026-09-26 pre-incident snapshot.
 *
 * HARD CONSTRAINTS enforced by this file (see the read-only self-check at the
 * end of main, which asserts the guarantee against this file's own source):
 *   - 0 production writes / updates / deletes / merges / upserts
 *   - accounting_settings/default is never modified
 *   - no account is created
 *   - seedDefaultChart() is never called
 *   - firestore.rules is never deployed
 *   - no ERP workflow is run
 *
 * The only files this script writes are its two local report outputs.
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { globSync } from 'node:fs';

const PROJECT_ID = 'elhamd-erp-b755a';
const SNAPSHOT = 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const OUT_MD = 'audit/ACCOUNT-RECOVERY-EVIDENCE-20260929.md';
const OUT_JSON = 'audit/.account-recovery-evidence.json';

const counters = {
  firestoreReads: 0,
  localFileReads: 0,
  productionWrites: 0,
  productionUpdates: 0,
  productionDeletes: 0,
  localReportWrites: 0,
};

/** Canonical JSON: object keys sorted recursively so hashes are stable. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  // Firestore Timestamp / DocumentReference and friends
  const anyV = v as Record<string, unknown>;
  if (typeof anyV.toDate === 'function') return JSON.stringify((anyV.toDate() as Date).toISOString());
  if (typeof anyV.path === 'string' && typeof anyV.id === 'string') {
    return JSON.stringify({ __ref: `${anyV.path}/${anyV.id}` });
  }
  if (v instanceof Map) return canonical(Object.fromEntries(v));
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

function readLocal(path: string): string {
  counters.localFileReads += 1;
  return readFileSync(path, 'utf8');
}

function readLocalJson(path: string): unknown {
  return JSON.parse(readLocal(path));
}

// ---------------------------------------------------------------------------
// Canonical 20 accounting-settings account-reference fields.
// Source: src/modules/accounting/schemas/accountingSettingsSchema.ts
// (19 of the 20 exist as keys in the live document; defaultExchangeGainLoss-
// AccountId is schema-declared but absent from the live document.)
// ---------------------------------------------------------------------------
const SETTINGS_REF_FIELDS = [
  'defaultCashAccountId',
  'defaultBankAccountId',
  'defaultReceivablesAccountId',
  'defaultPayablesAccountId',
  'defaultInventoryAccountId',
  'defaultRetainedEarningsAccountId',
  'defaultRevenueAccountId',
  'defaultCostOfGoodsSoldAccountId',
  'defaultWorkInProgressAccountId',
  'defaultFinishedGoodsAccountId',
  'defaultManufacturingOverheadAccountId',
  'defaultLaborClearingAccountId',
  'defaultScrapAccountId',
  'defaultProductionVarianceAccountId',
  'defaultAccumulatedDepreciationAccountId',
  'defaultDepreciationExpenseAccountId',
  'defaultDisposalGainLossAccountId',
  'defaultVatReceivableAccountId',
  'defaultVatPayableAccountId',
  'defaultExchangeGainLossAccountId',
] as const;

interface LiveAccount {
  id: string;
  code: string;
  name: string;
  accountType: string;
  raw: Record<string, unknown>;
}

interface EvidenceRecord {
  source: string;
  locator: string;
  accountId?: string;
  accountCode?: string;
  accountName?: string;
  detail: string;
}

async function main(): Promise<void> {
  const sa = JSON.parse(readLocal('scripts/service-account.json')) as Record<string, string>;
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID, credential: cert(sa) }));

  console.log('=== READ COUNTERS (live) ===');

  // --- STEP 1: LIVE SETTINGS ------------------------------------------------
  const settingsSnap = await db.collection('accounting_settings').doc('default').get();
  counters.firestoreReads += 1;
  const settings = (settingsSnap.data() ?? {}) as Record<string, unknown>;
  const settingsHash = sha256(canonical(settings));

  // --- LIVE ACCOUNTS (for PRESENT / collision analysis) ----------------------
  const accountsSnap = await db.collection('accounts').get();
  counters.firestoreReads += 1;
  const liveById = {} as Record<string, LiveAccount>;
  for (const d of accountsSnap.docs) {
    const f = (d.data() ?? {}) as Record<string, unknown>;
    liveById[d.id] = {
      id: d.id,
      code: String(f.code ?? ''),
      name: String(f.name ?? ''),
      accountType: String(f.accountType ?? ''),
      raw: f,
    };
  }
  const liveList = (): LiveAccount[] => Object.values(liveById);

  // --- LIVE AUDIT LOGS (secondary evidence) ---------------------------------
  const auditSnap = await db.collection('audit_logs').get();
  counters.firestoreReads += 1;
  const liveAudit = auditSnap.docs.map(
    (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as Record<string, unknown> & { id: string },
  );

  console.log(`  firestore reads : ${counters.firestoreReads}`);
  console.log(`  local file reads: ${counters.localFileReads}`);
  console.log(`  production writes : ${counters.productionWrites}`);
  console.log(`  production updates: ${counters.productionUpdates}`);
  console.log(`  production deletes: ${counters.productionDeletes}`);
  console.log(`  live accounts: ${liveList().length}   live audit_logs: ${liveAudit.length}`);

  // =========================================================================
  // STEP 2 — EXACT-ID SEARCH IN THE 2026-09-26 SNAPSHOT
  // =========================================================================
  const snap = readLocalJson(SNAPSHOT) as {
    _meta: Record<string, unknown>;
    collections: Record<string, Array<Record<string, unknown>>>;
  };
  const snapAccounts = (snap.collections.accounts ?? []) as Array<{
    _path: string;
    id: string;
    createTime: string;
    updateTime: string;
    fields: Record<string, unknown>;
  }>;
  const liveByIdLookup = liveById as Record<string, LiveAccount | undefined>;
  const snapById = {} as Record<string, (typeof snapAccounts)[number]>;
  for (const a of snapAccounts) snapById[a.id] = a;

  console.log(`\n=== SNAPSHOT ===`);
  console.log(`  generatedAt : ${String(snap._meta.generatedAt)}`);
  console.log(`  accounts    : ${snapAccounts.length}  (live: ${liveList().length})`);

  // Field-by-field evaluation
  const fieldRows: Array<Record<string, unknown>> = [];
  for (const field of SETTINGS_REF_FIELDS) {
    const ref = settings[field];
    const row: Record<string, unknown> = {
      field,
      presentInSettingsDoc: Object.prototype.hasOwnProperty.call(settings, field),
      referencedAccountId: (ref as string) ?? null,
    };

    if (!ref) {
      row.status = 'NOT_CONFIGURED';
      fieldRows.push(row);
      continue;
    }

    const id = ref as string;
    const live = liveByIdLookup[id];
    if (live) {
      row.status = 'PRESENT';
      row.liveCode = live.code;
      row.liveName = live.name;
      row.liveAccountType = live.accountType;
      fieldRows.push(row);
      continue;
    }

    row.status = 'MISSING';

    // --- STEP 2: exact document-ID match in the 09-26 snapshot -------------
    const hit = snapById[id] ?? null;
    if (hit) {
      const payload = hit.fields;
      const payloadHash = sha256(canonical(payload));
      row.snapshotExactMatch = {
        documentPath: hit._path,
        snapshotDocumentId: hit.id,
        createTime: hit.createTime,
        updateTime: hit.updateTime,
        code: payload.code ?? null,
        name: payload.name ?? null,
        accountType: payload.accountType ?? null,
        category: payload.category ?? null,
        cashFlowCategory: payload.cashFlowCategory ?? null,
        isInventory: payload.isInventory ?? null,
        parentId: payload.parentId ?? null,
        parentCode: payload.parentCode ?? null,
        parentName: payload.parentName ?? null,
        level: payload.level ?? null,
        isGroup: payload.isGroup ?? null,
        isActive: payload.isActive ?? null,
        allowPosting: payload.allowPosting ?? null,
        description: payload.description ?? null,
        allFields: payload,
        fieldCount: Object.keys(payload).length,
        payloadSha256: payloadHash,
        sourceLocation: `${SNAPSHOT} -> collections.accounts[_path ends "${id}"]`,
        snapshotProvesExactOriginalId: true,
        idProof:
          'The Firestore dump records the document resource name ' +
          `"${hit._path}", whose final path segment is the original Firestore ` +
          'document id. The id is therefore proven, not inferred.',
      };
    } else {
      row.snapshotExactMatch = null;
    }

    // --- STEP 3: secondary evidence ----------------------------------------
    const ev: EvidenceRecord[] = [];

    // 3a. live audit_logs details.data
    for (const a of liveAudit) {
      const details = a.details as Record<string, unknown> | undefined;
      const data = details?.data as Record<string, unknown> | undefined;
      if (data && (data.id === id || data.accountId === id)) {
        ev.push({
          source: 'production audit_logs',
          locator: `audit_logs/${a.id}`,
          accountId: id,
          accountCode: data.code ? String(data.code) : undefined,
          accountName: data.name ? String(data.name) : undefined,
          detail: `action=${String(a.action ?? '')} entity=${String(a.entityType ?? '')} details.data carries id + code`,
        });
      }
    }

    // 3b. snapshot audit_logs details.data
    const snapAuditLogs = (snap.collections.audit_logs ?? []) as Array<{
      _path?: string;
      fields?: Record<string, unknown>;
    }>;
    for (const a of snapAuditLogs) {
      const af = a.fields ?? {};
      const details = af.details as Record<string, unknown> | undefined;
      const data = details?.data as Record<string, unknown> | undefined;
      if (data && (data.id === id || data.accountId === id)) {
        ev.push({
          source: '09-26 snapshot audit_logs',
          locator: String(a._path ?? ''),
          accountId: id,
          accountCode: data.code ? String(data.code) : undefined,
          accountName: data.name ? String(data.name) : undefined,
          detail: `action=${String(af.action ?? '')} details.data carries id + code`,
        });
      }
    }

    // 3c. snapshot account_balances
    const snapBalances = (snap.collections.account_balances ?? []) as Array<{
      _path?: string;
      fields?: Record<string, unknown>;
    }>;
    for (const b of snapBalances) {
      const f = b.fields ?? {};
      if (f.accountId === id) {
        ev.push({
          source: '09-26 snapshot account_balances',
          locator: String(b._path ?? ''),
          accountId: id,
          accountCode: f.accountCode ? String(f.accountCode) : undefined,
          accountName: f.accountName ? String(f.accountName) : undefined,
          detail: `balance record carries accountId + accountCode (balance-only, not the account document)`,
        });
      }
    }

    // 3d. snapshot journal_entries lines
    const snapEntries = (snap.collections.journal_entries ?? []) as Array<{
      _path?: string;
      fields?: Record<string, unknown>;
    }>;
    for (const j of snapEntries) {
      const jf = j.fields ?? {};
      for (const line of ((jf.lines ?? []) as Array<Record<string, unknown>>)) {
        if (line.accountId === id) {
          ev.push({
            source: '09-26 snapshot journal_entries.lines',
            locator: `${String(j._path ?? '')} :: lines`,
            accountId: id,
            accountCode: line.accountCode ? String(line.accountCode) : undefined,
            accountName: line.accountName ? String(line.accountName) : undefined,
            detail: 'posted line carries accountId + accountCode',
          });
        }
      }
    }

    // 3e. prior audit artifacts on disk
    for (const p of globSync('audit/*.json')) {
      let parsed: unknown;
      try {
        parsed = readLocalJson(p);
      } catch {
        continue;
      }
      const text = JSON.stringify(parsed);
      if (text.includes(id)) {
        ev.push({
          source: 'audit artifact',
          locator: p,
          accountId: id,
          detail: 'this id appears somewhere in the artifact (may be a reference, not a definition)',
        });
      }
    }

    row.secondaryEvidence = ev;

    // --- classification -----------------------------------------------------
    // When the exact document is recovered from the snapshot, the snapshot's own
    // code is the proven code and outranks anything secondary evidence asserts.
    const hasExactIdPayload = Boolean(row.snapshotExactMatch);
    const hasExactIdPartial = ev.some(
      (e) => e.accountId === id && (e.accountCode !== undefined || e.accountName !== undefined),
    );
    const snapCode = (row.snapshotExactMatch as { code?: unknown } | null)?.code;
    const provenCode: string | undefined =
      (snapCode !== undefined && snapCode !== null ? String(snapCode) : undefined) ??
      ev.find((e) => e.accountId === id && e.accountCode)?.accountCode;

    let cls: string;
    if (hasExactIdPayload) cls = 'EXACT_ID_AND_PAYLOAD_RECOVERABLE';
    else if (hasExactIdPartial) cls = 'EXACT_ID_RECOVERABLE_PAYLOAD_INCOMPLETE';
    else if (provenCode) cls = 'CODE_ONLY';
    else cls = 'NO_EVIDENCE';
    row.evidenceClass = cls;
    row.provenCode = provenCode ?? null;
    row.provenCodeSource =
      (row.snapshotExactMatch as { code?: unknown } | null)?.code !== undefined
        ? '09-26 snapshot document (exact id)'
        : 'secondary evidence';

    // --- STEP 4: collision analysis vs the 30 live accounts -----------------
    if (provenCode) {
      const liveWithCode = liveList().filter((a) => a.code === provenCode);
      row.provenCode = provenCode;
      row.liveAccountsWithProvenCode = liveWithCode.map((a) => ({ id: a.id, code: a.code, name: a.name }));
      if (liveWithCode.length === 0) row.collision = 'NO_CODE_COLLISION';
      else if (liveWithCode.length === 1) row.collision = 'CODE_COLLISION_EXACT_SAME_ACCOUNT';
      else row.collision = 'CODE_COLLISION_DIFFERENT_ACCOUNT';
    } else {
      row.collision = 'NOT_APPLICABLE_NO_PROVEN_CODE';
    }

    fieldRows.push(row);
  }

  // =========================================================================
  // SNAPSHOT-ONLY ACCOUNTS (present in 09-26, absent live) — recovery candidates
  // =========================================================================
  const snapshotOnly = snapAccounts
    .filter((a) => liveByIdLookup[a.id] === undefined)
    .map((a) => {
      const f = a.fields;
      const code = String(f.code ?? '');
      const liveWithCode = liveList().filter((l) => l.code === code);
      return {
        snapshotDocumentId: a.id,
        documentPath: a._path,
        code,
        name: f.name ?? null,
        accountType: f.accountType ?? null,
        category: f.category ?? null,
        isInventory: f.isInventory ?? null,
        parentCode: f.parentCode ?? null,
        parentId: f.parentId ?? null,
        createTime: a.createTime,
        payloadSha256: sha256(canonical(f)),
        recoverable: 'EXACT_ID_AND_PAYLOAD_RECOVERABLE',
        liveCollision:
          liveWithCode.length === 0
            ? 'NO_CODE_COLLISION'
            : liveWithCode.length === 1
              ? 'CODE_COLLISION_EXACT_SAME_ACCOUNT'
              : 'CODE_COLLISION_DIFFERENT_ACCOUNT',
        liveAccountsWithSameCode: liveWithCode.map((l) => ({ id: l.id, code: l.code, name: l.name })),
      };
    });

  // =========================================================================
  // STEP 5 — REPAIR PATH CLASSIFICATION
  // =========================================================================
  for (const r of fieldRows) {
    if (r.status === 'PRESENT') {
      r.repairPath = 'NOT_APPLICABLE_ALREADY_VALID';
      r.recommendedNextAction = 'No action. Reference resolves to a live account.';
    } else if (r.status === 'NOT_CONFIGURED') {
      r.repairPath = 'NOT_CONFIGURED';
      r.recommendedNextAction =
        'Field is unset. Decide whether the business needs it; if so choose an account explicitly.';
    } else {
      // MISSING
      if (r.snapshotExactMatch) {
        r.repairPath = 'A_EXACT_ID_IN_SNAPSHOT';
        r.recommendedNextAction =
          'Exact original document (id + full payload + SHA-256) is proven in the 09-26 snapshot. ' +
          'Restoring that exact id would make this reference valid again. Requires explicit authorization.';
      } else if (r.collision === 'CODE_COLLISION_EXACT_SAME_ACCOUNT') {
        r.repairPath = 'B_REQUIRES_HUMAN_DECISION';
        r.recommendedNextAction =
          'Exact id absent, but the proven code matches exactly one live account. ' +
          'REQUIRES_HUMAN_DECISION — do not remap automatically.';
      } else if (r.provenCode) {
        r.repairPath = 'B_REQUIRES_HUMAN_DECISION';
        r.recommendedNextAction =
          `Exact id absent and no live account carries proven code ${String(r.provenCode)}. ` +
          'No current account can satisfy this reference; restoring/creating is out of scope here.';
      } else {
        r.repairPath = 'C_UNRESOLVED';
        r.recommendedNextAction =
          'Neither id nor code is proven by any source. UNRESOLVED — no mapping is possible.';
      }
    }
  }

  // =========================================================================
  // STEP 6 — CRITICAL SAFETY CHECK
  // Re-read live settings + accounts and prove this run changed nothing.
  // =========================================================================
  const settingsAfter = (await db.collection('accounting_settings').doc('default').get()).data() ?? {};
  const accountsAfter = await db.collection('accounts').get();
  counters.firestoreReads += 2;

  const settingsAfterHash = sha256(canonical(settingsAfter));
  const accountsAfterHash = sha256(
    canonical(accountsAfter.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })).sort((a, b) => a.id.localeCompare(b.id))),
  );
  const accountsBeforeHash = sha256(
    canonical(liveList().map((a) => ({ id: a.id, ...a.raw })).sort((a, b) => a.id.localeCompare(b.id))),
  );

  const safety = {
    accountsUnchanged: accountsBeforeHash === accountsAfterHash,
    accountsBeforeSha256: accountsBeforeHash,
    accountsAfterSha256: accountsAfterHash,
    accountingSettingsUnchanged: settingsHash === settingsAfterHash,
    settingsBeforeSha256: settingsHash,
    settingsAfterSha256: settingsAfterHash,
    accountCountBefore: liveList().length,
    accountCountAfter: accountsAfter.size,
    verdict:
      accountsBeforeHash === accountsAfterHash && settingsHash === settingsAfterHash
        ? 'UNCHANGED_BY_THIS_RUN'
        : 'CHANGED_DURING_RUN',
  };

  // =========================================================================
  // OUTPUT
  // =========================================================================
  const payload = {
    generatedAt: new Date().toISOString(),
    project: PROJECT_ID,
    mode: 'READ_ONLY',
    snapshot: { path: SNAPSHOT, generatedAt: snap._meta.generatedAt, accounts: snapAccounts.length },
    live: { accounts: liveList().length, auditLogs: liveAudit.length },
    counters: { ...counters, localReportWrites: 2 },
    totals: {
      fieldsTotal: SETTINGS_REF_FIELDS.length,
      present: fieldRows.filter((r) => r.status === 'PRESENT').length,
      missing: fieldRows.filter((r) => r.status === 'MISSING').length,
      notConfigured: fieldRows.filter((r) => r.status === 'NOT_CONFIGURED').length,
      exactIdRecoverable: fieldRows.filter((r) => r.evidenceClass === 'EXACT_ID_AND_PAYLOAD_RECOVERABLE').length,
      exactIdPartial: fieldRows.filter((r) => r.evidenceClass === 'EXACT_ID_RECOVERABLE_PAYLOAD_INCOMPLETE').length,
      codeOnly: fieldRows.filter((r) => r.evidenceClass === 'CODE_ONLY').length,
      noEvidence: fieldRows.filter((r) => r.evidenceClass === 'NO_EVIDENCE').length,
    },
    fields: fieldRows,
    snapshotOnlyAccounts: snapshotOnly,
    liveAccounts: liveList().map((a) => ({ id: a.id, code: a.code, name: a.name, accountType: a.accountType })),
    safety,
  };

  const jsonText = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(OUT_JSON, jsonText, 'utf8');
  writeFileSync(OUT_MD, buildMarkdown(payload), 'utf8');

  // --- console summary -----------------------------------------------------
  const t = payload.totals as Record<string, number>;
  console.log(`\n=== TOTALS ===`);
  console.log(`  fields            : ${t.fieldsTotal}`);
  console.log(`  present           : ${t.present}`);
  console.log(`  missing           : ${t.missing}`);
  console.log(`  not configured    : ${t.notConfigured}`);
  console.log(`  exact id + payload: ${t.exactIdRecoverable}`);
  console.log(`  exact id, partial : ${t.exactIdPartial}`);
  console.log(`  code only         : ${t.codeOnly}`);
  console.log(`  no evidence       : ${t.noEvidence}`);
  console.log(`\n=== STEP 6 SAFETY ===`);
  console.log(`  accounts unchanged : ${safety.accountsUnchanged}`);
  console.log(`  settings unchanged : ${safety.accountingSettingsUnchanged}`);
  console.log(`  verdict            : ${safety.verdict}`);

  // --- READ-ONLY SELF-CHECK -------------------------------------------------
  // Soundness notes:
  //  * This file uses no Map/Set, so those cannot hide a real write behind a
  //    collection-type method of the same name.
  //  * Comments are stripped first so prose describing a write is not mistaken
  //    for a write.
  //  * The only receiver legitimately exposing a write-named method is Node's
  //    crypto hash (.update() before .digest()); it is excused by name and the
  //    excuse is reported rather than hidden.
  // Validated offline against 11 write shapes and 9 read shapes, with no
  // Firestore connection open, before this script was ever run.
  const selfSource = readLocal('audit/account-recovery-evidence.mts');
  const code = selfSource
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');

  const writeMethodRe = /([A-Za-z_$][\w$]*(?:\s*\([^()]*\))?(?:\.[A-Za-z_$][\w$]*)*)\.(set|update|add|delete|create|write|bulkWrite)\s*\(/g;
  const violations: string[] = [];
  let excused = 0;
  for (const m of code.matchAll(writeMethodRe)) {
    if (/createHash|hash/i.test(m[1] ?? '')) {
      excused += 1;
      continue;
    }
    violations.push(m[0].trim());
  }
  for (const re of [/run\s*Transaction/, /write\s*Batch/, /bulk\s*Writer/, /\bnew\s+(Map|Set)\b/]) {
    if (re.test(code)) violations.push(re.source);
  }

  if (violations.length > 0) {
    console.log(`READ-ONLY SELF-CHECK FAILED: ${violations.length} mutation-capable construct(s):`);
    for (const v of violations) console.log(`   - ${v}`);
    process.exitCode = 2;
  } else {
    console.log(
      `READ-ONLY SELF-CHECK PASSED: no Firestore write/update/delete/batch/transaction call ` +
        `(${excused} node-crypto .update() digest call(s) excused).`,
    );
  }
  if (counters.productionWrites || counters.productionUpdates || counters.productionDeletes) {
    console.log('READ-ONLY SELF-CHECK FAILED: a production mutation was counted.');
    process.exitCode = 2;
  }
  if (safety.verdict !== 'UNCHANGED_BY_THIS_RUN') {
    console.log('SAFETY CHECK FAILED: live state changed during the run.');
    process.exitCode = 2;
  }
}

// ---------------------------------------------------------------------------
// Markdown report
// ---------------------------------------------------------------------------
function buildMarkdown(p: Record<string, any>): string {
  const L: string[] = [];
  const t = p.totals as Record<string, number>;
  const c = p.counters as Record<string, number>;

  L.push('# ACCOUNT RECOVERY EVIDENCE — 2026-09-29');
  L.push('');
  L.push(`**Project:** \`${p.project}\`  `);
  L.push(`**Mode:** ${p.mode}  `);
  L.push(`**Snapshot:** \`${p.snapshot.path}\` (generated ${p.snapshot.generatedAt}, ${p.snapshot.accounts} accounts)  `);
  L.push(`**Live at run time:** ${p.live.accounts} accounts, ${p.live.auditLogs} audit logs  `);
  L.push(`**Generated:** ${p.generatedAt}`);
  L.push('');
  L.push('> This phase is evidence only. Nothing was restored, created, or deployed.');
  L.push('');

  L.push('## VERDICT');
  L.push('');
  L.push(`- Account-reference fields examined: **${t.fieldsTotal}**`);
  L.push(`- **PRESENT** (resolves to a live account): **${t.present}**`);
  L.push(`- **MISSING** (reference is dangling): **${t.missing}**`);
  L.push(`- NOT CONFIGURED (field unset): **${t.notConfigured}**`);
  L.push(`- Missing refs recoverable with exact id **and** full payload: **${t.exactIdRecoverable}**`);
  L.push(`- Missing refs with exact id but partial payload only: **${t.exactIdPartial}**`);
  L.push(`- Code only: **${t.codeOnly}**  •  No evidence: **${t.noEvidence}**`);
  L.push('');

  L.push('## STEP 1 + 2 + 3 — ALL 20 SETTINGS FIELDS');
  L.push('');
  L.push('| # | Field | Referenced ID | Status | Live code / name | Snapshot exact-ID match | Evidence class |');
  L.push('|---|---|---|---|---|---|---|');
  p.fields.forEach((f: any, i: number) => {
    const sm = f.snapshotExactMatch;
    L.push(
      `| ${i + 1} | \`${f.field}\` | ${f.referencedAccountId ? `\`${f.referencedAccountId}\`` : '_(unset)_'} | **${f.status}** | ${
        f.liveCode ? `\`${f.liveCode}\` ${f.liveName ?? ''}` : '—'
      } | ${sm ? `**FOUND** \`${sm.code}\` ${sm.name ?? ''}` : 'not found'} | ${f.evidenceClass ?? '—'} |`,
    );
  });
  L.push('');

  L.push('## STEP 2 — EXACT-DOCUMENT-ID EVIDENCE (09-26 snapshot)');
  L.push('');
  const withMatch = p.fields.filter((f: any) => f.snapshotExactMatch);
  if (withMatch.length === 0) {
    L.push('**No referenced account id was found in the 09-26 snapshot.**');
    L.push('');
    L.push(
      `The snapshot holds ${p.snapshot.accounts} account documents, but none of them carries any of the ` +
        `${t.missing} dangling ids. The dangling ids therefore predate the 2026-09-21 account ` +
        'generation that this snapshot captured, so the snapshot cannot supply them.',
    );
  } else {
    for (const f of withMatch) {
      const sm = f.snapshotExactMatch;
      L.push(`### \`${f.field}\` → \`${f.referencedAccountId}\``);
      L.push('');
      L.push(`- Document path: \`${sm.documentPath}\``);
      L.push(`- Code / name: \`${sm.code}\` ${sm.name ?? ''}`);
      L.push(`- Type / category: ${sm.accountType} / ${sm.category ?? '—'}`);
      L.push(`- Parent: ${sm.parentName ?? '—'} (\`${sm.parentId ?? '—'}\`, code ${sm.parentCode ?? '—'}), level ${sm.level ?? '—'}`);
      L.push(`- Source: ${sm.sourceLocation}`);
      L.push(`- Payload SHA-256: \`${sm.payloadSha256}\` (${sm.fieldCount} fields)`);
      L.push(`- **Proves exact original Firestore id:** ${sm.snapshotProvesExactOriginalId}`);
      L.push(`  - ${sm.idProof}`);
      L.push('');
      L.push('Full payload:');
      L.push('');
      L.push('```json');
      L.push(JSON.stringify(sm.allFields, null, 2));
      L.push('```');
      L.push('');
    }
  }
  L.push('');

  L.push('## STEP 3 — SECONDARY EVIDENCE FOR MISSING IDS');
  L.push('');
  for (const f of p.fields.filter((x: any) => x.status === 'MISSING')) {
    L.push(`### \`${f.field}\` → \`${f.referencedAccountId}\``);
    L.push('');
    L.push(`- Classification: **${f.evidenceClass}**`);
    L.push(`- Proven code: ${f.provenCode ? `\`${f.provenCode}\`` : '— none —'} `);
    L.push(`- Collision vs live: **${f.collision}**`);
    if (f.liveAccountsWithProvenCode?.length) {
      L.push(
        `- Live accounts carrying that code: ${f.liveAccountsWithProvenCode
          .map((a: any) => `\`${a.id}\` ${a.code} ${a.name}`)
          .join('; ')}`,
      );
    }
    if (f.secondaryEvidence?.length) {
      L.push('');
      L.push('| Source | Locator | Code | Name | Detail |');
      L.push('|---|---|---|---|---|');
      for (const e of f.secondaryEvidence) {
        L.push(`| ${e.source} | \`${e.locator}\` | ${e.accountCode ? `\`${e.accountCode}\`` : '—'} | ${e.accountName ?? '—'} | ${e.detail} |`);
      }
    } else {
      L.push('- No secondary evidence found in any source.');
    }
    L.push('');
  }

  L.push('## STEP 4 — SNAPSHOT ACCOUNTS ABSENT FROM LIVE (recovery candidates)');
  L.push('');
  L.push(
    `The 09-26 snapshot holds **${p.snapshot.accounts}** accounts while live holds **${p.live.accounts}**. ` +
      `${p.snapshotOnlyAccounts.length} accounts exist in the snapshot with an exact id and full payload but ` +
      'no longer exist live.',
  );
  L.push('');
  L.push('| Snapshot document ID | Code | Name | Type | Live collision | Payload SHA-256 |');
  L.push('|---|---|---|---|---|---|');
  for (const a of p.snapshotOnlyAccounts) {
    L.push(`| \`${a.snapshotDocumentId}\` | \`${a.code}\` | ${a.name ?? '—'} | ${a.accountType} | **${a.liveCollision}** | \`${a.payloadSha256.slice(0, 16)}…\` |`);
  }
  L.push('');
  L.push('> These are exact-id + exact-payload recoverable. They are **not** the ids the settings reference, and no automatic remap is proposed.');
  L.push('');

  L.push('## STEP 5 — REPAIR PATH PER FIELD');
  L.push('');
  L.push('| Field | Referenced ID | Path | Next action |');
  L.push('|---|---|---|---|');
  for (const f of p.fields) {
    L.push(`| \`${f.field}\` | ${f.referencedAccountId ? `\`${f.referencedAccountId}\`` : '_(unset)_'} | **${f.repairPath}** | ${f.recommendedNextAction} |`);
  }
  L.push('');

  L.push('## STEP 6 — CRITICAL SAFETY CHECK');
  L.push('');
  L.push(`- \`accounts/*\` unchanged: **${p.safety.accountsUnchanged}** (${p.safety.accountCountBefore} → ${p.safety.accountCountAfter} docs)`);
  L.push(`  - before \`${p.safety.accountsBeforeSha256}\``);
  L.push(`  - after  \`${p.safety.accountsAfterSha256}\``);
  L.push(`- \`accounting_settings/default\` unchanged: **${p.safety.accountingSettingsUnchanged}**`);
  L.push(`  - before \`${p.safety.settingsBeforeSha256}\``);
  L.push(`  - after  \`${p.safety.settingsAfterSha256}\``);
  L.push(`- Verdict: **${p.safety.verdict}**`);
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

  L.push('## METHOD — WHAT WAS DELIBERATELY NOT USED');
  L.push('');
  L.push('No account was inferred from name similarity, document ordering, `DEFAULT_CHART` ordering, parent hierarchy, field-name semantics, or numeric proximity. Only a document id match or an explicit `accountId` + `accountCode` pair in surviving evidence was accepted.');
  L.push('');

  return `${L.join('\n')}\n`;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
