/**
 * Repairs factual drift in docs/FIRESTORE-INDEXES.md using ONLY
 * firestore.indexes.json. No Firebase access, no deployed snapshot, no network.
 *
 * Run: node audit/static/fix-index-doc.mjs [--check]
 *   --check  report drift and exit 1 if any remains; write nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const P = resolve(ROOT, 'docs', 'FIRESTORE-INDEXES.md');

// ── ground truth, derived from the JSON file alone ───────────────────────────
const idx = JSON.parse(readFileSync(resolve(ROOT, 'firestore.indexes.json'), 'utf8'));
const declared = (idx.indexes ?? []).length;
const groups = new Set((idx.indexes ?? []).map((i) => i.collectionGroup)).size;

// ── the doc is CRLF; match tolerantly ────────────────────────────────────────
let t = readFileSync(P, 'utf8');
const fixes = [];

const countRe = /(`firestore\.indexes\.json` declares \*\*\d+\*\* composite indexes across )(\d+)( collection\r?\ngroups\.)/;
const m = t.match(countRe);
if (m) {
  const want = `${m[1]}${groups}${m[3]}`;
  if (m[2] !== String(groups)) {
    fixes.push(`collection-group count: ${m[2]} -> ${groups}`);
    t = t.replace(countRe, want);
  }
} else {
  fixes.push('NOT APPLIED: could not locate the "Index Summary" declared-count sentence');
}

const checkOnly = process.argv.includes('--check');
if (fixes.length === 0) {
  console.log(`docs/FIRESTORE-INDEXES.md consistent with firestore.indexes.json (${declared} indexes / ${groups} collection groups).`);
  process.exit(0);
}

if (checkOnly) {
  console.error('DRIFT:');
  for (const f of fixes) console.error(`  - ${f}`);
  process.exit(1);
}

writeFileSync(P, t, 'utf8');
console.log(`applied ${fixes.length} fix(es) to docs/FIRESTORE-INDEXES.md:`);
for (const f of fixes) console.log(`  - ${f}`);
