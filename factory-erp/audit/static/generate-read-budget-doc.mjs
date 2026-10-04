#!/usr/bin/env node
/**
 * Generates the census + classification block in `docs/READ-BUDGET.md` from the
 * guard's own output, so the published numbers cannot drift from what
 * `scripts/check-read-scopes.mjs` actually sees.
 *
 * Zero Firestore I/O: the guard is a pure source scan, and the only network
 * artefact referenced here (`audit/.collection-cardinality.json`) is a committed
 * measurement, never re-fetched.
 *
 *   node audit/static/generate-read-budget-doc.mjs           # write
 *   node audit/static/generate-read-budget-doc.mjs --check   # exit 1 on drift
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, resolve, join } from 'path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const DOC = join(ROOT, 'docs', 'READ-BUDGET.md');
const BEGIN = '<!-- BEGIN GENERATED: audit/static/generate-read-budget-doc.mjs -->';
const END = '<!-- END GENERATED -->';

const census = JSON.parse(
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'check-read-scopes.mjs'), '--json'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  }),
);

const cardinalityPath = join(ROOT, 'audit', '.collection-cardinality.json');
const cardinality = existsSync(cardinalityPath) ? JSON.parse(readFileSync(cardinalityPath, 'utf8')) : null;

// ── dead-store inventory: a store nobody imports is a decision, not a deletion ──
const STORE_FILES = ['inventoryStore', 'procurementStore', 'productionStore', 'salesStore', 'authStore', 'themeStore'];
function importers(storeFile) {
  const out = [];
  const files = JSON.parse(
    execFileSync(process.execPath, ['-e', `
    const {readdirSync}=require('fs');const {join}=require('path');
    const out=[];const walk=(d)=>{for(const e of readdirSync(d,{withFileTypes:true})){const p=join(d,e.name);
      if(e.isDirectory()){if(['node_modules','dist','.git'].includes(e.name))continue;walk(p);}
      else if(/\\.tsx?$/.test(e.name))out.push(p);}};
    walk(${JSON.stringify(join(ROOT, 'src'))});console.log(JSON.stringify(out));
  `], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }),
  );
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    if (f.replace(/\\/g, '/').endsWith(`stores/${storeFile}.ts`)) continue;
    if (new RegExp(`from ['"][^'"]*stores/${storeFile}['"]`).test(text)) out.push(f.replace(/\\/g, '/').replace(/^.*factory-erp\//, ''));
  }
  return out;
}
const deadStores = STORE_FILES.map((s) => ({ store: s, importers: importers(s) })).filter((s) => s.importers.length === 0);

// ── bucket policy ────────────────────────────────────────────────────────────
const POLICY = {
  FULL_COLLECTION: {
    verdict: 'REMEDIATE',
    rule: 'A whole-table read is only acceptable through a registered scope with a structural proof. Master-data management tables get PAGINATION; transactional tables get PAGINATION or a real aggregate. Never a silent ceiling.',
  },
  NO_FILTER: {
    verdict: 'REMEDIATE',
    rule: 'Order-by-only over a growing collection is a correctness problem, not a budget one: a list page silently shows the first N forever. Paginate, or window it by date.',
  },
  MULTI: {
    verdict: 'REMEDIATE',
    rule: 'Two or more filters with no limit: paginate with the filters preserved, so no row can be skipped by filtering after the fact.',
  },
  RANGE: {
    verdict: 'REVIEW',
    rule: 'A date/status window is naturally bounded by the window, but the window grows with the reporting range. Confirm the range is user-bounded, then either paginate or register the scope.',
  },
  IN_LIST: {
    verdict: 'ACCEPT-SMALL',
    rule: 'Bounded by the length of the `in` list, which callers already chunk (30 at a time). Confirm every caller chunks; no scope needed.',
  },
  PARENT_SCOPED: {
    verdict: 'ACCEPT-SMALL',
    rule: 'One parent document (a delivery, an order, a run). Structurally small: the parent owns its children. No scope needed — the default limit will not bite.',
  },
  SINGLE_EQ: {
    verdict: 'ACCEPT-SMALL',
    rule: 'A single equality. Small by nature, but NOT automatically: confirm the field is not one where rows accumulate (a customer with 10k invoices). Reviewed in bulk below.',
  },
};

const byBucket = new Map();
for (const s of census.sites) {
  const key = `${s.bucket}|${s.scope ? 'scoped' : 'unscoped'}`;
  byBucket.set(key, [...(byBucket.get(key) ?? []), s]);
}
const REMEDIATE_BUCKETS = new Set(['FULL_COLLECTION', 'NO_FILTER', 'MULTI', 'RANGE']);
const remediate = census.sites.filter((s) => !s.scope && REMEDIATE_BUCKETS.has(s.bucket)).length;
const acceptSmall = census.sites.filter((s) => !s.scope && !REMEDIATE_BUCKETS.has(s.bucket)).length;

const lines = [];
lines.push(BEGIN, '');
lines.push('## Generated census', '');
lines.push('Produced by `node scripts/check-read-scopes.mjs --json`. Regenerate with');
lines.push('`node audit/static/generate-read-budget-doc.mjs`; verify with `--check`.');
lines.push('');
lines.push('| Metric | Value |');
lines.push('|---|---:|');
lines.push(`| Read call sites classified | ${census.unbounded} unbounded (+ ${census.scoped} carrying a registered scope) |`);
lines.push(`| Unscoped, unbounded (the remediation backlog) | **${census.unscoped}** = ${remediate} that grow with the business + ${acceptSmall} bounded by construction |`);
lines.push(`| Ratchet baseline (REMEDIATE only — must never rise) | **${census.baseline.remediate ?? census.baseline.unscopedUnbounded}** @ ${census.baseline.countedAt} |`);
lines.push(`| Registered scopes | ${Object.keys(census.registry).length} |`);
if (cardinality) lines.push(`| Measured cardinality evidence | \`audit/.collection-cardinality.json\` (${cardinality.capturedAt?.slice(0, 10)}) |`);
lines.push('');

lines.push('### Buckets, and what each one is allowed to do');
lines.push('');
lines.push('| Bucket | Unscoped | Scoped | Verdict | Rule |');
lines.push('|---|---:|---:|---|---|');
for (const [bucket, policy] of Object.entries(POLICY)) {
  const un = (byBucket.get(`${bucket}|unscoped`) ?? []).length;
  const sc = (byBucket.get(`${bucket}|scoped`) ?? []).length;
  lines.push(`| \`${bucket}\` | ${un} | ${sc} | **${policy.verdict}** | ${policy.rule} |`);
}
lines.push('');
lines.push('The verdict is the whole point of the classification: `ACCEPT-SMALL` reads need no');
lines.push('scope and will simply inherit the default limit when it lands, while `REMEDIATE` reads');
lines.push('must be fixed or proved before that happens. A read is never moved into the registry to');
lines.push('make a bucket look better.');
lines.push('');

lines.push('### Collections carrying the most unscoped unbounded reads');
lines.push('');
const collCounts = new Map();
for (const s of census.sites.filter((x) => !x.scope && x.collection)) collCounts.set(s.collection, (collCounts.get(s.collection) ?? 0) + 1);
const unknown = census.sites.filter((x) => !x.scope && !x.collection).length;
lines.push('| Collection | Unscoped unbounded reads |');
lines.push('|---|---:|');
for (const [c, n] of [...collCounts].sort((a, b) => b[1] - a[1])) lines.push(`| \`${c}\` | ${n} |`);
if (unknown) lines.push(`| _(collection not statically resolvable)_ | ${unknown} |`);
lines.push('');

lines.push('### Every unscoped unbounded read');
lines.push('');
lines.push('| File:line | Method | Kind | Collection | Shape | Bucket |');
lines.push('|---|---|---|---|---|---|');
for (const s of census.sites.filter((x) => !x.scope).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)) {
  const shape = [s.constraints.length ? s.constraints.join(' + ') : 'no filter', s.orderBy ? `orderBy ${s.orderBy}` : null].filter(Boolean).join(', ');
  lines.push(`| \`${s.file}:${s.line}\` | \`${s.method}\` | ${s.kind} | ${s.collection ?? '?'} | ${shape} | \`${s.bucket}\` |`);
}
lines.push('');

lines.push('### Registered scopes');
lines.push('');
lines.push('| Scope | Collection | Structural ceiling | Measured | Reviewed |');
lines.push('|---|---|---:|---:|---|');
for (const [key, e] of Object.entries(census.registry)) {
  lines.push(`| \`${key}\` | \`${e.collection}\` | ${e.structuralCeiling} | ${e.measuredCount ?? '—'} | ${e.reviewedOn} |`);
}
lines.push('');
lines.push(`Never exempt (a scope naming any of these fails the build): ${census.neverExempt.map((c) => `\`${c}\``).join(', ')}.`);
lines.push('');

lines.push('### Dead stores holding unbounded reads — NOT deleted, decision pending');
lines.push('');
if (!deadStores.length) {
  lines.push('None: every store in `src/stores` has at least one importer.');
} else {
  lines.push('These stores contain whole-collection reads, but nothing imports them, so the reads');
  lines.push('never execute. They are listed, not removed: deleting unused code is a separate decision');
  lines.push('from read-budget hardening, and it belongs to whoever owns that call.');
  lines.push('');
  lines.push('| Store | Importers | Unbounded reads inside |');
  lines.push('|---|---:|---|');
  for (const s of deadStores) {
    const file = `src/stores/${s.store}.ts`;
    const inside = census.sites.filter((x) => x.file === file && !x.scope).length;
    lines.push(`| \`${file}\` | **0** | ${inside} |`);
  }
}
lines.push('');
lines.push(END);

const block = lines.join('\n');

if (!existsSync(DOC)) {
  console.error(`docs/READ-BUDGET.md does not exist; create it with the BEGIN/END markers around the generated block.`);
  process.exit(1);
}
const current = readFileSync(DOC, 'utf8');
const re = new RegExp(`${BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
if (process.argv.includes('--check')) {
  const m = current.replace(/\r\n/g, '\n').match(re);
  if (!m) { console.error('DRIFT: the generated block is missing from docs/READ-BUDGET.md'); process.exit(1); }
  if (m[0] !== block) { console.error('DRIFT: the generated census is stale; re-run without --check'); process.exit(1); }
  console.log(`docs/READ-BUDGET.md census is current (${census.unscoped} unscoped unbounded, baseline ${census.baseline.unscopedUnbounded}).`);
  process.exit(0);
}
const eol = current.includes('\r\n') ? '\r\n' : '\n';
const next = re.test(current.replace(/\r\n/g, '\n'))
  ? current.replace(/\r\n/g, '\n').replace(re, block)
  : current;
writeFileSync(DOC, next.replace(/\n/g, eol), 'utf8');
console.log(`wrote docs/READ-BUDGET.md: ${census.unscoped} unscoped unbounded across ${Object.keys(POLICY).length} buckets, ${deadStores.length} dead store(s) listed.`);
