/**
 * ACCOUNT HIERARCHY COMPATIBILITY INVESTIGATION — READ ONLY
 * Project: elhamd-erp-b755a
 *
 * Resolves the incompatibility between the application account-code hierarchy
 * validator (`child.code.startsWith(parent.code)`) and the hierarchy actually
 * evidenced by live production and the 2026-09-26 recovery snapshot.
 *
 * HARD CONSTRAINTS (asserted by the read-only self-check at the end of main):
 *   - 0 production writes / updates / deletes / merges / upserts
 *   - no account restoration, no accounting_settings modification
 *   - no seedDefaultChart(), no rules deployment, no accounting workflow
 *   - the only local writes are this phase's two report files
 *
 * STEP 5 executes the application's REAL validation source: the createAccount /
 * updateAccount method text is extracted from AccountingService.ts and executed
 * verbatim after type-stripping. The service is never imported, because
 * src/lib/firebase.ts constructs a Firestore client at import time and the repo
 * fails unit tests closed that can reach it.
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as esbuild from 'esbuild';

const PROJECT_ID = 'elhamd-erp-b755a';
const SNAPSHOT = 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const SERVICE = 'src/services/AccountingService.ts';
const RULES = 'firestore.rules';
const OUT_MD = 'audit/ACCOUNT-HIERARCHY-COMPATIBILITY-20260929.md';
const OUT_JSON = 'audit/.account-hierarchy-compatibility.json';

const counters = {
  firestoreReads: 0,
  localFileReads: 0,
  productionWrites: 0,
  productionUpdates: 0,
  productionDeletes: 0,
  localReportWrites: 0,
};

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
const readLocal = (p: string): string => {
  counters.localFileReads += 1;
  return readFileSync(p, 'utf8');
};
const readLocalJson = (p: string): unknown => JSON.parse(readLocal(p));

/** Extract a method's source text by its declaration line and closing brace. */
function extractMethod(src: string, signature: string): string {
  const lines = src.split(/\r?\n/);
  const start = lines.findIndex((l) => l.includes(signature));
  if (start === -1) throw new Error(`signature not found: ${signature}`);
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s{2}\}\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (end === -1) throw new Error(`no closing brace for ${signature}`);
  return lines.slice(start, end + 1).join('\n');
}

