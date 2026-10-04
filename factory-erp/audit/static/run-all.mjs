#!/usr/bin/env node
/**
 * Runs every offline audit guard in this directory, in dependency order.
 *
 * ZERO Firestore I/O. Every guard below is a pure source/JSON scan; none of them
 * contacts a network, an emulator, or a Firebase project. This runner is the
 * single command that proves the "no Firestore" property is still true.
 *
 *   node audit/static/run-all.mjs
 *
 * Exit 0 only if every guard exits 0.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));

const GUARDS = [
  { name: 'firestore-io-guard', argv: ['audit/static/firestore-io-guard.mjs'], what: 'unit vitest project cannot reach a Firestore client (transitive + direct)' },
  { name: 'firestore-io-guard sandbox', argv: ['audit/static/firestore-io-guard.sandbox.test.mjs'], what: 'the guard above actually bites (15 scenarios, incl. transitive)' },
  { name: 'role-fixture-coupling', argv: ['audit/static/role-fixture-coupling.mjs'], what: 'SA-02: no SETUP role fixture is planted via a client write' },
  { name: 'create-rule-inventory', argv: ['audit/static/create-rule-inventory.mjs', '--bare'], what: 'SA-03: enumerate the bare create rules' },
  { name: 'index-inventory', argv: ['audit/static/index-inventory.mjs', '--facts'], what: 'index inventory derived from firestore.indexes.json' },
  { name: 'index-doc-drift', argv: ['audit/static/fix-index-doc.mjs', '--check'], what: 'docs/FIRESTORE-INDEXES.md matches firestore.indexes.json' },
  { name: 'index-doc-inventory-block', argv: ['audit/static/generate-index-inventory-section.mjs', '--check'], what: 'the generated inventory block is not stale' },
  { name: 'indexes-guard', argv: ['scripts/check-indexes.mjs'], what: 'every enumerated query shape has a deployed index' },
  { name: 'read-budget-guard', argv: ['scripts/check-read-budget.mjs'], what: 'HIGH-tranche paths stay bounded; pickers stay on a deployed shape' },
  { name: 'read-scope-guard', argv: ['scripts/check-read-scopes.mjs'], what: 'every unbounded read is classified; the registry is proved and cannot name a transactional collection' },
  { name: 'read-budget-doc-drift', argv: ['audit/static/generate-read-budget-doc.mjs', '--check'], what: 'docs/READ-BUDGET.md census matches the guard' },
  { name: 'text-encoding-guard', argv: ['audit/static/text-encoding-guard.mjs'], what: 'no U+FFFD or stray CJK in user-facing source text' },
  { name: 'font-hosting-guard', argv: ['audit/static/font-hosting-guard.mjs'], what: 'the Arabic typeface is self-hosted, not fetched from Google' },
];

let failed = 0;
const rows = [];

for (const g of GUARDS) {
  const started = Date.now();
  let code = 0;
  let tail = '';
  try {
    tail = execFileSync(process.execPath, g.argv, {
      cwd: resolve(HERE, '..', '..'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    code = e.status ?? -1;
    tail = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  const ms = Date.now() - started;
  if (code !== 0) failed++;
  rows.push({ name: g.name, what: g.what, code, ms, tail: code === 0 ? '' : tail });
}

const w = [34, 62, 6, 8];
console.log('offline audit guards — Firestore I/O performed: none\n');
for (const r of rows) {
  console.log(
    `${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.name.padEnd(w[0])} ${String(r.ms).padStart(5)}ms  ${r.what}`,
  );
  if (r.code !== 0) console.log(r.tail.split('\n').map((l) => `      ${l}`).join('\n'));
}
console.log(`\n${GUARDS.length - failed}/${GUARDS.length} guards clean.`);
process.exit(failed === 0 ? 0 : 1);
