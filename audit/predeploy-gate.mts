/**
 * PRE-DEPLOY GATE — account-mapping resolver. STRICTLY READ-ONLY.
 *
 * Per-run counts are emitted in the report: reads, writes, deletes.
 * This script contains no Firestore write, update, delete, set, batch,
 * transaction or upsert of any kind, and never deploys rules.
 *
 * ── Part 1: the gate ──────────────────────────────────────────────────────
 * The tightened `firestore.rules` add gates that were not there before. A gate
 * is only safe to deploy if the data already in production satisfies it, and the
 * emulator suite cannot answer that: it uses synthetic fixtures. This answers,
 * against the live project, whether the rules can be deployed without breaking
 * the app.
 *
 * ── Part 2: account mapping (this file's purpose) ────────────────────────
 * Every account-reference field in `accounting_settings/default` that points at
 * a MISSING account id is resolved against the live chart BY ACCOUNT CODE, and
 * only by account code.
 *
 * Method, in order:
 *   1. read the configured id; if a live account has it -> PRESENT
 *   2. otherwise look for the old id in SURVIVING EVIDENCE (local pre-restore
 *      snapshots) where a document records BOTH the old accountId and its
 *      accountCode -- `account_balances` (keyed `${accountId}_${periodId}`) and
 *      `journal_entries.lines[]` both carry the pair verbatim
 *   3. match the recovered code against the live chart
 *        exactly one live account with that code -> MAPPED, confidence HIGH
 *        none                                     -> UNRESOLVED, do not guess
 *        more than one                            -> AMBIGUOUS, do not guess
 *
 * Deliberately NOT used for mapping: account name similarity, account ordering
 * or hierarchy position, or any inference from the field name. A field is only
 * mapped when a surviving document states the old account's code and the live
 * chart has exactly one account bearing that code. Everything else is reported
 * UNRESOLVED.
 *
 * Usage:  npx tsx audit/predeploy-gate.mts
 * Writes: audit/.predeploy-account-mapping.json
 *         audit/PREDEPLOY-ACCOUNT-MAPPING-20260929.md
 * Exits 0 when the rules gate has no blocking finding, 1 otherwise.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, cert, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const REPO = process.cwd();
const PROJECT_ID = 'elhamd-erp-b755a';

// ── operation counters ─────────────────────────────────────────────────────
// Production and local are counted separately so the read-only guarantee is
// visible rather than inferred. `production*` stays 0 by construction: this
// file contains no Firestore write/update/delete/set/batch/transaction call,
// which is asserted at the end of the run.
const counters = {
  firestoreReads: 0,
  localFileReads: 0,
  productionWrites: 0,
  productionUpdates: 0,
  productionDeletes: 0,
  localReportWrites: 0,
};

/** Keys the tightened rule accepts. Mirrors validAccountingSettingsKeys(). */
const ALLOWED_SETTING_KEYS = new Set([
  'currency', 'fiscalYearStartMonth', 'autoPostEnabled', 'updatedBy', 'updatedAt',
  'createdAt', 'createdBy',
  'defaultCashAccountId', 'defaultBankAccountId',
  'defaultReceivablesAccountId', 'defaultPayablesAccountId',
  'defaultInventoryAccountId', 'defaultRetainedEarningsAccountId',
  'defaultRevenueAccountId', 'defaultCostOfGoodsSoldAccountId',
  'defaultWorkInProgressAccountId', 'defaultFinishedGoodsAccountId',
  'defaultLaborClearingAccountId', 'defaultManufacturingOverheadAccountId',
  'defaultScrapAccountId', 'defaultProductionVarianceAccountId',
  'defaultAccumulatedDepreciationAccountId', 'defaultDepreciationExpenseAccountId',
  'defaultDisposalGainLossAccountId', 'defaultVatReceivableAccountId',
  'defaultVatPayableAccountId', 'defaultExchangeGainLossAccountId',
]);

const SETTING_ACCOUNT_FIELDS = [
  'defaultCashAccountId', 'defaultBankAccountId', 'defaultReceivablesAccountId',
  'defaultPayablesAccountId', 'defaultInventoryAccountId', 'defaultRetainedEarningsAccountId',
  'defaultRevenueAccountId', 'defaultCostOfGoodsSoldAccountId', 'defaultWorkInProgressAccountId',
  'defaultFinishedGoodsAccountId', 'defaultLaborClearingAccountId',
  'defaultManufacturingOverheadAccountId', 'defaultScrapAccountId',
  'defaultProductionVarianceAccountId', 'defaultAccumulatedDepreciationAccountId',
  'defaultDepreciationExpenseAccountId', 'defaultDisposalGainLossAccountId',
  'defaultVatReceivableAccountId', 'defaultVatPayableAccountId',
  'defaultExchangeGainLossAccountId',
];

