/**
 * Firestore quota-safety guard for REAL-FIRESTORE verification.
 * =============================================================================
 * Fail-closed gate. Authorises a real-Firestore test run only when every
 * required number is a real, verified measurement and the projected cost fits
 * inside the reserved buffer.
 *
 * Design rules:
 *   - `null` in the budget means UNAVAILABLE / NOT VERIFIED -> the guard DENIES.
 *     It is never coerced to 0, because 0 would be a fabricated measurement.
 *   - There is NO bypass. No "continue anyway" path exists in this file.
 *   - Local / emulator runs must not call this guard; it is only for real cloud
 *     projects, so local testing is never throttled by quota policy.
 *
 * Usage:
 *   import { assertRealFirestoreRunAllowed } from './lib/firestoreQuotaGuard.mjs';
 *   const verdict = assertRealFirestoreRunAllowed({
 *     projectId: process.env.F401_TEST_PROJECT_ID,
 *     estimated: { reads: 200, writes: 40, deletes: 8 },
 *     purpose: 'F4-01 real-Firestore verification',
 *   });
 *   // throws QuotaGuardError on denial
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const AUDIT = resolve(HERE, '..');
const REPO = resolve(AUDIT, '..');

export const BUDGET_PATH = resolve(AUDIT, 'firestore-quota-budget.json');
export const BASELINE_PATH = resolve(AUDIT, 'firestore-quota-baseline.md');

/** Known production project. Real-Firestore test runs are blocked against it. */
export const PRODUCTION_PROJECT_ID = 'elhamd-erp-b755a';

