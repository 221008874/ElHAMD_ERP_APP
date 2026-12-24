#!/usr/bin/env node
/**
 * Non-vacuity proof for the Firestore I/O guard and its analysis core.
 *
 * A guard that cannot fail is not a guard. Each scenario builds a throwaway
 * sandbox repository (a minimal vitest.config.ts plus a few files) and asserts
 * the guard's exit code. Zero Firestore I/O: only temp-dir writes and child
 * processes.
 *
 * Scenarios 1-7 are the original direct-import proof, retained. 8-15 cover the
 * transitive analysis, which is the part that actually matters and the part that
 * had two real bugs during development (string-compared mock specifiers, and
 * `vi.unmock` counted as neutralising) - both of which made the guard
 * under-report, so both are pinned here.
 *
 * Run: node audit/static/firestore-io-guard.sandbox.test.mjs
 * Exit 0 = every scenario behaved as specified.
 */

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const GUARD = resolve(HERE, 'firestore-io-guard.mjs');

const CONFIG = `import { defineConfig } from 'vitest/config';
const EMULATOR_TESTS = ['src/services/__tests__/Emu.test.ts'];
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: [...EMULATOR_TESTS] } },
      { test: { name: 'emulator', include: EMULATOR_TESTS } },
    ],
  },
});
`;

/** The module that constructs a client at import time, in sandbox terms. */
const BOOTSTRAP = `import { initializeApp, initializeFirestore } from 'firebase/app';
import { getAuth } from 'firebase/auth';
const app = initializeApp({ projectId: 'x' });
export const auth = getAuth(app);
export const db = initializeFirestore(app, {});
export default app;
`;

function sandbox(files) {
  const root = mkdtempSync(join(tmpdir(), 'fsio-guard-'));
  mkdirSync(join(root, 'src', 'services', '__tests__'), { recursive: true });
  writeFileSync(join(root, 'vitest.config.ts'), CONFIG, 'utf8');
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, body, 'utf8');
  }
  return root;
}

function run(root) {
  try {
    execFileSync(process.execPath, [GUARD, root, '--json'], { encoding: 'utf8' });
    return 0;
  } catch (e) {
    return e.status ?? -1;
  }
}

const EMU = {
  'src/services/__tests__/Emu.test.ts':
    "import { initializeTestEnvironment } from '@firebase/rules-unit-testing';\nit('x', () => {});\n",
};
const CLEAN = {
  'src/services/__tests__/Clean.test.ts':
    "import { describe, it, expect } from 'vitest';\nit('x', () => expect(1).toBe(1));\n",
};