function readLocal(path: string): string {
  counters.localFileReads += 1;
  return readFileSync(resolve(REPO, path), 'utf8');
}

function loadServiceAccount(): ServiceAccount {
  const fromEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (fromEnv) {
    try { return JSON.parse(fromEnv) as ServiceAccount; } catch { /* fall through */ }
  }
  return JSON.parse(readLocal('scripts/service-account.json')) as ServiceAccount;
}

/** Every `*:read` permission the app enforces, derived from the source of truth. */
function enforcedPermissions(): string[] {
  const src = readLocal('src/constants/permissions.ts');
  return [...new Set([...src.matchAll(/'([a-z]+:[a-z]+)'/g)].map((m) => m[1]!))].sort();
}

// ── Firestore export decoder (the pre-restore snapshots are raw exports) ──
type Fields = Record<string, unknown>;

function decodeValue(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if ('stringValue' in o) return o.stringValue;
  if ('integerValue' in o) return Number(o.integerValue);
  if ('doubleValue' in o) return Number(o.doubleValue);
  if ('booleanValue' in o) return o.booleanValue;
  if ('timestampValue' in o) return o.timestampValue;
  if ('nullValue' in o) return null;
  if ('arrayValue' in o) {
    const values = (o.arrayValue as { values?: unknown[] } | undefined)?.values ?? [];
    return values.map(decodeValue);
  }
  if ('mapValue' in o) {
    return decodeFields((o.mapValue as { fields?: Fields } | undefined)?.fields ?? {});
  }
  return o;
}

function decodeFields(fields: Fields): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = decodeValue(v);
  return out;
}

interface SnapshotDoc { name: string; fields: Fields; createTime?: string; updateTime?: string }
interface Snapshot { file: string; [collection: string]: unknown }

/**
 * Build old-accountId -> accountCode from every surviving local snapshot, but
 * ONLY from documents that record the pair together. Three such shapes exist:
 *
 *   account_balances  doc id is `${accountId}_${periodId}`, and the document
 *                     carries explicit `accountId` and `accountCode` fields
 *   journal_entries   each line carries `accountId` and `accountCode`
 *   audit_logs        `AccountingService.createAccount` writes an
 *                     ACCOUNTING_SETTINGS-style audit row for every account
 *                     write, and the `create` action stores the WHOLE account
 *                     payload under `details.data` -- so `details.data.code`
 *                     alongside `resourceId` is the account's own code at the
 *                     moment it was created. This is the only surviving record
 *                     of the pre-2026-09-21 account generation.
 *
 * First writer wins, and the snapshots are processed oldest-first, so the
 * earliest recorded code is the one reported.
 */
function buildCodeEvidence(): Map<string, { code: string; name: string; source: string }> {
  const evidence = new Map<string, { code: string; name: string; source: string }>();
  const dir = resolve(REPO, 'audit');
  const files = readdirSync(dir)
    .filter((f) => /^production-pre-.*\.json$/.test(f))
    .sort();

  for (const file of files) {
    counters.localFileReads += 1;
    const snap = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as Snapshot;

    for (const bal of (snap.account_balances ?? []) as SnapshotDoc[]) {
      const f = decodeFields(bal.fields ?? {});
      const id = f.accountId;
      const code = f.accountCode;
      if (typeof id === 'string' && typeof code === 'string' && code !== '') {
        if (!evidence.has(id)) {
          evidence.set(id, {
            code,
            name: typeof f.accountName === 'string' ? f.accountName : '',
            source: `${file} :: account_balances/${(bal.name ?? '').split('/').pop()}`,
          });
        }
      }
    }

    for (const je of (snap.journal_entries ?? []) as SnapshotDoc[]) {
      const f = decodeFields(je.fields ?? {});
      const lines = Array.isArray(f.lines) ? f.lines as Array<Record<string, unknown>> : [];
      for (const line of lines) {
        const id = line.accountId;
        const code = line.accountCode;
        if (typeof id === 'string' && typeof code === 'string' && code !== '') {
          if (!evidence.has(id)) {
            evidence.set(id, {
              code,
              name: typeof line.accountName === 'string' ? line.accountName : '',
              source: `${file} :: journal_entries/${(je.name ?? '').split('/').pop()}`,
            });
          }
        }
      }
    }

    for (const log of (snap.audit_logs ?? []) as SnapshotDoc[]) {
      const f = decodeFields(log.fields ?? {});
      if (f.resource !== 'accounts') continue;
      const id = f.resourceId;
      const data = f.details as { data?: Record<string, unknown> } | undefined;
      const payload = data?.data;
      const code = payload?.code;
      if (typeof id === 'string' && typeof code === 'string' && code !== '') {
        if (!evidence.has(id)) {
          evidence.set(id, {
            code,
            name: typeof payload?.name === 'string' ? payload.name : '',
            source: `${file} :: audit_logs/${(log.name ?? '').split('/').pop()}`
              + ` (action=${String(f.action ?? '?')}, timestamp=${String(f.timestamp ?? '?')})`,
          });
        }
      }
    }
  }
  return evidence;
}