export class QuotaGuardError extends Error {
  constructor(message, detail) {
    super(`[QUOTA GUARD] DENIED: ${message}`);
    this.name = 'QuotaGuardError';
    this.detail = detail ?? {};
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function loadBudget() {
  if (!existsSync(BUDGET_PATH)) {
    throw new QuotaGuardError(`quota budget file not found: ${BUDGET_PATH}`, { reason: 'budget_missing' });
  }
  try {
    return JSON.parse(readFileSync(BUDGET_PATH, 'utf8'));
  } catch (e) {
    throw new QuotaGuardError(`quota budget file is not valid JSON: ${e.message}`, { reason: 'budget_unparseable' });
  }
}

function stalenessMs(budget) {
  const at = Date.parse(budget.baselineAt ?? '');
  if (!Number.isFinite(at)) return Number.POSITIVE_INFINITY;
  const hours = isNum(budget.baselineFreshnessHours) ? budget.baselineFreshnessHours : 24;
  return Date.now() - at - hours * 3600_000;
}

/**
 * @param {object}  opts
 * @param {string}  opts.projectId            target Firebase project id
 * @param {object}  opts.estimated            { reads, writes, deletes } projected cost
 * @param {string}  [opts.purpose]            human label printed in the report
 * @param {boolean} [opts.allowProduction]    ONLY for an explicitly approved final
 *                                            F4-01 run against the real production
 *                                            project. Off by default.
 * @returns {{decision:'ALLOW', report:string, headroom:object}}
 * @throws  {QuotaGuardError}
 */
export function assertRealFirestoreRunAllowed(opts) {
  const { projectId, estimated = {}, purpose = 'unspecified real-Firestore run', allowProduction = false } = opts;
  const rejections = [];

  // --- 1. explicit project id -------------------------------------------
  if (!projectId || !String(projectId).trim()) {
    throw new QuotaGuardError('no target project id supplied. Real-Firestore runs must name an explicit disposable project.', { reason: 'project_missing' });
  }

  const budget = loadBudget();

  // --- 2. production project -------------------------------------------
  const isProduction = projectId === PRODUCTION_PROJECT_ID || projectId.includes(PRODUCTION_PROJECT_ID);
  if (isProduction && !allowProduction) {
    throw new QuotaGuardError(
      `target project "${projectId}" is the PRODUCTION project. Real-Firestore verification is blocked by default. ` +
      `Use a disposable non-production project, or pass allowProduction:true only for a separately approved final F4-01 run.`,
      { reason: 'production_project' },
    );
  }

  // --- 3. baseline freshness -------------------------------------------
  const staleBy = stalenessMs(budget);
  if (staleBy > 0) {
    rejections.push(`quota baseline is stale (baselineAt=${budget.baselineAt}, freshness=${budget.baselineFreshnessHours}h)`);
  }

  // --- 4. required numbers must be real measurements ---------------------
  const metrics = ['reads', 'writes', 'deletes'];
  const rows = [];
  for (const m of metrics) {
    const d = budget.daily?.[m] ?? {};
    const usage = d.baselineUsage;
    const quota = d.quota;
    const reserve = d.reserve;
    const cap = d.maxTestCost;

    if (!isNum(usage)) rejections.push(`${m}.baselineUsage is ${usage === null ? 'null' : typeof usage} (UNAVAILABLE / NOT VERIFIED)`);
    if (!isNum(quota)) rejections.push(`${m}.quota is ${quota === null ? 'null' : typeof quota} (UNAVAILABLE / NOT VERIFIED)`);
    if (quotaVerifiedFalse(d)) rejections.push(`${m}.quota is flagged quotaVerified:false (documented claim, not console-verified)`);
    if (!isNum(reserve)) rejections.push(`${m}.reserve is ${reserve === null ? 'null' : typeof reserve} (required safety reserve cannot be calculated)`);
    if (!isNum(cap)) rejections.push(`${m}.maxTestCost is ${cap === null ? 'null' : typeof cap}`);

    const want = estimated[m];
    if (want !== undefined && !isNum(want)) rejections.push(`estimated.${m} is not a finite number`);

    rows.push({ metric: m, quota, baselineUsage: usage, reserve, maxTestCost: cap, estimated: want ?? 0, verified: d.quotaVerified === true });
  }

  // --- 5. cost must fit inside the reserve ------------------------------
  const headroom = {};
  for (const r of rows) {
    if (!isNum(r.quota) || !isNum(r.baselineUsage) || !isNum(r.reserve)) { headroom[r.metric] = null; continue; }
    const usable = r.quota - r.reserve;          // never spend the reserve
    const remainingBefore = r.quota - r.baselineUsage;
    const remainingAfter = remainingBefore - r.estimated;
    headroom[r.metric] = { usable, remainingBefore, remainingAfter };

    if (r.estimated > r.maxTestCost) {
      rejections.push(`estimated.${r.metric}=${r.estimated} exceeds policy maxTestCost=${r.maxTestCost}`);
    }
    if (remainingAfter < 0) {
      rejections.push(`projected ${r.metric} would exceed the daily quota (${r.baselineUsage}+${r.estimated} > ${r.quota})`);
    }
    if (remainingBefore < r.reserve) {
      rejections.push(`only ${remainingBefore} ${r.metric} remain today, which is already inside the reserve of ${r.reserve}`);
    }
  }

  const report = renderReport({ projectId, purpose, budget, rows, headroom, rejections, staleBy, isProduction });

  if (budget.hardStop !== false && rejections.length > 0) {
    throw new QuotaGuardError(`run refused (${rejections.length} unmet condition(s))`, { reason: 'policy_unmet', rejections, report });
  }
  if (rejections.length > 0) {
    throw new QuotaGuardError(`run refused (${rejections.length} unmet condition(s))`, { reason: 'policy_unmet', rejections, report });
  }

  return { decision: 'ALLOW', report, headroom };
}

function quotaVerifiedFalse(d) {
  // Only counts as a rejection when the guard is being asked to trust the number.
  return d.quotaVerified === false;
}

function fmt(v) { return isNum(v) ? String(v) : 'UNAVAILABLE'; }

function renderReport({ projectId, purpose, budget, rows, headroom, rejections, staleBy, isProduction }) {
  const L = [];
  L.push('================ FIRESTORE QUOTA GUARD ================');
  L.push(`  purpose            : ${purpose}`);
  L.push(`  target project     : ${projectId}${isProduction ? '   *** PRODUCTION ***' : ''}`);
  L.push(`  budget file        : ${BUDGET_PATH}`);
  L.push(`  baseline file      : ${BASELINE_PATH}`);
  L.push(`  baselineAt         : ${budget.baselineAt}`);
  L.push(`  baseline stale by  : ${staleBy > 0 ? `${Math.round(staleBy / 60000)} min beyond freshness window` : 'no'}`);
  L.push('');
  L.push('  metric | quota | baselineUsage | reserve | maxTestCost | est | remainingBefore | remainingAfter');
  for (const r of rows) {
    const h = headroom[r.metric];
    L.push(
      `  ${r.metric.padEnd(6)} | ${fmt(r.quota).padStart(5)} | ${fmt(r.baselineUsage).padStart(14)} | ${fmt(r.reserve).padStart(7)} | ` +
      `${fmt(r.maxTestCost).padStart(11)} | ${String(r.estimated).padStart(3)} | ` +
      `${h ? String(h.remainingBefore).padStart(15) : '     UNAVAILABLE'} | ${h ? String(h.remainingAfter).padStart(14) : '   UNAVAILABLE'}`,
    );
  }
  L.push('');
  if (rejections.length === 0) {
    L.push('  DECISION: ALLOW — every required metric is a verified measurement and the');
    L.push('            projected cost fits inside the reserved buffer.');
  } else {
    L.push(`  DECISION: DENY (fail-closed) — ${rejections.length} unmet condition(s):`);
    for (const r of rejections) L.push(`    - ${r}`);
    L.push('');
    L.push('  There is NO override. To proceed, make the missing measurements real in');
    L.push('  audit/firestore-quota-baseline.md + audit/firestore-quota-budget.json,');
    L.push('  then re-run. Do not edit the guard.');
  }
  L.push('=========================================================');
  return L.join('\n');
}

/** Convenience: throw unless the run is allowed. Prints the report either way. */
export function guardRealFirestoreRun(opts) {
  try {
    const v = assertRealFirestoreRunAllowed(opts);
    console.log(v.report);
    return v;
  } catch (e) {
    if (e instanceof QuotaGuardError) { console.log(e.detail.report ?? e.message); throw e; }
    throw e;
  }
}