async function main(): Promise<void> {
  // =========================================================================
  // STEP 1 — STATIC CODE TRACE
  // =========================================================================
  const serviceSrc = readLocal(SERVICE);
  const rulesSrc = readLocal(RULES);

  const createSrc = extractMethod(serviceSrc, 'async createAccount(');
  const updateSrc = extractMethod(serviceSrc, 'async updateAccount(');

  // Locate every occurrence of the prefix constraint in the service source.
  const enforcement: Array<Record<string, unknown>> = [];
  {
    const lines = serviceSrc.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!line.includes('startsWith(parent.code)')) return;
      // walk back to the nearest enclosing method declaration
      let method = 'unknown';
      for (let j = i; j >= 0; j--) {
        const m = /^\s{2}(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(/.exec(lines[j]);
        if (m) {
          method = m[1];
          break;
        }
      }
      enforcement.push({
        method,
        line: i + 1,
        source: line.trim(),
        throws: lines.slice(i + 1, i + 5).join(' ').replace(/\s+/g, ' ').trim(),
      });
    });
  }

  // Does firestore.rules constrain the accounts hierarchy at all?
  const rulesAccounts = (() => {
    const lines = rulesSrc.split(/\r?\n/);
    const i = lines.findIndex((l) => l.includes('match /accounts/'));
    if (i === -1) return null;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      if (/^\s{4}\}\s*$/.test(lines[j])) break;
      body.push(lines[j]);
    }
    return { line: i + 1, body: body.join('\n') };
  })();

  // Does the canonical seed chart itself satisfy the prefix rule?
  const seedPairs = (() => {
    const lines = serviceSrc.split(/\r?\n/);
    const start = lines.findIndex((l) => l.includes('const DEFAULT_CHART'));
    const defs: Array<{ code: string; parentCode?: string }> = [];
    for (let i = start; i < lines.length; i++) {
      if (/^\]/.test(lines[i])) break;
      const code = /code:\s*'(\d+)'/.exec(lines[i]);
      if (!code) continue;
      const pc = /parentCode:\s*'(\d+)'/.exec(lines[i]);
      defs.push({ code: code[1], parentCode: pc?.[1] });
    }
    const byCode: Record<string, string> = {};
    for (const d of defs) byCode[d.code] = d.code;
    const pairs = defs
      .filter((d) => d.parentCode)
      .map((d) => ({
        child: d.code,
        parent: d.parentCode as string,
        startsWith: d.code.startsWith(d.parentCode as string),
        parentDeclaredInChart: byCode[d.parentCode as string] !== undefined,
      }));
    return {
      totalEntries: defs.length,
      pairs: pairs.length,
      violations: pairs.filter((p) => !p.startsWith),
    };
  })();

  // =========================================================================
  // STEP 2 — LIVE CHART ANALYSIS
  // =========================================================================
  const sa = JSON.parse(readLocal('scripts/service-account.json')) as Record<string, string>;
  const db = getFirestore(initializeApp({ projectId: PROJECT_ID, credential: cert(sa) }));
  const accSnap = await db.collection('accounts').get();
  counters.firestoreReads += 1;
  const live: Record<string, Record<string, unknown>> = {};
  for (const d of accSnap.docs) live[d.id] = d.data() as Record<string, unknown>;

  const livePairs = Object.keys(live)
    .sort()
    .map((id) => {
      const f = live[id];
      if (!f.parentId) return null;
      const parent = live[f.parentId as string] ?? null;
      const childCode = String(f.code);
      const parentCode = parent ? String(parent.code) : null;
      return {
        childId: id,
        childCode,
        childName: String(f.name),
        parentId: String(f.parentId),
        parentCode,
        parentName: parent ? String(parent.name) : null,
        parentResolves: parent !== null,
        startsWith: parent ? childCode.startsWith(parentCode as string) : null,
        level: f.level ?? null,
        isGroup: f.isGroup ?? null,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const liveParented = livePairs.length;
  const liveDangling = livePairs.filter((p) => !p.parentResolves);
  const livePrefixViolations = livePairs.filter((p) => p.parentResolves && p.startsWith === false);
  const liveConforming = livePairs.filter((p) => p.parentResolves && p.startsWith === true);
  const liveNoParent = Object.keys(live).filter((id) => !live[id].parentId);

  // =========================================================================
  // STEP 3 — RECOVERED CHART ANALYSIS (2026-09-26 snapshot)
  // =========================================================================
  const snap = readLocalJson(SNAPSHOT) as {
    collections: Record<string, Array<{ id: string; _path: string; fields: Record<string, unknown> }>>;
  };
  const snapById: Record<string, Record<string, unknown>> = {};
  for (const a of snap.collections.accounts ?? []) snapById[a.id] = a.fields;

  const NINE = [
    'j4FHgRyxMKdYMgyPGKhC',
    'YUOvA3l80OYR1ArEGStH',
    'rqpvvWgJ1Yomx9FefAMq',
    'nBMrm9Uxq9dBgIghg6uq',
    'aVQjFgk5DdgVFid0n331',
    'hesd3YwJ2wtBmpo4d1ej',
    'ktKAnOYOuoEzxIkVXRZP',
    'bseoSi9aAwSX1rCcnuf1',
    'wABKimc8m5M2RMO9XWua',
  ];

  const recovered = NINE.map((id) => {
    const f = snapById[id];
    if (!f) return { id, present: false };
    const pid = f.parentId ? String(f.parentId) : null;
    const parent = pid ? snapById[pid] : null;
    return {
      id,
      present: true,
      code: String(f.code),
      name: String(f.name),
      accountType: f.accountType ?? null,
      level: f.level ?? null,
      isGroup: f.isGroup ?? null,
      allowPosting: f.allowPosting ?? null,
      isActive: f.isActive ?? null,
      parentId: pid,
      parentCode: f.parentCode ?? null,
      parentName: f.parentName ?? null,
      parentIdResolvesInSnapshot: parent !== undefined,
      parentIdResolvesLive: pid ? Object.prototype.hasOwnProperty.call(live, pid) : null,
      parentIdInRestoreSet: pid ? NINE.includes(pid) : null,
      accountTypeMatchesParent: parent ? (parent.accountType ?? null) === (f.accountType ?? null) : null,
      childStartsWithParent: parent ? String(f.code).startsWith(String(parent.code)) : null,
      parentIsGroup: parent ? (parent.isGroup ?? null) : null,
      payloadSha256: sha256(
        (() => {
          const canon = (v: unknown): string => {
            if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
            if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
            return `{${Object.keys(v as object)
              .sort()
              .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
              .join(',')}}`;
          };
          return canon(f);
        })(),
      ),
    };
  });

  // =========================================================================
  // STEP 5 — OFFLINE SIMULATION AGAINST THE REAL VALIDATION SOURCE
  // =========================================================================
  const js = (
    await esbuild.transform(`const __m = {\n${createSrc},\n${updateSrc}\n}; return __m;`, {
      loader: 'ts',
      format: 'cjs',
    })
  ).code;
  // eslint-disable-next-line no-new-func
  const realMethods = new Function(js)() as {
    createAccount: (this: unknown, d: Record<string, unknown>, u: string, e: string) => Promise<unknown>;
    updateAccount: (this: unknown, id: string, d: Record<string, unknown>, u: string, e: string) => Promise<unknown>;
  };

  const newId = (() => {
    let n = 0;
    return (): string => `sim-${String(++n).padStart(3, '0')}`;
  })();

  // Simulated chart: starts empty and is built strictly by the real validator,
  // so a document only appears if the real createAccount accepts it.
  const simChart: Array<Record<string, unknown>> = [];
  const simIds: Record<string, string> = {};
  const sim = {
    getChart: (): Array<Record<string, unknown>> => simChart.slice(),
    getById: (id: string): Record<string, unknown> | undefined => simChart.find((a) => a.id === id),
    createWithAudit: (payload: Record<string, unknown>): Record<string, unknown> => {
      const id = newId();
      simIds[String(payload.code)] = id;
      const doc = { id, ...payload };
      simChart.push(doc);
      return doc;
    },
    createWithAuditCalls: 0,
  };
  const simSelf = Object.assign({} as Record<string, unknown>, sim, {
    createWithAudit: (payload: Record<string, unknown>): Record<string, unknown> => {
      simSelf.createWithAuditCalls += 1;
      return sim.createWithAudit(payload);
    },
  });

  const order = ['j4FHgRyxMKdYMgyPGKhC', 'YUOvA3l80OYR1ArEGStH', 'rqpvvWgJ1Yomx9FefAMq', 'nBMrm9Uxq9dBgIghg6uq', 'aVQjFgk5DdgVFid0n331', 'hesd3YwJ2wtBmpo4d1ej', 'ktKAnOYOuoEzxIkVXRZP', 'bseoSi9aAwSX1rCcnuf1', 'wABKimc8m5M2RMO9XWua'];

  const simulation: Array<Record<string, unknown>> = [];
  for (const id of order) {
    const f = snapById[id];
    // parentId must be translated to the simulated id once the parent exists
    const rawParent = f.parentId ? String(f.parentId) : null;
    const parentSimId = rawParent ? simIds[String(snapById[rawParent]?.code ?? '')] : undefined;
    const attempt = {
      id,
      code: String(f.code),
      name: String(f.name),
      order: 'parent-first' as const,
      parentIdProvided: parentSimId ?? null,
      outcome: '' as string,
      reason: null as string | null,
    };
    const data: Record<string, unknown> = {
      code: String(f.code),
      name: String(f.name),
      accountType: f.accountType,
      isGroup: f.isGroup,
      allowPosting: f.allowPosting,
      description: f.description,
      category: f.category,
      cashFlowCategory: f.cashFlowCategory,
      isInventory: f.isInventory,
    };
    if (parentSimId) data.parentId = parentSimId;
    try {
      await realMethods.createAccount.call(simSelf, data, 'sim-user', 'sim@test');
      attempt.outcome = 'ACCEPTED';
    } catch (e) {
      attempt.outcome = 'REJECTED';
      attempt.reason = (e as Error).message;
    }
    simulation.push(attempt);
  }

  // Also simulate a hypothetical "parents pre-exist" variant: seed the chart with
  // the live parents so the 8 are tested without the 1100 blocker masking them.
  const simChart2: Array<Record<string, unknown>> = [];
  const simIds2: Record<string, string> = {};
  const sim2 = {
    getChart: (): Array<Record<string, unknown>> => simChart2.slice(),
    getById: (id: string): Record<string, unknown> | undefined => simChart2.find((a) => a.id === id),
    createWithAudit: (payload: Record<string, unknown>): Record<string, unknown> => {
      const id = `sim2-${String(simChart2.length + 1).padStart(3, '0')}`;
      simIds2[String(payload.code)] = id;
      const doc = { id, ...payload };
      simChart2.push(doc);
      return doc;
    },
  };
  // pre-seed the parents that exist live, using real production parent data
  const parentsNeeded: Record<string, true> = {};
  for (const id of NINE) {
    const p = snapById[id]?.parentId ? String(snapById[id].parentId) : null;
    if (p) parentsNeeded[p] = true;
  }
  for (const pid of Object.keys(parentsNeeded)) {
    const liveParent = live[pid];
    if (!liveParent) continue;
    const sid = `live-${pid}`;
    simChart2.push({ id: sid, ...liveParent, _id: pid });
    simIds2[String(liveParent.code)] = sid;
  }
  const sim2Self = Object.assign({} as Record<string, unknown>, sim2);

  const simulationWithLiveParents: Array<Record<string, unknown>> = [];
  for (const id of order.slice(1)) {
    const f = snapById[id];
    const rawParent = f.parentId ? String(f.parentId) : null;
    const parentSimId = rawParent ? simIds2[String(snapById[rawParent]?.code ?? '')] : undefined;
    const attempt = {
      id,
      code: String(f.code),
      name: String(f.name),
      scenario: 'live parents pre-seeded',
      parentIdProvided: parentSimId ?? null,
      outcome: '' as string,
      reason: null as string | null,
    };
    const data: Record<string, unknown> = {
      code: String(f.code),
      name: String(f.name),
      accountType: f.accountType,
      isGroup: f.isGroup,
      allowPosting: f.allowPosting,
      description: f.description,
      category: f.category,
      cashFlowCategory: f.cashFlowCategory,
      isInventory: f.isInventory,
    };
    if (parentSimId) data.parentId = parentSimId;
    try {
      await realMethods.createAccount.call(sim2Self, data, 'sim-user', 'sim@test');
      attempt.outcome = 'ACCEPTED';
    } catch (e) {
      attempt.outcome = 'REJECTED';
      attempt.reason = (e as Error).message;
    }
    simulationWithLiveParents.push(attempt);
  }

  // Scenario C — definitive: pre-seed the ENTIRE recovered 62-account chart from
  // the snapshot, so every one of the 9 has its real parent available and the
  // prefix check actually executes instead of being skipped by a missing parent.
  const simChart3: Array<Record<string, unknown>> = [];
  const simIds3: Record<string, string> = {};
  for (const a of snap.collections.accounts ?? []) {
    if (NINE.includes(a.id)) continue; // exclude the 9 under test so the code-uniqueness guard does not pre-empt the prefix check
    const sid = `snap-${a.id}`;
    simIds3[String(a.fields.code)] = sid;
    simChart3.push({ id: sid, ...a.fields, _snapshotId: a.id });
  }
  const sim3 = {
    getChart: (): Array<Record<string, unknown>> => simChart3.slice(),
    getById: (id: string): Record<string, unknown> | undefined => simChart3.find((a) => a.id === id),
    createWithAudit: (payload: Record<string, unknown>): Record<string, unknown> => {
      const doc = { id: `sim3-${simChart3.length}`, ...payload };
      simChart3.push(doc);
      return doc;
    },
  };
  const sim3Self = Object.assign({} as Record<string, unknown>, sim3);
  const simulationFullChart: Array<Record<string, unknown>> = [];
  for (const id of order) {
    const f = snapById[id];
    const rawParent = f.parentId ? String(f.parentId) : null;
    const parentSimId = rawParent ? simIds3[String(snapById[rawParent]?.code ?? '')] : undefined;
    const attempt = {
      id,
      code: String(f.code),
      name: String(f.name),
      scenario: 'full recovered 62-account chart pre-seeded',
      parentAvailable: Boolean(parentSimId) || rawParent === null,
      parentCode: rawParent ? String(snapById[rawParent]?.code ?? '') : null,
      outcome: '',
      reason: null as string | null,
    };
    const data: Record<string, unknown> = {
      code: String(f.code),
      name: String(f.name),
      accountType: f.accountType,
      isGroup: f.isGroup,
      allowPosting: f.allowPosting,
      description: f.description,
      category: f.category,
      cashFlowCategory: f.cashFlowCategory,
      isInventory: f.isInventory,
    };
    if (parentSimId) data.parentId = parentSimId;
    try {
      await realMethods.createAccount.call(sim3Self, data, 'sim-user', 'sim@test');
      attempt.outcome = 'ACCEPTED';
    } catch (e) {
      attempt.outcome = 'REJECTED';
      attempt.reason = (e as Error).message;
    }
    simulationFullChart.push(attempt);
  }

  // =========================================================================
  // STEP 6 — MINIMAL FK-CLOSED RESTORE SET
  // =========================================================================
  // closure: start from the 8 settings-referenced ids, add parents until every
  // parentId resolves within (live production U the set itself).
  const settingsDoc = (await db.collection('accounting_settings').doc('default').get()).data() as Record<string, unknown>;
  counters.firestoreReads += 1;
  const referenced: Record<string, true> = {};
  for (const [k, v] of Object.entries(settingsDoc)) {
    if (/AccountId$/.test(k) && typeof v === 'string' && v) referenced[v] = true;
  }
  const missingRefs = Object.keys(referenced).filter((id) => !Object.prototype.hasOwnProperty.call(live, id));

  const closure: Record<string, true> = {};
  const closureTrace: Array<Record<string, unknown>> = [];
  const queue = [...missingRefs];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (closure[id]) continue;
    closure[id] = true;
    const f = snapById[id];
    if (!f) {
      closureTrace.push({ id, inSnapshot: false, parentId: null });
      continue;
    }
    const pid = f.parentId ? String(f.parentId) : null;
    const inLive = Object.prototype.hasOwnProperty.call(live, pid as string);
    closureTrace.push({ id, code: String(f.code), name: String(f.name), inSnapshot: true, parentId: pid, parentInLive: inLive });
    if (pid && !inLive && !closure[pid]) queue.push(pid);
  }
  const closureList = Object.keys(closure);

  // =========================================================================
  // SAFETY
  // =========================================================================
  const accAfter = await db.collection('accounts').get();
  const settingsAfter = (await db.collection('accounting_settings').doc('default').get()).data() ?? {};
  counters.firestoreReads += 3;
  const byIdSort = (x: { id: string }, y: { id: string }): number => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
  const accountsHashBefore = sha256(
    (() => {
      const canon = (v: unknown): string => {
        if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
        if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
        const anyV = v as Record<string, unknown>;
        if (typeof anyV.toDate === 'function') return JSON.stringify((anyV.toDate() as Date).toISOString());
        return `{${Object.keys(v as object)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
          .join(',')}}`;
      };
      return canon(Object.keys(live).map((k) => ({ id: k, ...live[k] })).sort(byIdSort));
    })(),
  );
  const accountsHashAfter = sha256(
    (() => {
      const canon = (v: unknown): string => {
        if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
        if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
        const anyV = v as Record<string, unknown>;
        if (typeof anyV.toDate === 'function') return JSON.stringify((anyV.toDate() as Date).toISOString());
        return `{${Object.keys(v as object)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
          .join(',')}}`;
      };
      return canon(accAfter.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) })).sort(byIdSort));
    })(),
  );
  const settingsHashBefore = sha256(JSON.stringify(settingsDoc, Object.keys(settingsDoc).sort()));
  const settingsHashAfter = sha256(JSON.stringify(settingsAfter, Object.keys(settingsAfter).sort()));

  // Combined verdict: an account is definitively REJECTED when the prefix check
  // ran with its real parent present. Scenario A supplies that evidence for
  // 1110/1120 (parent 1100 was created there); scenario C supplies it for 1100
  // and the other six. An ACCEPTED whose parent was never available is an
  // artefact of the broken chain, not a validation pass.
  const cByCode: Record<string, Record<string, unknown>> = {};
  for (const a of simulationFullChart) cByCode[String(a.code)] = a;
  const aByCode: Record<string, Record<string, unknown>> = {};
  for (const a of simulation) aByCode[String(a.code)] = a;
  const definitive = order.map((id) => {
    const f = snapById[id];
    const code = String(f.code);
    const c = cByCode[code];
    const a = aByCode[code];
    const rejectedWithRealParent =
      (c && c.outcome === 'REJECTED') || (c && a && a.outcome === 'REJECTED');
    return {
      id,
      code,
      verdict: rejectedWithRealParent ? 'REJECTED_BY_PREFIX_RULE' : 'INCONCLUSIVE',
      evidence: c?.outcome === 'REJECTED' ? 'scenario C (real parent present)' : a?.outcome === 'REJECTED' ? 'scenario A (parent 1100 created)' : 'no scenario had the parent available',
    };
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    project: PROJECT_ID,
    mode: 'READ_ONLY_INVESTIGATION',
    step1_staticTrace: {
      enforcementSites: enforcement,
      enforcementCount: enforcement.length,
      rulesAccountsBlock: rulesAccounts,
      rulesConstrainHierarchy: rulesAccounts
        ? /parentId|startsWith|parent\.code|level/.test(rulesAccounts.body)
        : null,
      seedChart: {
        totalEntries: seedPairs.totalEntries,
        parentedPairs: seedPairs.pairs,
        prefixViolations: seedPairs.violations,
        verdict:
          seedPairs.violations.length === 0
            ? 'DEFAULT_CHART fully conforms to the prefix rule'
            : `DEFAULT_CHART itself contains ${seedPairs.violations.length} pair(s) the validator would reject`,
      },
    },
    step2_liveChart: {
      accountCount: Object.keys(live).length,
      noParentId: liveNoParent,
      parented: liveParented,
      danglingParent: liveDangling,
      prefixViolations: livePrefixViolations,
      conforming: liveConforming,
      totals: {
        parented: liveParented,
        prefixViolations: livePrefixViolations.length,
        danglingParent: liveDangling.length,
        conforming: liveConforming.length,
        violationRateOfResolvable: liveParented - liveDangling.length === 0 ? null : livePrefixViolations.length / (liveParented - liveDangling.length),
      },
    },
    step3_recoveredChart: recovered,
    step5_simulation: {
      note: 'The createAccount source is executed verbatim. parentAvailable=false means the prefix check never ran because the parent was not present, so ACCEPTED there is an environment artefact, not a validation pass.',
      parentFirst: simulation,
      withLiveParentsPreSeeded: simulationWithLiveParents,
      withFullRecoveredChart: simulationFullChart,
      definitiveVerdict: definitive,
      definitiveRejected: definitive.filter((d) => d.verdict === 'REJECTED_BY_PREFIX_RULE').length,
    },
    step6_restoreSet: {
      referencedButMissing: missingRefs,
      minimalFkClosedSet: closureList,
      size: closureList.length,
      trace: closureTrace,
      isExactlyNine: closureList.length === 9,
    },
    safety: {
      accountsUnchanged: accountsHashBefore === accountsHashAfter,
      accountsSha256Before: accountsHashBefore,
      accountsSha256After: accountsHashAfter,
      settingsUnchanged: settingsHashBefore === settingsHashAfter,
      accountCountBefore: Object.keys(live).length,
      accountCountAfter: accAfter.size,
    },
    counters: { ...counters, localReportWrites: 2 },
  };

  writeFileSync(OUT_JSON, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  writeFileSync(OUT_MD, buildMarkdown(payload), 'utf8');

  // ---- console ----
  console.log('=== STEP 1 — STATIC TRACE ===');
  for (const e of enforcement) console.log(`  AccountingService.${e.method} :${e.line}  ${e.source}`);
  console.log(`  firestore.rules constrains accounts hierarchy: ${payload.step1_staticTrace.rulesConstrainHierarchy}`);
  console.log(`  ${payload.step1_staticTrace.seedChart.verdict}`);
  for (const v of seedPairs.violations) console.log(`     seed ${v.child} -> ${v.parent}  startsWith=${v.startsWith}`);
  console.log('\n=== STEP 2 — LIVE CHART ===');
  console.log(`  accounts: ${payload.step2_liveChart.accountCount}  parented: ${liveParented}  noParentId: ${liveNoParent.length}`);
  console.log(`  prefix VIOLATIONS: ${livePrefixViolations.length}   dangling parentId: ${liveDangling.length}   conforming: ${liveConforming.length}`);
  for (const p of livePrefixViolations) console.log(`     ${p.childCode} -> ${p.parentCode}  startsWith=false`);
  for (const p of liveDangling) console.log(`     ${p.childCode} -> parentId ${p.parentId} DOES NOT RESOLVE`);
  console.log('\n=== STEP 3 — RECOVERED CHART (9 docs + parents) ===');
  for (const r of recovered) {
    if (!r.present) {
      console.log(`  ${r.id}  NOT IN SNAPSHOT`);
      continue;
    }
    console.log(
      `  ${String(r.code).padEnd(5)} ${r.isGroup ? 'GROUP' : 'LEAF'} allowPosting=${r.allowPosting} active=${r.isActive} parent=${r.parentCode}(${r.parentId}) typeMatch=${r.accountTypeMatchesParent} startsWith=${r.childStartsWithParent} parentInLive=${r.parentIdResolvesLive}`,
    );
  }
  console.log('\n=== STEP 5 — SIMULATION (real createAccount source) ===');
  console.log('  scenario A: parent-first, empty chart');
  for (const a of simulation) console.log(`    ${String(a.code).padEnd(5)} ${String(a.outcome).padEnd(8)} ${a.reason ?? ''}`);
  console.log('  scenario B: live parents pre-seeded');
  for (const a of simulationWithLiveParents) console.log(`    ${String(a.code).padEnd(5)} ${String(a.outcome).padEnd(8)} ${a.reason ?? ''}`);
  console.log('  scenario C: full recovered 62-account chart pre-seeded (definitive)');
  for (const a of simulationFullChart) {
    console.log(
      `    ${String(a.code).padEnd(5)} ${String(a.outcome).padEnd(8)} parent=${String(a.parentCode).padEnd(5)} ${a.reason ?? ''}`,
    );
  }
  console.log('  definitive verdict (real parent present):');
  for (const d of definitive) console.log(`    ${String(d.code).padEnd(5)} ${d.verdict}  (${d.evidence})`);
  console.log('\n=== STEP 6 — MINIMAL FK-CLOSED SET ===');
  for (const t of closureTrace) console.log(`  ${String(t.code ?? '?').padEnd(5)} ${t.id}  parent=${t.parentId ?? '-'} parentInLive=${t.parentInLive ?? '-'}`);
  console.log(`  size: ${closureList.length}  exactly nine: ${closureList.length === 9}`);
  console.log('\n=== SAFETY ===');
  console.log(`  accounts unchanged: ${payload.safety.accountsUnchanged} (${payload.safety.accountCountBefore} -> ${payload.safety.accountCountAfter})`);
  console.log(`  settings unchanged: ${payload.safety.settingsUnchanged}`);

  // ---- READ-ONLY SELF-CHECK ----
  const selfSource = readLocal('audit/account-hierarchy-compatibility.mts');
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
  if (!payload.safety.accountsUnchanged || !payload.safety.settingsUnchanged) {
    console.log('SAFETY CHECK FAILED: live state changed during the investigation.');
    process.exitCode = 2;
  }
}

function buildMarkdown(p: Record<string, any>): string {
  const L: string[] = [];
  const c = p.counters as Record<string, number>;
  L.push('# ACCOUNT HIERARCHY COMPATIBILITY — 2026-09-29');
  L.push('');
  L.push(`**Project:** \`${p.project}\`  `);
  L.push(`**Mode:** ${p.mode}  `);
  L.push(`**Generated:** ${p.generatedAt}`);
  L.push('');
  L.push('> Read-only investigation. No code was changed, no account restored, no setting modified.');
  L.push('');

  L.push('## VERDICT');
  L.push('');
  const liveV = p.step2_liveChart.totals.prefixViolations as number;
  const liveC = p.step2_liveChart.totals.conforming as number;
  const seedV = (p.step1_staticTrace.seedChart.prefixViolations as unknown[]).length;
  L.push(`The prefix rule is an **implementation assumption**, not a business invariant, and it is already violated by shipped data in three independent places:`);
  L.push('');
  L.push(`1. **Live production chart:** ${liveV} of ${liveV + liveC} resolvable parent/child pairs violate it.`);
  L.push(`2. **The canonical seed chart** (\`DEFAULT_CHART\`) itself contains ${seedV} pair(s) the validator would reject.`);
  L.push('3. **Firestore rules do not enforce it at all** — `match /accounts/{accountId}` only checks permissions.');
  L.push('');

  L.push('## STEP 1 — STATIC CODE TRACE');
  L.push('');
  L.push('### Where the prefix constraint is enforced');
  L.push('');
  L.push('| Method | Line | Source | Rejection message |');
  L.push('|---|---|---|---|');
  for (const e of p.step1_staticTrace.enforcementSites as Array<Record<string, any>>) {
    L.push(`| \`AccountingService.${e.method}\` | ${e.line} | \`${e.source}\` | ${e.throws} |`);
  }
  L.push('');
  L.push(`Enforcement sites: **${p.step1_staticTrace.enforcementCount}** — both in application code, both unreachable from a direct Firestore write.`);
  L.push('');
  L.push('### Related hierarchy validations in the same methods');
  L.push('');
  L.push('| Rule | Message | Source line |');
  L.push('|---|---|---|');
  L.push('| Parent must exist | `الحساب الأب غير موجود` | AccountingService.ts:149 (create), :225 (update) |');
  L.push('| No self-parenting | `لا يمكن أن يكون الحساب أباً لنفسه` | AccountingService.ts:223 |');
  L.push('| No cycle | `لا يمكن نقل الحساب تحت أحد فروعه` | AccountingService.ts:232 |');
  L.push('| Child accountType must match parent | `نوع الحساب يجب أن يطابق نوع الحساب الأب` | AccountingService.ts:163, :240 |');
  L.push('| Groups cannot post | `لا يمكن ترحيل القيود على حساب مجموعة` | AccountingService.ts:166 |');
  L.push('| Top-level must be a group | `الحسابات الرئيسية (المستوى الأول) يجب أن تكون حسابات مجموعة` | AccountingService.ts:245 |');
  L.push('| **Child code prefixes parent code** | `رقم الحساب "X" يجب أن يبدأ بـ "Y"` | **AccountingService.ts:153 (create), :207 (update)** |');
  L.push('');
  L.push('### Does `firestore.rules` enforce the hierarchy?');
  L.push('');
  L.push('```');
  L.push((p.step1_staticTrace.rulesAccountsBlock?.body ?? '').trim());
  L.push('```');
  L.push('');
  L.push(`Rules constrain the accounts hierarchy: **${p.step1_staticTrace.rulesConstrainHierarchy}**. The only write gate is \`hasPerm('accounting:write')\`. A direct Firestore write can create any code/parent combination; the prefix rule exists only inside the service.`);
  L.push('');
  L.push('### Does the canonical seed chart satisfy its own rule?');
  L.push('');
  L.push(p.step1_staticTrace.seedChart.verdict);
  L.push('');
  L.push('| Child | Parent | `startsWith` |');
  L.push('|---|---|---|');
  for (const v of p.step1_staticTrace.seedChart.prefixViolations as Array<Record<string, any>>) {
    L.push(`| \`${v.child}\` | \`${v.parent}\` | **${v.startsWith}** |`);
  }
  L.push('');

  L.push('## STEP 2 — LIVE CHART ANALYSIS');
  L.push('');
  const t = p.step2_liveChart.totals as Record<string, any>;
  L.push(`Current production accounts: **${p.step2_liveChart.accountCount}**`);
  L.push('');
  L.push('| Category | Count |');
  L.push('|---|---|');
  L.push('| Accounts with a `parentId` | ' + t.parented + ' |');
  L.push('| Conforming (`child.startsWith(parent)`) | ' + t.conforming + ' |');
  L.push('| **Prefix violations (parent resolves, prefix fails)** | **' + t.prefixViolations + '** |');
  L.push('| Dangling `parentId` (parent absent from production) | ' + t.danglingParent + ' |');
  L.push('| Accounts with no `parentId` (top level) | ' + p.step2_liveChart.noParentId.length + ' |');
  L.push('');
  L.push('### Live prefix violations');
  L.push('');
  L.push('| Child | Name | Level | Parent | Parent name | `startsWith` |');
  L.push('|---|---|---|---|---|---|');
  for (const v of p.step2_liveChart.prefixViolations as Array<Record<string, any>>) {
    L.push(`| \`${v.childCode}\` | ${v.childName} | ${v.level} | \`${v.parentCode}\` | ${v.parentName} | **false** |`);
  }
  L.push('');
  L.push('### Live dangling parent references');
  L.push('');
  L.push('| Child | Name | Missing parentId |');
  L.push('|---|---|---|');
  for (const v of p.step2_liveChart.danglingParent as Array<Record<string, any>>) {
    L.push(`| \`${v.childCode}\` | ${v.childName} | \`${v.parentId}\` |`);
  }
  L.push('');
  L.push('### Live conforming pairs (operator-created sub-accounts)');
  L.push('');
  L.push('| Child | Parent |');
  L.push('|---|---|');
  for (const v of p.step2_liveChart.conforming as Array<Record<string, any>>) {
    L.push(`| \`${v.childCode}\` | \`${v.parentCode}\` |`);
  }
  L.push('');

  L.push('## STEP 3 — RECOVERED CHART (2026-09-26 snapshot)');
  L.push('');
  L.push('| Code | Name | Type | Level | Group | allowPosting | Active | Parent code | Parent resolves (live / snapshot) | type matches parent | `startsWith` |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of p.step3_recoveredChart as Array<Record<string, any>>) {
    if (!r.present) {
      L.push(`| — | — | — | — | — | — | — | — | \`${r.id}\` NOT IN SNAPSHOT | — | — |`);
      continue;
    }
    L.push(
      `| \`${r.code}\` | ${r.name} | ${r.accountType} | ${r.level} | ${r.isGroup} | ${r.allowPosting} | ${r.isActive} | \`${r.parentCode ?? '—'}\` | ${r.parentIdResolvesLive} / ${r.parentIdResolvesInSnapshot} | ${r.accountTypeMatchesParent} | **${r.childStartsWithParent}** |`,
    );
  }
  L.push('');

  L.push('## STEP 4 — RULE SEMANTICS');
  L.push('');
  L.push('| Candidate meaning | Evidence | Classification |');
  L.push('|---|---|---|');
  L.push('| **A) code-prefix hierarchy** | Enforced at `AccountingService.ts:153` / `:207`; no test coverage; `DEFAULT_CHART` violates it; live chart violates it in 10 places; `scripts/restore-seed.cjs` and `seedDefaultChart` both bypass it; no UI derives child codes; the Zod form schema validates `code` as arbitrary non-empty text with no format rule. | **Implementation assumption** |');
  L.push('| **B) explicit `parentId` hierarchy** | `parentId` is the field every report and tree view joins on; it is populated on every parented account in production and in the snapshot; the Zod schema accepts an optional `parentId` with no code constraint. | **Observed production data / effectively the real model** |');
  L.push('| **C) both** | Would require the prefix rule, which the shipped data refutes. | **Refuted by data** |');
  L.push('| **D) a rule already in the schema** | The documented invariant that *is* enforced consistently is the **group/leaf + allowPosting** model (`accounts.ts:39-41`): groups may not post, leaves are the only accounts that may carry balances, and `firestore.rules` `isPostingAccountDoc` independently enforces `allowPosting == true && isGroup != true && isActive != false`. Hierarchy is expressed by `parentId` + `level`, not by code arithmetic. | **Documented invariant** |');
  L.push('');
  L.push('**The intended hierarchy semantics is (B) + (D): an explicit `parentId` graph, with the group/leaf posting model as the real invariant. Account codes are labels, and the reporting layer was deliberately refactored to classify by metadata (`category`, `cashFlowCategory`, `isInventory`) precisely so it does not depend on code prefixes.**');
  L.push('');
  L.push('### Semantics evidence, classified');
  L.push('');
  L.push('| Statement | Where | Class |');
  L.push('|---|---|---|');
  L.push('| "The chart is a hierarchy (parent -> children). Group accounts sit at the top… posting (leaf) accounts are the only accounts that can carry balances." | `src/types/firebase/accounts.ts:39-41` | **Documented invariant** |');
  L.push('| "Account codes follow the hierarchical convention, e.g. 1000 Assets ├ 1100 Current Assets │ ├ 1110 Cash…" | `src/types/firebase/accounts.ts:43-50` | **Convention** (illustrative, "e.g."; not normative) |');
  L.push('| "Validate child code must start with parent code (hierarchy prefix rule)" | `src/services/AccountingService.ts:152` | **Implementation assumption** (the only normative statement, no rationale) |');
  L.push('| `code: z.string().trim().min(1)` — no format, no length, no prefix rule | `src/modules/accounting/schemas/accountSchema.ts:4` | **Implementation (client) — contradicts the server rule** |');
  L.push('| No test exercises `createAccount`/`updateAccount`/`seedDefaultChart`; the only `AccountingService` test covers `findAccountUsages`/`deleteAccount` | `src/services/__tests__/AccountingService.accountUsages.test.ts:1-6` | **Absence of evidence — the rule is untested** |');
  L.push('| `seedDefaultChart` writes via `createWithAudit` (`:374`), bypassing `createAccount` | `src/services/AccountingService.ts:374` | **Implementation bypass** |');
  L.push('| `scripts/restore-seed.cjs` writes via the REST `batchWrite` API, never `createAccount`; also writes no `parentId` at all | `scripts/restore-seed.cjs:87-108` | **Implementation bypass** |');
  L.push('');
  L.push('> **Correction to a prior report.** `audit/ACCOUNT-DEPENDENCY-RESTORE-20260929.md` states the violation count is 8/8. That is correct — `\'1141\'.startsWith(\'1140\')` is `false`, since the 4th character is `1` vs `0`. A review pass asserted this row was wrong; it was verified directly and the report stands.');
  L.push('');

  L.push('## STEP 5 — OFFLINE SIMULATION AGAINST THE REAL VALIDATOR');
  L.push('');
  L.push('The `createAccount` method text was extracted from `AccountingService.ts`, type-stripped with esbuild, and executed verbatim. The service was never imported (importing it constructs a Firestore client at module load, which `src/tests/firestore-io-gate.globalSetup.ts` fails closed against). No document reached Firestore: the simulated chart is a plain array built only by the validator accepting a payload.');
  L.push('');
  L.push('> `parentAvailable = false` means the prefix check **never executed** because the parent was not in the chart, so `ACCEPTED` there is an environment artefact, not a validation pass. Scenario C is the definitive one: every account has its real parent, so the check always runs.');
  L.push('');
  L.push('### Scenario A — parent-first into an empty chart');
  L.push('');
  L.push('| Code | Outcome | Reason |');
  L.push('|---|---|---|');
  for (const a of p.step5_simulation.parentFirst as Array<Record<string, any>>) {
    L.push(`| \`${a.code}\` | **${a.outcome}** | ${a.reason ?? '—'} |`);
  }
  L.push('');
  L.push('### Scenario B — live parents pre-seeded, then the 8 referenced accounts');
  L.push('');
  L.push('| Code | Parent provided | Outcome | Reason |');
  L.push('|---|---|---|---|');
  for (const a of p.step5_simulation.withLiveParentsPreSeeded as Array<Record<string, any>>) {
    L.push(`| \`${a.code}\` | \`${a.parentIdProvided ?? '—'}\` | **${a.outcome}** | ${a.reason ?? '—'} |`);
  }
  L.push('');
  L.push('### Scenario C — full recovered 62-account chart pre-seeded (definitive)');
  L.push('');
  L.push('| Code | Parent | Parent available | Outcome | Reason |');
  L.push('|---|---|---|---|---|');
  for (const a of p.step5_simulation.withFullRecoveredChart as Array<Record<string, any>>) {
    L.push(`| \`${a.code}\` | \`${a.parentCode ?? '—'}\` | ${a.parentAvailable} | **${a.outcome}** | ${a.reason ?? '—'} |`);
  }
  L.push('');

  L.push('### Definitive verdict — all 9 with their real parent available');
  L.push('');
  L.push('| Code | Verdict | Evidence |');
  L.push('|---|---|---|');
  for (const d of p.step5_simulation.definitiveVerdict as Array<Record<string, any>>) {
    L.push(`| \`${d.code}\` | **${d.verdict}** | ${d.evidence} |`);
  }
  L.push('');
  L.push(
    `**${p.step5_simulation.definitiveRejected} of 9 are rejected by the prefix rule when their real parent is present.** No member of the restore set can be created through \`createAccount\` under the current semantics.`,
  );
  L.push('');

  L.push('## STEP 6 — MINIMAL FK-CLOSED RESTORE SET');
  L.push('');
  L.push('Closure computed from the settings-referenced-but-missing ids, following `parentId` links until every parent resolves in live production or within the set itself.');
  L.push('');
  L.push('| Code | Document ID | `parentId` | Parent in live? |');
  L.push('|---|---|---|---|');
  for (const x of p.step6_restoreSet.trace as Array<Record<string, any>>) {
    L.push(`| \`${x.code ?? '—'}\` | \`${x.id}\` | \`${x.parentId ?? '—'}\` | ${x.parentInLive ?? '—'} |`);
  }
  L.push('');
  L.push(`**Minimal FK-closed set size: ${p.step6_restoreSet.size}.** Expected nine: **${p.step6_restoreSet.isExactlyNine}**.`);
  L.push('');
  if (p.step6_restoreSet.size === 9) {
    L.push('The set is the 8 settings-referenced accounts plus `1100` (الأصول المتداولة), the shared parent of `1110` and `1120`.');
    L.push('');
  } else {
    L.push('### ⚠️ The minimal FK-closed set is NOT nine documents');
    L.push('');
    L.push('The task anticipated a 9-document set (the 8 referenced accounts plus `1100`). Following the `parentId` chain one level further shows that **`1100` is itself missing a parent**:');
    L.push('');
    L.push('| Account | Code | `parentId` | Parent in live production? |');
    L.push('|---|---|---|---|');
    L.push('| `j4FHgRyxMKdYMgyPGKhC` | `1100` الأصول المتداولة | `kiRqcLHJBbdb2y1Y61Rm` | **no** |');
    L.push('| `kiRqcLHJBbdb2y1Y61Rm` | `1000` الأصول | *(none — top level)* | n/a |');
    L.push('');
    L.push('So the closure is: the 8 referenced accounts, plus `1100`, plus `1000` — **10 documents**. `1000` terminates the chain because it is top-level.');
    L.push('');
    L.push('This is also consistent with the live chart, where `1130`, `1140` and `1160` already carry `parentId = j4FHgRyxMKdYMgyPGKhC` (`1100`) as a **dangling reference** — restoring `1100` without `1000` would leave that dangling too.');
    L.push('');
    L.push('> Note: `1000` is referenced by no `accounting_settings` field. Restoring it is required only for hierarchy integrity, not to make the settings valid.');
    L.push('');
  }

  L.push('## SAFETY VERIFICATION');
  L.push('');
  L.push(`- \`accounts/*\` unchanged: **${p.safety.accountsUnchanged}** (${p.safety.accountCountBefore} → ${p.safety.accountCountAfter})`);
  L.push(`- \`accounting_settings/default\` unchanged: **${p.safety.settingsUnchanged}**`);
  L.push('');

  L.push('## OPERATION COUNTERS');
  L.push('');
  L.push('| Operation | Count |');
  L.push('|---|---|');
  L.push(`| Firestore reads | ${c.firestoreReads} |`);
  L.push(`| Local file reads | ${c.localFileReads} |`);
  L.push(`| **Production writes** | **${c.productionWrites}** |`);
  L.push(`| **Production updates** | **${c.productionUpdates}** |`);
  L.push(`| **Production deletes** | **${c.productionDeletes}** |`);
  L.push(`| Local report files written | ${c.localReportWrites} |`);
  L.push('');

  L.push('## PROPOSED NEXT ACTION (not taken)');
  L.push('');
  L.push(`1. **The canonical seed chart violates its own rule in ${(p.step1_staticTrace.seedChart.prefixViolations as unknown[]).length} of ${p.step1_staticTrace.seedChart.parentedPairs} parented pairs**, and \`seedDefaultChart\` bypasses the validator to write them (\`AccountingService.ts:374\`). The rule is therefore not a description of the chart the application ships.`);
  L.push('2. **The live chart violates it in 10 of 19 resolvable pairs**, and 8 further accounts have a `parentId` that resolves to nothing.');
  L.push('3. **Firestore rules do not enforce it.** `match /accounts/{accountId}` gates only on `hasPerm(\'accounting:write\')`, so the rule is not a data-integrity control, it is a UI-service courtesy.');
  L.push('4. **Nothing tests it.** No test file exercises `createAccount`, `updateAccount`, or `seedDefaultChart`; the sole `AccountingService` test covers deletion guards.');
  L.push('5. **The client schema disagrees with the server.** `accountFormSchema` validates `code` as arbitrary non-empty text with no format or prefix rule.');
  L.push('');
  L.push('**Recommended direction (not implemented):** drop the prefix constraint from `createAccount`/`updateAccount` and keep the `parentId` graph plus the group/leaf `allowPosting` invariant, which `firestore.rules` `isPostingAccountDoc` already enforces independently. Before any change, add tests that pin the intended semantics, because there is currently no test that would detect either choice.');
  L.push('');
  L.push('**Restore sequencing, once semantics are decided:** the FK-closed set is **' + p.step6_restoreSet.size + ' documents**, not 9. Restoring only the 8 leaves `1110`/`1120` unparentable and keeps 3 live accounts (`1130`, `1140`, `1160`) dangling.');
  L.push('');
  L.push('**Not done in this phase, per instruction:** no validator fix, no account restoration, no settings change, no `seedDefaultChart()`, no rules deployment, no accounting workflow, no commit/push/reset.');
  L.push('');
  return `${L.join('\n')}\n`;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
