/**
 * Regression: `readEmulatorTests` must not read a comment's apostrophe as a
 * test path.
 *
 * The extractor matched every `'...'` pair inside the EMULATOR_TESTS array, so
 * an explanatory comment containing an apostrophe ("the seeder's guard") was
 * captured as a path. The real entry then paired with the comment fragment, the
 * registered emulator suite stopped being recognised as an emulator test, and
 * the Firestore I/O gate failed runs it was supposed to allow — a failure that
 * looks like a permissions problem and is not one.
 *
 * Run: node audit/static/read-emulator-tests.test.mjs
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// A bare absolute path is not a valid dynamic-import specifier on Windows.
const { readEmulatorTests } = await import(pathToFileURL(resolve(HERE, 'lib/firebase-reachability-core.mjs')).href);

let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        expected ${JSON.stringify(expected)}\n        actual   ${JSON.stringify(actual)}`}`);
}

function sandbox(configBody) {
  const root = mkdtempSync(join(tmpdir(), 'emu-tests-'));
  try {
    writeFileSync(join(root, 'vitest.config.ts'), configBody);
    return readEmulatorTests(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const WRAPPER = (body) => `import { defineConfig } from 'vitest/config';\nconst EMULATOR_TESTS = [\n${body}\n];\nexport default defineConfig({});\n`;

check(
  'a plain list is read verbatim',
  sandbox(WRAPPER(`  'src/services/__tests__/Emu.test.ts',\n  'src/services/__tests__/Other.rules.test.ts',`)),
  ['src/services/__tests__/Emu.test.ts', 'src/services/__tests__/Other.rules.test.ts'],
);

check(
  "an apostrophe in a line comment is NOT read as a path",
  sandbox(WRAPPER(`  // the seeder's guard must stay untouched\n  'src/services/__tests__/Emu.test.ts',`)),
  ['src/services/__tests__/Emu.test.ts'],
);

check(
  'a block comment between entries is ignored',
  sandbox(WRAPPER(`  /* also guards 'src/nope.ts' */\n  'src/services/__tests__/Emu.test.ts',`)),
  ['src/services/__tests__/Emu.test.ts'],
);

check(
  'comments do not reorder or drop real entries',
  sandbox(WRAPPER(`  // don't confuse this one\n  'src/a.test.ts',\n  /* nor this 'src/b.ts' */\n  'src/c.test.ts',`)),
  ['src/a.test.ts', 'src/c.test.ts'],
);

console.log(
  failed === 0
    ? '\nall readEmulatorTests scenarios behaved as specified'
    : `\n${failed} scenario(s) did not behave as specified`,
);
process.exit(failed === 0 ? 0 : 1);