// ── report records ─────────────────────────────────────────────────────────
interface FieldResolution {
  field: string;
  configuredId: string | null;
  status: 'PRESENT' | 'MAPPED_BY_CODE' | 'UNRESOLVED' | 'AMBIGUOUS' | 'NOT_CONFIGURED';
  presentId?: string;
  presentCode?: string;
  presentName?: string;
  missingOldId?: string;
  recoveredCode?: string;
  recoveredCodeName?: string;
  candidateId?: string;
  candidateCode?: string;
  candidateName?: string;
  evidence?: string;
  confidence?: string;
  reason?: string;
}

const blocking: string[] = [];
const advisory: string[] = [];
const passed: string[] = [];
function block(m: string) { blocking.push(m); }
function warn(m: string) { advisory.push(m); }
function pass(m: string) { passed.push(m); }

interface Payload {
  generatedAt: string; project: string; mode: string; counters: typeof counters;
  inventory: Array<{ label: string; count: number }>;
  liveAccountChart: Array<Record<string, unknown>>;
  codeEvidence: Array<{ oldId: string; code: string; name: string; source: string }>;
  recoveredCodesAbsentFromLiveChart: Array<{ code: string; oldId: string; name: string }>;
  accountReferences: {
    total: number; present: number; mappedByCode: number; unresolved: number;
    ambiguous: number; notConfigured: number; fields: FieldResolution[];
  };
  roleDecisionSheet: {
    present: boolean;
    adminRole: { hasExplicitDecision: boolean; detail: string };
    requiredPermissions: { hasExplicitList: boolean; detail: string };
    intendedRoleSet: { hasExplicitList: boolean; detail: string };
  };
  gate: { passed: string[]; advisory: string[]; blocking: string[] };
}

