#!/usr/bin/env node
/**
 * CLI wrapper over the shared reachability analysis.
 *
 * The analysis itself lives in `./lib/firebase-reachability-core.mjs` so that the
 * vitest `globalSetup` gate (`src/tests/firestore-io-gate.globalSetup.ts`) runs the
 * IDENTICAL check. Two implementations would drift, and the gate is the one that
 * actually protects the normal test workflow.
 *
 * ZERO Firestore I/O. Pure source analysis.
 *
 * Run: node audit/static/firebase-reachability.mjs [rootDir] [--json]
 * Exit 0 = no unit test can reach a client-constructing module, 1 = at least one can.
 */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { scanReachability } from './lib/firebase-reachability-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const rootArg = argv.find((a) => !a.startsWith('--'));
const ROOT = rootArg ? resolve(process.cwd(), rootArg) : resolve(HERE, '..', '..');

const r = scanReachability(ROOT);
const out = {
  firestoreIO: 'none (pure source scan)',
  sourceFiles: r.sourceFiles,
  testFiles: r.testFiles,
  clientBootstrapModules: ['src/lib/firebase.ts'],
  testsReachingClient: r.violations,
  testsReachingButMocked: r.cutByMock,
  testFilesWithUnmockedDynamicClientImports: r.unanalysable,
  deferredClientImports: r.deferred,
};

if (argv.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log('transitive Firebase reachability — Firestore I/O performed: none (static scan)\n');
  console.log(`source files scanned                  : ${r.sourceFiles}`);
  console.log(`test files                            : ${r.testFiles}`);
  console.log(`client-constructing modules           : src/lib/firebase.ts`);
  console.log(`\nunit tests REACHING a client         : ${r.violations.length}`);
  for (const v of r.violations) console.log(`  ${v.test}\n      ${v.chain.join(' -> ')}`);
  console.log(`\nunit tests that reach it but cut it with vi.mock : ${r.cutByMock}`);
  if (r.unanalysable.length) {
    console.log(`\nTEST files with an UNMOCKED dynamic client import (hard failure):`);
    for (const f of r.unanalysable) console.log(`  ${f.file}  ->  ${f.specifiers.join(', ')}`);
  }
  if (r.deferred.length) {
    console.log(`\napp modules that LAZILY import the SDK in value position (the I/O vectors; informational):`);
    for (const f of r.deferred) console.log(`  ${f.file}  ->  ${f.specifiers.join(', ')}`);
  }
}

const failed = r.violations.length > 0 || r.unanalysable.length > 0;
if (failed) {
  console.error('\nFAILED: a unit test can construct a Firestore client, or a test dynamically imports an unmocked client module.');
} else {
  console.log('\nOK: no unit test can reach a client-constructing module.');
}
process.exitCode = failed ? 1 : 0;
