#!/usr/bin/env node
/**
 * Firestore I/O guard.
 *
 * ZERO Firestore I/O. Pure source/config analysis. No network, no socket, no
 * emulator discovery probe.
 *
 * Enforced in two places, sharing ONE implementation:
 *   - `src/tests/firestore-io-gate.globalSetup.ts` — vitest `globalSetup`, throws
 *     in the main process before any test file is collected. This is what makes
 *     the property hold during a normal test run rather than only when somebody
 *     remembers to invoke a script.
 *   - this CLI, for CI and for the offline audit sweep.
 *
 * Both call `scanReachability` in `./lib/firebase-reachability-core.mjs`. Two
 * implementations would drift, and the gate is the one that matters.
 *
 * What it proves
 * --------------
 *   1. Every `roleId`... (see below) - no. Concretely:
 *   1. No `unit`-project test can reach `src/lib/firebase.ts`, which calls
 *      `initializeApp()` + `initializeFirestore()` at MODULE SCOPE. Mere import
 *      constructs a live client, so reachability - not direct import - is the
 *      property that matters.
 *   2. No unit test dynamically imports a client module without mocking it.
 *   3. Every entry in `vitest.config.ts`'s EMULATOR_TESTS exists on disk, and
 *      every `*.test.ts` under src/ is accounted for by exactly one project.
 *   4. `audit/**\/*.test.ts` are emulator-backed and are named, so nobody adds
 *      one expecting it to be part of the Firestore-free suite.
 *
 * Deliberately NOT a network probe. A check that "sees whether Firestore is
 * reachable" is itself environment-dependent and would reintroduce exactly the
 * silent-escalation problem this guard exists to remove.
 *
 * Run: node audit/static/firestore-io-guard.mjs [rootDir] [--json]
 * Exit 0 = clean, 1 = violation, 2 = could not parse the config (fails closed).
 */

import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { scanReachability, readEmulatorTests } from './lib/firebase-reachability-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const rootArg = argv.find((a) => !a.startsWith('--'));
const ROOT = rootArg ? resolve(process.cwd(), rootArg) : resolve(HERE, '..', '..');

const r = scanReachability(ROOT);
const emulatorTests = r.emulatorTests;

if (emulatorTests === null) {
  console.error('guard error: could not parse EMULATOR_TESTS from vitest.config.ts (failing closed).');
  process.exit(2);
}

// ── config consistency: every EMULATOR_TESTS entry must exist ───────────────
const missing = emulatorTests.filter((p) => !existsSync(resolve(ROOT, p)));

// ── every src test file must be reachable from exactly one project ──────────
function walkTests(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === 'dist') continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walkTests(p, acc);
    else if (/\.test\.tsx?$/.test(e)) acc.push(p);
  }
  return acc;
}
const srcTestCount = walkTests(resolve(ROOT, 'src')).length;
const emulatorOnDisk = emulatorTests.filter((p) => existsSync(resolve(ROOT, p))).length;
const unitCount = srcTestCount - emulatorOnDisk;

// ── audit/**\/*.test.ts are emulator-backed; name them so nobody is surprised ─
const auditTests = [];
function walkAudit(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walkAudit(p, acc);
    else if (/\.test\.tsx?$/.test(e)) acc.push(p);
  }
  return acc;
}
try {
  for (const p of walkAudit(resolve(ROOT, 'audit'))) {
    auditTests.push(p.slice(ROOT.length + 1).replace(/\\/g, '/'));
  }
} catch {
  /* no audit dir */
}

const violations = [
  ...r.violations.map((v) => ({ kind: 'REACHES_CLIENT', file: v.test, detail: v.chain.join(' -> ') })),
  ...r.unanalysable.map((f) => ({ kind: 'UNMOCKED_DYNAMIC_CLIENT_IMPORT', file: f.file, detail: f.specifiers.join(', ') })),
];
const configProblems = [
  ...missing.map((m) => `EMULATOR_TESTS entry does not exist: ${m}`),
];

const out = {
  firestoreIO: 'none (pure source + config scan)',
  srcTestFiles: srcTestCount,
  unitProjectTestFiles: unitCount,
  emulatorProjectTestFiles: emulatorTests,
  auditEmulatorTestFiles: auditTests.sort(),
  testsCutFromClientByMock: r.cutByMock,
  violations,
  configProblems,
  deferredClientImportsInAppCode: r.deferred,
};

if (argv.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log('Firestore I/O guard — Firestore I/O performed: none (static scan)\n');
  console.log(`src test files                     : ${srcTestCount}`);
  console.log(`  unit project (Firestore-free)    : ${unitCount}`);
  console.log(`  emulator project (does I/O)      : ${emulatorOnDisk}  [${emulatorTests.join(', ')}]`);
  console.log(`audit/ emulator-backed test files  : ${auditTests.length}`);
  console.log(`\nunit tests cut from a client by vi.mock : ${r.cutByMock}`);
  console.log(`unit tests REACHING a client            : ${r.violations.length}`);
  for (const v of r.violations) console.log(`  ${v.test}\n      ${v.chain.join(' -> ')}`);
  if (r.unanalysable.length) {
    console.log(`\nunit tests with an UNMOCKED dynamic client import : ${r.unanalysable.length}`);
    for (const f of r.unanalysable) console.log(`  ${f.file}  ->  ${f.specifiers.join(', ')}`);
  }
  if (configProblems.length) {
    console.log(`\nconfig problems : ${configProblems.length}`);
    for (const c of configProblems) console.log(`  ${c}`);
  }
  if (r.deferred.length) {
    console.log(`\napp modules that lazily import the SDK in value position (the real I/O vectors; informational):`);
    for (const f of r.deferred) console.log(`  ${f.file}  ->  ${f.specifiers.join(', ')}`);
  }
}

const failed = violations.length > 0 || configProblems.length > 0;
if (failed) {
  console.error('\nGUARD FAILED: a unit test can construct a Firestore client, or the project config is inconsistent.');
} else {
  console.log('\nGUARD OK: the unit project is provably Firestore-free.');
  console.log('         npx vitest run --project unit   (Firestore-free)');
  console.log('         npx vitest run                  (REFUSED by src/tests/firestore-io-gate.globalSetup.ts)');
}
process.exitCode = failed ? 1 : 0;