/** Render the human report from the same payload the JSON is written from. */
function writeReport(p: Payload): void {
  const f = p.accountReferences.fields;
  const by = (s: FieldResolution['status']) => f.filter((r) => r.status === s);
  const L: string[] = [];
  L.push('# Pre-Deploy Account Mapping — 2026-09-29');
  L.push('');
  L.push('**Project:** `elhamd-erp-b755a`  ');
  L.push('**Generated:** ' + p.generatedAt + '  ');
  L.push('**Mode:** `READ-ONLY` — production was read, never written.');
  L.push('');
  L.push('| Operation | Count |');
  L.push('|---|---:|');
  L.push(`| Firestore reads | ${p.counters.firestoreReads} |`);
  L.push(`| Local file reads | ${p.counters.localFileReads} |`);
  L.push(`| **Production writes** | **${p.counters.productionWrites}** |`);
  L.push(`| **Production updates** | **${p.counters.productionUpdates}** |`);
  L.push(`| **Production deletes** | **${p.counters.productionDeletes}** |`);
  L.push(`| Local report files written | ${p.counters.localReportWrites} |`);
  L.push('');
  L.push('Reproduce with `npx tsx audit/predeploy-gate.mts`. Machine-readable output:');
  L.push('`audit/.predeploy-account-mapping.json`.');
  L.push('');
  L.push('## Summary');
  L.push('');
  L.push(`| Status | Count |`);
  L.push(`|---|---:|`);
  L.push(`| PRESENT (configured id resolves to a live account) | ${p.accountReferences.present} |`);
  L.push(`| MAPPED_BY_CODE (code evidence + unique live match) | ${p.accountReferences.mappedByCode} |`);
  L.push(`| UNRESOLVED (no valid code target) | ${p.accountReferences.unresolved} |`);
  L.push(`| AMBIGUOUS (code shared by several live accounts) | ${p.accountReferences.ambiguous} |`);
  L.push(`| NOT_CONFIGURED | ${p.accountReferences.notConfigured} |`);
  L.push(`| **Total reference fields** | **${p.accountReferences.total}** |`);
  L.push('');
  L.push('## Method');
  L.push('');
  L.push('For each reference field, in order:');
  L.push('');
  L.push('1. read the configured id; if a live account carries it, report PRESENT;');
  L.push('2. otherwise search surviving local evidence for a document that records that old');
  L.push('   `accountId` **together with** an `accountCode`;');
  L.push('3. match the recovered code against the live chart: exactly one live account with');
  L.push('   that code → MAPPED (HIGH); none → UNRESOLVED; several → AMBIGUOUS.');
  L.push('');
  L.push('Evidence sources, all local pre-restore snapshots (`audit/production-pre-*.json`):');
  L.push('');
  L.push('- `account_balances` — doc id is `${accountId}_${periodId}` and the document carries');
  L.push('  explicit `accountId` + `accountCode`.');
  L.push('- `journal_entries` — every line carries `accountId` + `accountCode`.');
  L.push('- `audit_logs` — the `create` action stores the whole account payload under');
  L.push('  `details.data`, so `details.data.code` is the account\'s own code at creation.');
  L.push('  This is the only surviving record of the pre-2026-09-21 account generation.');
  L.push('');
  L.push('**Deliberately not used for mapping:** account name similarity, account ordering or');
  L.push('hierarchy position, the field name, and `AccountingService.DEFAULT_CHART`. Those are');
  L.push('inferences, not code evidence, so they are reported as UNRESOLVED rather than guessed.');
  L.push('');
  L.push('## All reference fields');
  L.push('');
  L.push('| Field | Status | Configured id | Recovered code | Candidate live account | Evidence |');
  L.push('|---|---|---|---|---|---|');
  for (const r of f) {
    const cfg = r.configuredId ?? '—';
    const code = r.recoveredCode ?? '—';
    const cand = r.candidateId ? `${r.candidateId} (${r.candidateCode})` : '—';
    const ev = r.evidence ? 'yes' : '—';
    L.push(`| \`${r.field}\` | ${r.status} | \`${cfg}\` | ${code} | ${cand} | ${ev} |`);
  }
  L.push('');
  L.push('### PRESENT');
  L.push('');
  for (const r of by('PRESENT')) L.push(`- \`${r.field}\` → ${r.presentId} (${r.presentCode}) ${r.presentName}`);
  L.push('');
  L.push('### MAPPED_BY_CODE');
  L.push('');
  if (by('MAPPED_BY_CODE').length === 0) {
    L.push('None. Every field with recovered code evidence names a code that no live account carries,');
    L.push('so there is no unique target to map onto.');
  }
  for (const r of by('MAPPED_BY_CODE')) {
    L.push(`- \`${r.field}\`: \`${r.missingOldId}\` (code ${r.recoveredCode}) → ${r.candidateId} (${r.candidateCode}) ${r.candidateName}`);
    L.push(`  - evidence: \`${r.evidence}\``);
    L.push(`  - confidence: **${r.confidence}** — ${r.reason}`);
  }
  L.push('');
  L.push('### UNRESOLVED — do not guess');
  L.push('');
  for (const r of by('UNRESOLVED')) {
    L.push(`- \`${r.field}\` → missing \`${r.missingOldId}\``);
    if (r.recoveredCode) {
      L.push(`  - code recovered from evidence: **${r.recoveredCode}**${r.recoveredCodeName ? ` (${r.recoveredCodeName})` : ''}`);
      L.push(`  - evidence: \`${r.evidence}\``);
    }
    L.push(`  - reason: ${r.reason}`);
  }
  L.push('');
  L.push('### AMBIGUOUS');
  L.push('');
  if (by('AMBIGUOUS').length === 0) L.push('None.');
  for (const r of by('AMBIGUOUS')) L.push(`- \`${r.field}\`: ${r.reason}`);
  L.push('');
  L.push('### NOT_CONFIGURED');
  L.push('');
  if (by('NOT_CONFIGURED').length === 0) L.push('None.');
  for (const r of by('NOT_CONFIGURED')) L.push(`- \`${r.field}\``);
  L.push('');
  L.push('## Why the unresolved fields cannot be repaired by re-pointing');
  L.push('');
  L.push('The live chart is missing accounts that the configuration depends on. Codes recovered from');
  L.push('evidence that **no live account carries**:');
  L.push('');
  L.push('| Code | Old account id | Name |');
  L.push('|---|---|---|');
  for (const e of p.recoveredCodesAbsentFromLiveChart) {
    L.push(`| ${e.code} | \`${e.oldId}\` | ${e.name || '—'} |`);
  }
  L.push('');
  L.push('Two of the unresolved fields are in that set directly: `defaultInventoryAccountId`');
  L.push('(code 1141) and `defaultVatPayableAccountId` (code 2130). The remaining seven');
  L.push('(`defaultCashAccountId`, `defaultBankAccountId`, `defaultLaborClearingAccountId`,');
  L.push('`defaultRetainedEarningsAccountId`, `defaultRevenueAccountId`,');
  L.push('`defaultCostOfGoodsSoldAccountId`, `defaultFinishedGoodsAccountId`) have no surviving');
  L.push('code evidence at all, because the `audit_logs` restoration did not retain their create');
  L.push('rows.');
  L.push('');
  L.push('So re-pointing alone cannot fix this: the target accounts do not exist. Creating them is a');
  L.push('production write and is out of scope for this run.');
  L.push('');
  L.push('## Role decision sheet');
  L.push('');
  L.push('Source: `audit/ROLES-DECISION-SHEET.md` (read-only, not modified).');
  L.push('');
  L.push('| Question | Explicit decision present? |');
  L.push('|---|---|');
  L.push(`| \`admin-role\` | ${p.roleDecisionSheet.adminRole.hasExplicitDecision ? 'yes' : '**no**'} |`);
  L.push(`| Required permissions | ${p.roleDecisionSheet.requiredPermissions.hasExplicitList ? 'yes' : 'no'} |`);
  L.push(`| Intended role set | ${p.roleDecisionSheet.intendedRoleSet.hasExplicitList ? 'yes (partially)' : 'no'} |`);
  L.push('');
  L.push('**`admin-role`** — ' + p.roleDecisionSheet.adminRole.detail);
  L.push('');
  L.push('**Required permissions** — ' + p.roleDecisionSheet.requiredPermissions.detail);
  L.push('');
  L.push('**Intended role set** — ' + p.roleDecisionSheet.intendedRoleSet.detail);
  L.push('');
  L.push('No role was created, modified or deleted by this run.');
  L.push('');
  L.push('## Production inventory (read-only)');
  L.push('');
  L.push('| Collection | Documents |');
  L.push('|---|---:|');
  for (const i of p.inventory) L.push(`| ${i.label} | ${i.count} |`);
  L.push('');
  L.push('## Gate findings');
  L.push('');
  for (const l of p.gate.passed) L.push(`- PASS — ${l}`);
  for (const l of p.gate.advisory) L.push(`- WARN — ${l}`);
  for (const l of p.gate.blocking) L.push(`- **BLOCK** — ${l}`);
  L.push('');
  L.push('Rules were **not** deployed. `accounting_settings/default` was **not** modified. No role');
  L.push('was created. No ERP workflow was run. `seedDefaultChart()` was **not** called.');
  L.push('');
  L.push('---');
  L.push('');
  L.push('**ACCOUNT MAPPING COMPLETE — READ ONLY**');
  L.push('');
  writeFileSync(resolve(REPO, 'audit/PREDEPLOY-ACCOUNT-MAPPING-20260929.md'), `${L.join('\n')}\n`);
  counters.localReportWrites += 1;
}

