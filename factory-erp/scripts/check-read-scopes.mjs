/**
 * READ SCOPE GUARD - keeps the read budget honest as a REVIEWED decision.
 *
 * `BaseService.query()` reads every document a filter matches when no `limit` is
 * given, and `getAll()` cannot filter at all. This guard does NOT flip the
 * default yet (that is a later, deliberate step). It enforces the three things
 * that must be true BEFORE the flip is safe:
 *
 *   1. REGISTRY INTEGRITY. Every scope in `src/services/readScopes.ts` proves a
 *      STRUCTURAL bound (`structuralCeiling` + a written argument), names a
 *      real collection, carries a review date, and does not claim a ceiling the
 *      measured live data already exceeds.
 *   2. NO DUMPING GROUND. A scope may never name a collection in NEVER_EXEMPT -
 *      the transactional/append-only ones. Those must be paginated, windowed or
 *      aggregated; the registry is not allowed to launder them into "justified".
 *   3. NO NEW UNBOUNDED READS (the ratchet). Every unbounded `query()`/`getAll()`
 *      must carry a registered `readScope`, and the total number that do not
 *      must never go UP. The committed baseline is the ledger of the remediation
 *      backlog: it can go down, and the only way down is a real fix.
 *
 * A scope that nothing uses is a FAILURE, not a leftover: stale exemptions are
 * how a registry becomes a museum.
 *
 * Usage: node scripts/check-read-scopes.mjs [rootDir]
 * Exit 1 on any violation. Refresh the baseline after a remediation tranche with
 *   node scripts/check-read-scopes.mjs --write-baseline
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import ts from 'typescript';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(__dirname, '..');
const WRITE_BASELINE = process.argv.includes('--write-baseline');

const REGISTRY_FILE = join(ROOT, 'src', 'services', 'readScopes.ts');
const BASE_SERVICE = join(ROOT, 'src', 'services', 'BaseService.ts');
const COLLECTIONS_FILE = join(ROOT, 'src', 'constants', 'collections.ts');
const BASELINE_FILE = join(ROOT, 'scripts', 'read-budget-baseline.json');

const rel = (p) => p.replace(/\\/g, '/');

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (['__tests__', 'node_modules', 'dist'].includes(e.name)) continue;
      walk(p, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

// ---- parse the registry ------------------------------------------------------------------------------------------------------------
function parseRegistry() {
  const sf = ts.createSourceFile(REGISTRY_FILE, readFileSync(REGISTRY_FILE, 'utf8'), ts.ScriptTarget.Latest, true);
  const entries = new Map();
  let neverExempt = [];
  let largeCeilingThreshold = 200;
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === 'READ_SCOPE_REGISTRY' && n.initializer) {
      // `... as const satisfies Record<string, ReadScopeEntry>` wraps the literal.
      let init = n.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      if (!ts.isObjectLiteralExpression(init)) return;
      for (const prop of init.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = prop.name.getText(sf).replace(/['"]/g, '');
        const obj = {};
        for (const f of prop.initializer.properties) {
          if (!ts.isPropertyAssignment(f)) continue;
          const fname = f.name.getText(sf).replace(/['"]/g, '');
          const t = f.initializer.getText(sf);
          obj[fname] = /^\d+$/.test(t) ? Number(t) : t.replace(/^['"]|['"]$/g, '');
        }
        entries.set(key, obj);
      }
    }
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === 'NEVER_EXEMPT' && n.initializer) {
      neverExempt = [...n.initializer.getText(sf).matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]);
    }
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === 'LARGE_CEILING_THRESHOLD' && n.initializer) {
      largeCeilingThreshold = Number(n.initializer.getText(sf));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { entries, neverExempt, largeCeilingThreshold };
}

const { entries: REGISTRY, neverExempt: NEVER_EXEMPT, largeCeilingThreshold: LARGE_CEILING_THRESHOLD } = parseRegistry();

const collections = new Set(
  [...readFileSync(COLLECTIONS_FILE, 'utf8').matchAll(/^\s*[A-Z][A-Z0-9_]*:\s*'([a-z0-9_]+)',/gm)].map((m) => m[1]),
);

const findings = [];
const fail = (msg) => findings.push(msg);

// ---- 1 + 2. registry integrity, and no dumping ground ------------------------------------------------
const usedScopes = new Map();
for (const [key, e] of REGISTRY) {
  const where = `readScopes.ts scope '${key}'`;
  if (!e.collection || !collections.has(e.collection)) fail(`${where}: collection '${e.collection}' is not in src/constants/collections.ts`);
  if (NEVER_EXEMPT.includes(e.collection)) fail(`${where}: '${e.collection}' is in NEVER_EXEMPT - paginate or aggregate it, do not exempt it`);
  if (!Number.isInteger(e.structuralCeiling) || e.structuralCeiling < 1) fail(`${where}: structuralCeiling must be a positive integer`);
  if (!e.proof || e.proof.length < 80) fail(`${where}: proof is missing or too short to be an argument (needs >= 80 chars)`);
  if (!e.paginationAlternative || e.paginationAlternative.length < 80) {
    fail(`${where}: paginationAlternative is missing or too short (>= 80 chars). A ceiling must state what the paginated ` +
      'alternative would be and why it does not apply - otherwise the ceiling is a limit nobody argued for.');
  }
  // A big ceiling with no growth model is the shape a ceiling takes when it is
  // standing in for pagination. Above the threshold, the growth model is not
  // optional: "why can this collection never exceed N" is a different kind of
  // claim from "N is comfortably large".
  if (Number(e.structuralCeiling) > LARGE_CEILING_THRESHOLD && (!e.growthModel || e.growthModel.length < 60)) {
    fail(`${where}: structuralCeiling ${e.structuralCeiling} is above ${LARGE_CEILING_THRESHOLD}, so a growthModel is required `
      + '(>= 60 chars): how does this collection grow, and why is that growth independent of the data volume?');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.reviewedOn ?? '')) fail(`${where}: reviewedOn must be an ISO date`);
  if (e.measuredCount != null && Number.isFinite(Number(e.measuredCount)) && Number(e.measuredCount) > Number(e.structuralCeiling)) {
    fail(`${where}: measuredCount ${e.measuredCount} already exceeds structuralCeiling ${e.structuralCeiling}`);
  }
}

// The measured production count is the check on "the number is big enough": if
// the live collection has grown past the declared ceiling, the entry is stale
// and the build says so instead of the read quietly becoming an outage.
const CARDINALITY_FILE = join(ROOT, 'audit', '.collection-cardinality.json');
if (existsSync(CARDINALITY_FILE)) {
  const measured = JSON.parse(readFileSync(CARDINALITY_FILE, 'utf8'));
  const counts = measured.counts ?? {};
  for (const [key, e] of REGISTRY) {
    const live = counts[e.collection]?.total;
    if (typeof live !== 'number') continue;
    if (live > Number(e.structuralCeiling)) {
      fail(`${where2(key)}: '${e.collection}' holds ${live} documents in production (measured ${String(measured.capturedAt).slice(0, 10)}), `
        + `past its declared ceiling of ${e.structuralCeiling}. Re-derive the bound or split the read - a number that has `
        + 'already been passed is not a ceiling.');
    }
    if (e.measuredCount != null && Number(e.measuredCount) !== live) {
      fail(`${where2(key)}: measuredCount ${e.measuredCount} disagrees with the committed measurement (${live}) for `
        + `'${e.collection}'. Refresh the count and the review, or the entry is asserting a number nobody checked.`);
    }
  }
} else {
  console.warn(` ! no cardinality evidence at audit/.collection-cardinality.json: the registry's measuredCount values are unchecked`);
}
function where2(key) {
  return `readScopes.ts scope '${key}'`;
}

// ---- census: every unbounded read, classified, with the scope it claims ------------
const files = [...walk(join(ROOT, 'src', 'services')), ...walk(join(ROOT, 'src', 'hooks')), ...walk(join(ROOT, 'src', 'modules')), ...walk(join(ROOT, 'src', 'stores'))];
const unbounded = [];
let scoped = 0;

function enclosingName(sf, node) {
  let n = node;
  while (n) {
    if (ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) return n.name?.getText(sf) ?? '<anon>';
    if (ts.isPropertyDeclaration(n) && n.name) return n.name.getText(sf);
    if (ts.isVariableDeclaration(n) && n.name) return n.name.getText(sf);
    n = n.parent;
  }
  return '<top-level>';
}

/** `private x = new BaseService<..>(COLLECTIONS.Y)` plus the file's own super(). */
function collectionContext(sf) {
  let fileColl = null;
  const props = new Map();
  const visit = (n) => {
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      const ctor = n.members.find((m) => ts.isConstructorDeclaration(m) && m.body);
      const sup = ctor?.body?.statements.find((s) => ts.isExpressionStatement(s) && /super\(/.test(s.getText(sf)));
      if (sup) {
        const m = sup.getText(sf).match(/COLLECTIONS\.(\w+)|'([a-z_]+)'/);
        if (m) fileColl = collections.has(m[2] ?? '') ? m[2] : (m[1] ? m[1].toLowerCase() : null);
      }
      for (const mem of n.members) {
        if (!ts.isPropertyDeclaration(mem) || !mem.initializer) continue;
        const t = mem.initializer.getText(sf);
        const m = t.match(/COLLECTIONS\.(\w+)/);
        if (m && /new\s+\w+/.test(t)) props.set(mem.name.getText(sf), m[1].toLowerCase());
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { fileColl, props };
}

const PARENTISH = /^(deliveryId|salesOrderId|purchaseOrderId|goodsReceiptId|productionOrderId|runId|employeeId|invoiceId|ncrId|bomId|documentId|maintenancePlanId|assetId|costCenterId|customerId|supplierId|productId|warehouseId)\b/;
/**
 * Buckets whose reads grow with the size of the business. These are the ones the
 * ratchet polices: each one must become a page, a window or an aggregate.
 */
const REMEDIATE_BUCKETS = new Set(['FULL_COLLECTION', 'NO_FILTER', 'MULTI', 'RANGE']);
/**
 * Buckets that are small by construction. A new one of these is a normal piece of
 * work — a parent-scoped lookup, an `in` list the caller chunks — and it inherits
 * the future default limit without needing a scope.
 */
const ACCEPT_SMALL_BUCKETS = new Set(['PARENT_SCOPED', 'SINGLE_EQ', 'IN_LIST']);
function classify(kind, constraints) {
  if (kind === 'getAll') return 'FULL_COLLECTION';
  const eqs = constraints.filter((c) => c.endsWith(' =='));
  const ins = constraints.filter((c) => c.endsWith(' in'));
  const ranges = constraints.filter((c) => / (<|<=|>|>=|!=|not-in)$/.test(c));
  // PARENT_SCOPED is "every equality is a parent/owner key", not "exactly one".
  // `productId == x, warehouseId == y` is a single product's stock in a single
  // warehouse — as bounded as `deliveryId == z` — and classifying it as MULTI
  // would send a legitimate read to the remediation queue.
  if (!ins.length && !ranges.length && eqs.length >= 1 && eqs.every((c) => PARENTISH.test(c))) return 'PARENT_SCOPED';
  if (eqs.length === 1 && !ins.length && !ranges.length) return 'SINGLE_EQ';
  if (ins.length === 1 && !ranges.length && !eqs.length) return 'IN_LIST';
  if (ranges.length) return 'RANGE';
  if (!constraints.length) return 'NO_FILTER';
  return 'MULTI';
}

const CANDIDATE_NAMES = new Map();
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/(?:const|let|private|readonly)[^=\n]*?\b(\w+)\b[^=\n]*?=\s*new\s+\w+(?:<[^>]*>)?\(\s*COLLECTIONS\.(\w+)/g)) {
    if (!CANDIDATE_NAMES.has(m[1])) CANDIDATE_NAMES.set(m[1], new Set());
    CANDIDATE_NAMES.get(m[1]).add(collections.has(m[2].toLowerCase()) ? m[2].toLowerCase() : null);
  }
}

for (const file of files) {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const { fileColl, props } = collectionContext(sf);
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const name = n.expression.name.getText(sf);
      if (name !== 'query' && name !== 'getAll') return;
      const argText = n.arguments[0]?.getText(sf) ?? '';
      if (name === 'queryPaginated') return;
      const limited = /limitCount\s*:/.test(argText) || /\blimit\(/.test(argText);
      const scope = argText.match(/readScope\s*:\s*'([^']+)'/)?.[1] ?? null;
      const constraints = [...argText.matchAll(/where\(\s*'([\w.]+)'\s*,\s*'([<>=!]+|in|not-in|array-contains[\w-]*|!=|==)'/g)].map((m) => `${m[1]} ${m[2]}`);
      const recv = n.expression.expression.getText(sf).replace(/^this\./, '');
      const base = recv.split('.')[0];
      let collection = props.get(recv) ?? props.get(base) ?? (recv === 'this' ? fileColl : null);
      if (!collection) {
        const inline = recv.match(/COLLECTIONS\.(\w+)/);
        if (inline) collection = inline[1].toLowerCase();
      }
      if (!collection) {
        const set = CANDIDATE_NAMES.get(base);
        if (set && set.size === 1) collection = [...set][0];
      }
      if (scope) {
        scoped += 1;
        usedScopes.set(scope, (usedScopes.get(scope) ?? 0) + 1);
        if (!REGISTRY.has(scope)) fail(`${rel(file)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: readScope '${scope}' is not in READ_SCOPE_REGISTRY`);
      }
      if (!limited) {
        unbounded.push({
          file: rel(file).replace(/\\/g, '/').replace(/^.*factory-erp\//, ''),
          line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1,
          method: enclosingName(sf, n),
          kind: name,
          receiver: recv,
          collection: collection ?? null,
          constraints,
          orderBy: argText.match(/orderByField\s*:\s*'([\w.]+)'/)?.[1] ?? null,
          bucket: classify(name, constraints),
          scope,
        });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

const unscoped = unbounded.filter((u) => !u.scope);

// ---- 3. the ratchet: unscoped unbounded reads may never increase --------------------------
let baseline = { countedAt: null, remediate: null, acceptSmall: null, unscopedUnbounded: null };
if (existsSync(BASELINE_FILE)) baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));

// The count that matters is the REMEDIATE total: reads that grow with the size of
// the business. ACCEPT-SMALL sites (parent-scoped, a single equality, a chunked
// `in` list) are bounded by construction, and a new one of those is normal work.
// Counting them only taught everyone to re-baseline: the ratchet fired on a change
// that REDUCED reading, because replacing one whole-collection read with a chunked
// `in` read lowers the volume while raising the site count.
const remediateCount = () => unscoped.filter((u) => REMEDIATE_BUCKETS.has(u.bucket)).length;
const acceptSmallCount = () => unscoped.filter((u) => ACCEPT_SMALL_BUCKETS.has(u.bucket)).length;

if (WRITE_BASELINE) {
  const byFile = {};
  for (const u of unscoped.filter((x) => REMEDIATE_BUCKETS.has(x.bucket))) byFile[u.file] = (byFile[u.file] ?? 0) + 1;
  writeFileSync(
    BASELINE_FILE,
    `${JSON.stringify(
      {
        countedAt: new Date().toISOString().slice(0, 10),
        note:
          'Ratchet baseline for scripts/check-read-scopes.mjs. `remediate` counts unscoped unbounded reads in the buckets '
          + 'that grow with the business (FULL_COLLECTION, NO_FILTER, MULTI, RANGE) and MUST never go up: each one has to '
          + 'become a page, a window or an aggregate. `acceptSmall` (PARENT_SCOPED, SINGLE_EQ, IN_LIST) is reported, not '
          + 'policed - those reads are bounded by construction and inherit the future default limit. `unscopedUnbounded` '
          + 'is the historical all-buckets total, kept for reference. Refresh with --write-baseline, and only after a '
          + 'real reduction.',
        remediate: remediateCount(),
        acceptSmall: acceptSmallCount(),
        unscopedUnbounded: unscoped.length,
        remediateByFile: Object.fromEntries(Object.entries(byFile).sort((a, b) => b[1] - a[1])),
      },
      null,
      2,
    )}\n`,
  );
  console.log(`wrote baseline: remediate = ${remediateCount()}, acceptSmall = ${acceptSmallCount()}, unscoped total = ${unscoped.length}`);
  process.exit(0);
}

if (baseline.remediate == null && baseline.unscopedUnbounded == null) {
  fail(`no baseline: ${rel(BASELINE_FILE.replace(/\\/g, '/'))} is missing. Run with --write-baseline after reviewing the census.`);
} else {
  const floor = baseline.remediate ?? baseline.unscopedUnbounded;
  const now = remediateCount();
  if (now > floor) {
    fail(
      `RATCHET BROKEN: ${now} unscoped unbounded read(s) sit in a bucket that grows with the business, baseline is ${floor} `
        + `(${now - floor} new). Add a limit, paginate, window, or aggregate - or prove a structural bound in `
        + 'READ_SCOPE_REGISTRY. An unbounded read is never fixed by a boolean.',
    );
  }
}

// stale exemptions
for (const [key] of REGISTRY) {
  if (!usedScopes.has(key)) fail(`readScopes.ts scope '${key}' is registered but used nowhere - stale exemption; remove it`);
}

// ---- report ------------------------------------------------------------------------------------------------------------------------------------
if (process.argv.includes('--json')) {
  // Machine-readable census, consumed by audit/static/generate-read-budget-doc.mjs
  // so the published classification cannot drift from what the guard sees.
  console.log(JSON.stringify({
    registry: Object.fromEntries(REGISTRY),
    neverExempt: NEVER_EXEMPT,
    baseline,
    scoped,
    unbounded: unbounded.length,
    unscoped: unscoped.length,
    sites: unbounded,
  }, null, 2));
  process.exit(findings.length ? 1 : 0);
}

console.log(
  `read-scope guard: ${REGISTRY.size} registered scope(s), ${scoped} scoped read(s), ${unbounded.length} unbounded read(s)\n`
  + `  unscoped: ${unscoped.length} total = ${remediateCount()} that grow with the business (baseline ${baseline.remediate ?? baseline.unscopedUnbounded} @ ${baseline.countedAt}) `
  + `+ ${acceptSmallCount()} bounded by construction`,
);
if (unscoped.length) {
  const byFile = new Map();
  for (const u of unscoped) byFile.set(`${u.file}`, (byFile.get(u.file) ?? 0) + 1);
  const top = [...byFile].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('  remediation backlog (unscoped, unbounded), worst files:');
  for (const [f, c] of top) console.log(`    ${String(c).padStart(3)}  ${f}`);
}

if (findings.length) {
  console.error(`\nread-scope check FAILED: ${findings.length} violation(s)`);
  for (const f of findings) console.error(` - ${f}`);
  process.exit(1);
}
console.log('read-scope check OK');