const cases = [
  // ── original 7 ────────────────────────────────────────────────────────────
  { name: '1  clean repo passes', files: { ...EMU, ...CLEAN }, expect: 0 },
  {
    name: '2  client-reaching import fails (getFirestore)',
    files: { ...EMU, 'src/services/__tests__/Bad.test.ts': "import { getFirestore, doc } from 'firebase/firestore';\nit('x', () => {});\n" },
    expect: 1,
  },
  {
    name: '3  namespace import fails closed (unanalysable)',
    files: { ...EMU, 'src/services/__tests__/Ns.test.ts': "import * as fsfb from 'firebase/firestore';\nit('x', () => {});\n" },
    expect: 1,
  },
  {
    name: '4  connection-free import passes (Timestamp)',
    files: { ...EMU, 'src/services/__tests__/Pure.test.ts': "import { Timestamp } from 'firebase/firestore';\nit('x', () => { void Timestamp.now(); });\n" },
    expect: 0,
  },
  {
    name: '5  client-reaching import that IS mocked passes',
    files: {
      ...EMU,
      'src/services/__tests__/Mocked.test.ts':
        "import { describe, it, vi } from 'vitest';\nvi.mock('firebase/firestore', () => ({}));\nimport { getFirestore } from 'firebase/firestore';\nit('x', () => { void getFirestore; });\n",
    },
    expect: 0,
  },
  { name: '6  the declared emulator suite may import freely', files: { ...EMU }, expect: 0 },
  { name: '7  a missing EMULATOR_TESTS entry fails', files: { ...CLEAN }, expect: 1 },

  // ── transitive analysis ───────────────────────────────────────────────────
  {
    name: '8  TRANSITIVE reachability is detected (no direct client import in the test)',
    files: {
      ...EMU,
      'src/lib/firebase.ts': BOOTSTRAP,
      'src/services/BaseService.ts': "import { db } from '../lib/firebase';\nexport const base = { db };\n",
      'src/services/__tests__/Deep.test.ts':
        "import { describe, it } from 'vitest';\nimport { base } from '../BaseService';\nit('x', () => { void base; });\n",
    },
    expect: 1,
  },
  {
    name: '9  a mock of the BOOTSTRAP cuts a transitive chain',
    files: {
      ...EMU,
      'src/lib/firebase.ts': BOOTSTRAP,
      'src/services/BaseService.ts': "import { db } from '../lib/firebase';\nexport const base = { db };\n",
      'src/services/__tests__/Cut.test.ts':
        "import { describe, it, vi } from 'vitest';\nvi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));\nimport { base } from '../BaseService';\nit('x', () => { void base; });\n",
    },
    expect: 0,
  },
  {
    name: '10 a mock of an INTERMEDIATE module also cuts the chain',
    files: {
      ...EMU,
      'src/lib/firebase.ts': BOOTSTRAP,
      'src/services/BaseService.ts': "import { db } from '../lib/firebase';\nexport const base = { db };\n",
      'src/services/__tests__/Mid.test.ts':
        "import { describe, it, vi } from 'vitest';\nvi.mock('../BaseService', () => ({ base: {} }));\nimport { base } from '../BaseService';\nit('x', () => { void base; });\n",
    },
    expect: 0,
  },
  {
    name: '11 the mock specifier is RESOLVED, not string-compared',
    // The test writes '../../lib/firebase'; the service writes '../lib/firebase'.
    // Both resolve to the same file, so the mock must still cut the chain.
    files: {
      ...EMU,
      'src/lib/firebase.ts': BOOTSTRAP,
      'src/services/BaseService.ts': "import { db } from '../lib/firebase';\nexport const base = { db };\n",
      'src/services/__tests__/Deep.test.ts':
        "import { describe, it, vi } from 'vitest';\nvi.mock('../../lib/firebase', () => ({ db: {} }));\nimport { base } from '../BaseService';\nit('x', () => { void base; });\n",
    },
    expect: 0,
  },
  {
    name: '12 vi.unmock does NOT neutralise (it opts out of mocking)',
    files: {
      ...EMU,
      'src/lib/firebase.ts': BOOTSTRAP,
      'src/services/BaseService.ts': "import { db } from '../lib/firebase';\nexport const base = { db };\n",
      'src/services/__tests__/Un.test.ts':
        "import { describe, it, vi } from 'vitest';\nvi.unmock('../../lib/firebase');\nimport { base } from '../BaseService';\nit('x', () => { void base; });\n",
    },
    expect: 1,
  },
  {
    name: '13 a mocked dynamic import of the SDK is safe; an unmocked one is not',
    files: {
      ...EMU,
      'src/services/__tests__/DynOk.test.ts':
        "import { describe, it, vi } from 'vitest';\nvi.mock('firebase/firestore', () => ({ runTransaction: vi.fn() }));\nit('x', async () => { const { runTransaction } = await import('firebase/firestore'); void runTransaction; });\n",
      'src/services/__tests__/DynBad.test.ts':
        "import { describe, it } from 'vitest';\nit('x', async () => { const { runTransaction } = await import('firebase/firestore'); void runTransaction; });\n",
    },
    expect: 1,
  },
  {
    name: '14 prose mentioning import(...) in a comment does NOT trigger it',
    files: {
      ...EMU,
      'src/types/firebase/sample.ts':
        "/**\n * Timestamp is loaded with `import('firebase/firestore')` in the service.\n * See also `await import(\"firebase/firestore\")` there.\n */\nexport interface Sample { at: unknown }\n",
      'src/services/__tests__/Noisy.test.ts':
        "import { describe, it, expect } from 'vitest';\n// this test does not touch the sdk: import('firebase/firestore') is not here\n/* nor here: import('firebase/firestore') */\nit('x', () => expect(1).toBe(1));\n",
    },
    expect: 0,
  },
  {
    name: '15 a type-position import() reference is not a value load',
    files: {
      ...EMU,
      'src/services/Queryy.ts':
        "export type C = (import('firebase/firestore').QueryConstraint)[];\n",
      'src/services/__tests__/Typed.test.ts':
        "import { describe, it, expect } from 'vitest';\nimport type { C } from '../Queryy';\nit('x', () => { const v: C = []; expect(v).toEqual([]); });\n",
    },
    expect: 0,
  },
];

let failed = 0;
for (const c of cases) {
  const root = sandbox(c.files);
  try {
    const code = run(root);
    const ok = code === c.expect;
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}  (exit ${code}, expected ${c.expect})`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

console.log(
  failed === 0
    ? `\nall ${cases.length} guard scenarios behaved as specified`
    : `\n${failed} of ${cases.length} scenario(s) did not behave as specified`,
);
process.exit(failed === 0 ? 0 : 1);