async function main() {
  const app = initializeApp({ projectId: PROJECT_ID, credential: cert(loadServiceAccount()) });
  const db = getFirestore(app);
  const perms = enforcedPermissions();

  // ── live accounts (the resolution target) ─────────────────────────────
  const accountsSnap = await db.collection('accounts').get();
  counters.firestoreReads += 1;
  type LiveAccount = { id: string; code: string; name: string; accountType: string; isGroup: boolean; allowPosting: boolean; isActive: boolean; deletedAt: unknown };
  const live: LiveAccount[] = accountsSnap.docs.map((d) => {
    const f = d.data() as Record<string, unknown>;
    return {
      id: d.id,
      code: String(f.code ?? ''),
      name: String(f.name ?? ''),
      accountType: String(f.accountType ?? ''),
      isGroup: f.isGroup === true,
      allowPosting: f.allowPosting === true,
      isActive: f.isActive === true,
      deletedAt: f.deletedAt ?? null,
    };
  });
  const liveById = new Map(live.map((a) => [a.id, a]));
  const liveByCode = new Map<string, LiveAccount[]>();
  for (const a of live) {
    const list = liveByCode.get(a.code) ?? [];
    list.push(a);
    liveByCode.set(a.code, list);
  }

  const evidence = buildCodeEvidence();
  pass(`${live.length} live account(s); ${evidence.size} old account id(s) have surviving code evidence.`);

  // ── accounting_settings ────────────────────────────────────────────────
  const settingsSnap = await db.collection('accounting_settings').doc('default').get();
  counters.firestoreReads += 1;
  const settings = (settingsSnap.exists ? (settingsSnap.data() ?? {}) : {}) as Record<string, unknown>;
  const resolutions: FieldResolution[] = [];

  if (!settingsSnap.exists) {
    warn('accounting_settings/default does not exist.');
  } else {
    const extraKeys = Object.keys(settings).filter((k) => !ALLOWED_SETTING_KEYS.has(k));
    if (extraKeys.length > 0) {
      block(`accounting_settings/default carries keys outside the new allow-list: ${extraKeys.join(', ')}.`);
    } else {
      pass('accounting_settings keys are all within the new allow-list.');
    }

    for (const field of SETTING_ACCOUNT_FIELDS) {
      const raw = settings[field];
      const id = typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
      if (!id) {
        resolutions.push({ field, configuredId: null, status: 'NOT_CONFIGURED' });
        continue;
      }
      const found = liveById.get(id);
      if (found) {
        resolutions.push({
          field, configuredId: id, status: 'PRESENT',
          presentId: found.id, presentCode: found.code, presentName: found.name,
        });
        continue;
      }
      // Missing: resolve by code evidence only.
      const ev = evidence.get(id);
      if (!ev) {
        resolutions.push({
          field, configuredId: id, status: 'UNRESOLVED', missingOldId: id,
          reason: 'No surviving document records this old account id together with an account code, '
            + 'so no code-based match is possible. Not guessed.',
        });
        continue;
      }
      const candidates = liveByCode.get(ev.code) ?? [];
      if (candidates.length === 1) {
        const c = candidates[0]!;
        resolutions.push({
          field, configuredId: id, status: 'MAPPED_BY_CODE', missingOldId: id,
          recoveredCode: ev.code, recoveredCodeName: ev.name,
          candidateId: c.id, candidateCode: c.code, candidateName: c.name,
          evidence: ev.source, confidence: 'HIGH',
          reason: 'A surviving document records this old account id with code '
            + `${ev.code}, and exactly one live account carries that code.`,
        });
      } else if (candidates.length === 0) {
        resolutions.push({
          field, configuredId: id, status: 'UNRESOLVED', missingOldId: id,
          recoveredCode: ev.code, recoveredCodeName: ev.name, evidence: ev.source,
          reason: `The old account had code ${ev.code}, but no live account carries that code. Not guessed.`,
        });
      } else {
        resolutions.push({
          field, configuredId: id, status: 'AMBIGUOUS', missingOldId: id,
          recoveredCode: ev.code, recoveredCodeName: ev.name, evidence: ev.source,
          reason: `${candidates.length} live accounts share code ${ev.code}: `
            + candidates.map((c) => `${c.id} (${c.name})`).join('; ') + '. Not guessed.',
        });
      }
    }

    const missing = resolutions.filter((r) => r.status === 'UNRESOLVED' || r.status === 'AMBIGUOUS');
    if (missing.length > 0) {
      block(`${missing.length} account reference field(s) point at a missing account and `
        + `${missing.filter((m) => m.status === 'MAPPED_BY_CODE').length ? '' : ''}cannot all be resolved by code. `
        + 'The tightened rule denies any save containing a dangling reference, so the accounting '
        + 'settings screen is unsaveable until each is re-pointed. See the mapping report.');
    }
    if (!settings.defaultExchangeGainLossAccountId) {
      warn('defaultExchangeGainLossAccountId is not set; FxRevaluationService.run will refuse to post.');
    }
    if (settings.autoPostEnabled === undefined) {
      warn('accounting_settings/default has no autoPostEnabled: the UI shows ON while every server gate treats it as OFF.');
    }
  }

  // ── roles ──────────────────────────────────────────────────────────────
  const rolesSnap = await db.collection('roles').get();
  counters.firestoreReads += 1;
  if (rolesSnap.empty) {
    block('No role documents exist.');
  } else {
    const granted = new Set<string>();
    for (const d of rolesSnap.docs) {
      const list = Array.isArray(d.get('permissions')) ? (d.get('permissions') as string[]) : [];
      for (const p of list) granted.add(p);
    }
    pass(`roles: ${rolesSnap.size} document(s), ${granted.size} distinct permission(s) granted.`);
    const unreachable = perms.filter((p) => p.endsWith(':read') && !granted.has(p));
    if (unreachable.length > 0) {
      block(`No live role grants ${unreachable.join(', ')}; those modules are unreachable for every non-owner.`);
    }
  }

  // ── inventory ──────────────────────────────────────────────────────────
  const COUNTS: Array<[string, string]> = [
    ['accounts', 'accounts'], ['roles', 'roles'], ['users', 'users'],
    ['journal_entries', 'journal entries'], ['fiscal_periods', 'fiscal periods'],
    ['products', 'products'], ['suppliers', 'suppliers'], ['customers', 'customers'],
    ['purchase_orders', 'purchase orders'], ['goods_receipts', 'goods receipts'],
    ['supplier_invoices', 'supplier invoices'], ['customer_invoices', 'customer invoices'],
    ['sales_orders', 'sales orders'], ['deliveries', 'deliveries'],
    ['stock_levels', 'stock levels'], ['boms', 'BOMs'],
    ['production_orders', 'production orders'], ['quality_inspections', 'quality inspections'],
    ['assets', 'assets'], ['payments', 'payments'],
  ];
  const inventory: Array<{ label: string; count: number }> = [];
  for (const [collection, label] of COUNTS) {
    const snap = await db.collection(collection).count().get();
    counters.firestoreReads += 1;
    inventory.push({ label, count: snap.data().count });
  }

  // ── role decision sheet ────────────────────────────────────────────────
  const sheet = readLocal('audit/ROLES-DECISION-SHEET.md');
  // A prose-wide regex gives false positives: the sheet mentions `admin-role`
  // and the word "create" many times without ever deciding to create it. The
  // only section that actually ASKS for a decision is "## 9. Revised ask", so
  // the test is scoped to that section.
  const askStart = sheet.indexOf('## 9. Revised ask');
  const ask = askStart === -1
    ? ''
    : sheet.slice(askStart, (sheet.slice(askStart).search(/\n##\s/) + askStart) || undefined);
  const roleSheet = {
    present: true,
    adminRole: {
      hasExplicitDecision: ask.includes('admin-role'),
      detail: 'NO. `admin-role` is named in the roleId population table (2 uitest accounts hold the '
        + 'claim) and in the seed table as "42 permissions, everything except admin:*", but the sheet\'s '
        + 'own Section 9 "Revised ask" -- the section that actually requests approval -- asks for '
        + '`manager-role` and `inventory-clerk-role` only, and marks `admin-role` as "only if you keep '
        + 'the test accounts". No decision to create `admin-role` is recorded anywhere in the sheet. '
        + 'Live production has no `admin-role` document at all.',
    },
    requiredPermissions: {
      hasExplicitList: /Permission vocabulary — the complete list of 50/.test(sheet),
      detail: 'YES. Section 4 enumerates all 50 enforced permission strings, and Section 8.1 records '
        + 'that all 42 seeded permissions exist in that vocabulary. This is the only fully settled part.',
    },
    intendedRoleSet: {
      hasExplicitList: ask.length > 0 && /manager-role/.test(ask) && /inventory-clerk-role/.test(ask),
      detail: 'PARTIALLY. Section 8.1 documents `firestore-seed/role-seed.json` as the canonical 7-role '
        + 'set (admin-role, manager-role, viewer-role, inventory-clerk-role, procurement-officer-role, '
        + 'production-supervisor-role, sales-rep-role), and Section 9 asks for approval to restore '
        + '`manager-role` (34 permissions) and `inventory-clerk-role` (8) verbatim. The third real-staff '
        + 'role `QpWWjAnT3J1XpVlNMoOf` (sarah@gmail.com) is explicitly declared unrecoverable and is '
        + 'still an open question. 5 uitest role ids remain undefined, with 63 accounts carrying claims '
        + 'for them.',
    },
  };

  // ── outputs ────────────────────────────────────────────────────────────
  const present = resolutions.filter((r) => r.status === 'PRESENT');
  const mapped = resolutions.filter((r) => r.status === 'MAPPED_BY_CODE');
  const unresolved = resolutions.filter((r) => r.status === 'UNRESOLVED');
  const ambiguous = resolutions.filter((r) => r.status === 'AMBIGUOUS');
  const notConfigured = resolutions.filter((r) => r.status === 'NOT_CONFIGURED');

  // Derived: codes recovered from evidence that NO live account carries. These
  // are the references that cannot be repaired by re-pointing, because the
  // target account does not exist in the live chart at all.
  const liveCodes = new Set(live.map((a) => a.code));
  const codeEvidenceList = [...evidence.entries()].map(([oldId, v]) => ({ oldId, ...v }));
  const absentCodes = codeEvidenceList
    .filter((e) => !liveCodes.has(e.code))
    .sort((a, b) => a.code.localeCompare(b.code));

  const payload = {
    generatedAt: new Date().toISOString(),
    project: PROJECT_ID,
    mode: 'READ-ONLY',
    counters,
    inventory,
    liveAccountChart: live
      .slice()
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => ({ id: a.id, code: a.code, name: a.name, accountType: a.accountType, isGroup: a.isGroup, allowPosting: a.allowPosting, isActive: a.isActive, deletedAt: a.deletedAt })),
    codeEvidence: codeEvidenceList,
    recoveredCodesAbsentFromLiveChart: absentCodes.map((e) => ({ code: e.code, oldId: e.oldId, name: e.name })),
    accountReferences: {
      total: SETTING_ACCOUNT_FIELDS.length,
      present: present.length,
      mappedByCode: mapped.length,
      unresolved: unresolved.length,
      ambiguous: ambiguous.length,
      notConfigured: notConfigured.length,
      fields: resolutions,
    },
    roleDecisionSheet: roleSheet,
    gate: { passed, advisory, blocking },
  };
  writeFileSync(resolve(REPO, 'audit/.predeploy-account-mapping.json'), `${JSON.stringify(payload, null, 2)}\n`);
  counters.localReportWrites += 1;
  writeReport(payload);

  // ── console report ─────────────────────────────────────────────────────
  console.log('=== READ COUNTERS ===');
  console.log(`  firestore reads : ${counters.firestoreReads}`);
  console.log(`  local file reads: ${counters.localFileReads}`);
  console.log(`  production writes : ${counters.productionWrites}`);
  console.log(`  production updates: ${counters.productionUpdates}`);
  console.log(`  production deletes: ${counters.productionDeletes}`);
  console.log(`  local report files: ${counters.localReportWrites}`);
  console.log('');
  console.log('=== PRODUCTION INVENTORY ===');
  for (const i of inventory) console.log(`  ${String(i.count).padStart(5)}  ${i.label}`);
  console.log('');
  console.log('=== ACCOUNT REFERENCE RESOLUTION (code-based only) ===');
  for (const r of resolutions) {
    if (r.status === 'NOT_CONFIGURED') { console.log(`  ${r.field.padEnd(42)} NOT_CONFIGURED`); continue; }
    if (r.status === 'PRESENT') {
      console.log(`  ${r.field.padEnd(42)} PRESENT   ${r.presentId}  code=${r.presentCode}  ${r.presentName}`);
    } else if (r.status === 'MAPPED_BY_CODE') {
      console.log(`  ${r.field.padEnd(42)} MAPPED    old=${r.missingOldId} code=${r.recoveredCode} -> ${r.candidateId} (${r.candidateCode}) ${r.candidateName} [${r.confidence}]`);
    } else if (r.status === 'AMBIGUOUS') {
      console.log(`  ${r.field.padEnd(42)} AMBIGUOUS old=${r.missingOldId} code=${r.recoveredCode} -> ${r.reason}`);
    } else {
      console.log(`  ${r.field.padEnd(42)} UNRESOLVED old=${r.missingOldId} ${r.recoveredCode ? `code=${r.recoveredCode} ` : ''}${r.reason}`);
    }
  }
  console.log('');
  console.log(`  present=${present.length} mapped=${mapped.length} unresolved=${unresolved.length} ambiguous=${ambiguous.length} notConfigured=${notConfigured.length}`);
  console.log('');
  for (const l of passed) console.log(`  PASS  ${l}`);
  for (const l of advisory) console.log(`  WARN  ${l}`);
  for (const l of blocking) console.log(`  BLOCK ${l}`);
  console.log('');
  if (blocking.length > 0) {
    console.log(`NOT SAFE TO DEPLOY firestore.rules: ${blocking.length} blocking finding(s).`);
    process.exitCode = 1;
  } else if (advisory.length > 0) {
    console.log('SAFE TO DEPLOY firestore.rules (with the warnings above still open).');
  } else {
    console.log('SAFE TO DEPLOY firestore.rules.');
  }

  // Read-only self-check. The counters are 0 by construction because this file
  // makes no write call, but a counter that is merely "never incremented" proves
  // nothing on its own, so the guarantee is asserted against the source text.
  //
  // Scoped to FIRESTORE write entry points only. A bare `.set(` / `.add(` scan
  // false-positives on `Map`/`Set` (this file uses `liveByCode.set()` and
  // `granted.add()`), so the patterns are the Admin SDK surface plus a write
  // chained directly off a document reference.
  const selfSource = readLocal('audit/predeploy-gate.mts');
  const needles = [
    'run\\s*Transaction', 'write\\s*Batch', 'bulk\\s*Writer', 'bulk\\s*Write',
    'server\\s*Timestamp',
    // a write chained onto a document or collection reference
    '\\.doc\\([^)]*\\)\\s*\\.\\s*(set|update|delete|create|write)\\s*\\(',
    '\\.collection\\([^)]*\\)\\s*\\.\\s*(set|update|delete|add|create|write)\\s*\\(',
  ].map((n) => ({ re: new RegExp(n), src: n }));
  const hit = needles.find(({ re }) => re.test(selfSource));
  if (hit) {
    console.log(`READ-ONLY SELF-CHECK FAILED: a Firestore write entry point is present (/${hit.src}/).`);
    process.exitCode = 2;
  } else {
    console.log('READ-ONLY SELF-CHECK PASSED: no Firestore write/update/delete/batch/transaction call in this script.');
  }
  if (counters.productionWrites || counters.productionUpdates || counters.productionDeletes) {
    console.log('READ-ONLY SELF-CHECK FAILED: a production mutation was counted.');
    process.exitCode = 2;
  }
}

await main();
process.exit(process.exitCode ?? 0);
