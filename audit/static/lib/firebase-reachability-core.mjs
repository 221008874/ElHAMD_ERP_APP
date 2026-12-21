/**
 * Core static analysis: can a unit test reach a Firestore client?
 *
 * ZERO Firestore I/O. Pure source analysis. No network, no emulator, no
 * filesystem beyond reading source text.
 *
 * Exported so BOTH the CLI (`../../firebase-reachability.mjs`) and the vitest
 * `globalSetup` gate (`src/tests/firestore-io-gate.globalSetup.ts`) run the exact
 * same analysis. Two implementations would drift, and the gate is the one that
 * actually protects the test workflow.
 *
 * The property being proved
 * -------------------------
 * `src/lib/firebase.ts` calls `initializeApp()`, `getAuth()` and
 * `initializeFirestore()` at MODULE TOP LEVEL. Importing it constructs a live
 * client. A direct-import-only check is blind to the dominant real case, because
 * a test that imports a *service* pulls `lib/firebase` in transitively:
 *
 *   test -> SomePage.tsx -> src/stores/authStore.ts -> src/lib/firebase.ts
 *
 * So reachability is what matters, not direct import.
 *
 * Mocking is modelled correctly, which is subtle in three ways:
 *   - a mock replaces a MODULE, so the edge to cut is the one pointing AT it.
 *     A test in `src/services/__tests__/` writes `vi.mock('../../lib/firebase')`
 *     while the service writes `from '../lib/firebase'`; both resolve to the same
 *     file. Comparing specifier strings misses it entirely.
 *   - `vi.mock('firebase/firestore')` also intercepts a later
 *     `await import('firebase/firestore')` in the same file, because the mock is
 *     registered for that module id. The repo's in-memory Firestore harness
 *     depends on exactly this.
 *   - `vi.unmock` opts OUT of a mock and is deliberately not counted.
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join, relative, dirname as pathDirname, extname } from 'node:path';

const CLIENT_BOOTSTRAP = new Set(['src/lib/firebase.ts']);

const PURE_FS_VALUES = new Set([
  'Timestamp', 'FieldPath', 'FieldValue', 'deleteField', 'serverTimestamp',
  'writeBatch', 'collectionGroup', 'getCountFromServer', 'setLogLevel',
  'disableNetwork', 'enableNetwork',
]);

const IMPORT_RE =
  /import\s+(?:type\s+)?(?:\{([^}]*)\}|(\*\s+as\s+\w+)|(\w+))\s*from\s*['"]([^'"]+)['"]/g;
// Only VALUE-position dynamic imports. `const x: (import('m').T)[] = []` is a type
// reference, not a runtime load, and treating it as one produces a dozen false
// positives in src/types/firebase/*.ts alone.
const DYNAMIC_RE =
  /(?:\bawait\s+|\breturn\s+|\byield\s+|\|\|\s*|\?\?\s*|=\s*)import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const EXPORT_FROM_RE = /export\s+(?:type\s+)?(?:\*|\{[^}]*\})\s*from\s*['"]([^'"]+)['"]/g;
const MOCK_PKG_RE = /vi\.(mock|doMock)\s*\(\s*['"]([^'"]+)['"]/g;
const MOCK_RESOLVED_RE = /vi\.(mock|doMock)\s*\(\s*['"](\.[^'"]*)['"]/g;
const IMPORT_ACTUAL_RE = /vi\.importActual\s*\(/;
const STUB_GLOBAL_RE = /vi\.stubGlobal\s*\(\s*['"]([^'"]+)['"]/g;

const EXT_TRY = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'];

/**
 * Strip comments. Without this the scan reports nonsense: `src/types/firebase/boms.ts`
 * "dynamically imports firebase/firestore" three times purely because its JSDoc
 * writes `import('firebase/firestore')` in prose. A guard that cries wolf gets
 * ignored, so prose must not be able to trigger it. String literals are preserved.
 */
export function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += c;
      i++;
      while (i < n) {
        if (src[i] === '\\') {
          out += src[i] + (src[i + 1] ?? '');
          i += 2;
          continue;
        }
        out += src[i];
        if (src[i] === q) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function isClientModule(spec) {
  return /^firebase(\/|$)/.test(spec) || /\/lib\/firebase$/.test(spec);
}

function walk(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === 'dist') continue;
    const p = join(dir, e);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(p, acc);
    else if (['.ts', '.tsx'].includes(extname(e))) acc.push(p);
  }
  return acc;
}

/**
 * Read EMULATOR_TESTS out of vitest.config.ts. Returns null if unparseable.
 *
 * Only line comments are stripped before the entries are read. The previous
 * extraction matched every `'...'` pair in the array body, so an APOSTROPHE in a
 * comment ("the seeder's guard") was captured as if it were a test path. That
 * silently corrupted the list: the real entry was paired with the comment's
 * fragment, the registered emulator suite stopped being recognised as one, and
 * the Firestore I/O gate then failed a run it should have allowed.
 *
 * Stripping comments keeps an explanatory comment in the config from silently
 * changing which tests are treated as emulator tests. Block comments are
 * removed too; a quote inside one is not a test path either.
 */
export function readEmulatorTests(root) {
  let cfg;
  try {
    cfg = readFileSync(resolve(root, 'vitest.config.ts'), 'utf8');
  } catch {
    return null;
  }
  const m = cfg.match(/const EMULATOR_TESTS\s*=\s*\[([\s\S]*?)\]/);
  if (!m) return null;
  const body = m[1]
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  return [...body.matchAll(/'([^']+)'/g)].map((x) => x[1].replace(/\\/g, '/').replace(/^\.\//, ''));
}

/**
 * Direct client-reaching imports in a file.
 *
 * Reachability analysis alone is NOT sufficient. A test can bypass
 * `src/lib/firebase.ts` entirely and call the SDK itself:
 *
 *   import { getFirestore, doc } from 'firebase/firestore';
 *
 * so a direct check is kept alongside the transitive one. The two are
 * complementary: reachability catches the dominant case (importing a service),
 * this catches the test that talks to the SDK on its own.
 *
 * `firebase/firestore` also exports connection-free values (Timestamp and
 * friends) which are safe in an offline test; everything else is treated as
 * client-reaching so the check fails closed.
 */
function directClientImports(src) {
  const out = [];
  for (const m of src.matchAll(IMPORT_RE)) {
    const spec = m[4];
    if (!isClientModule(spec)) continue;
    if (m[2]) {
      // namespace import
      out.push(`${spec} (namespace)`);
      continue;
    }
    if (m[3]) {
      out.push(`${spec} (default)`);
      continue;
    }
    for (const raw of (m[1] ?? '').split(',')) {
      const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      if (/firebase\/firestore$/.test(spec) && PURE_FS_VALUES.has(name)) continue;
      out.push(`${spec}:${name}`);
    }
  }
  return out;
}

/**
 * @param {string} root repository root
 * @returns {{violations: Array, unanalysable: Array, deferred: Array, testFiles: number,
 *            emulatorTests: string[]|null, cutByMock: number}}
 */
export function scanReachability(root) {
  const ROOT = resolve(root);
  const srcDir = resolve(ROOT, 'src');
  const files = walk(srcDir);
  const relOf = (abs) => relative(ROOT, abs).replace(/\\/g, '/');
  const absOf = (rel) => resolve(ROOT, rel);

  function resolveSpecifier(fromRel, spec) {
    if (!spec.startsWith('.')) return null;
    const base = resolve(pathDirname(absOf(fromRel)), spec);
    for (const ext of EXT_TRY) {
      const c = base + ext;
      if (existsSync(c) && statSync(c).isFile()) return relOf(c);
    }
    for (const ext of EXT_TRY.slice(1)) {
      const c = resolve(base, `index${ext}`);
      if (existsSync(c) && statSync(c).isFile()) return relOf(c);
    }
    return null;
  }

  const code = new Map();
  const codeOf = (rel) => {
    if (!code.has(rel)) code.set(rel, stripComments(readFileSync(absOf(rel), 'utf8')));
    return code.get(rel);
  };

  const graph = new Map();
  const deferred = new Map();
  const testUnanalysable = new Map();

  for (const abs of files) {
    const rel = relOf(abs);
    const src = codeOf(rel);
    const isTest = /\.test\.tsx?$/.test(rel);
    const edges = new Set();
    const lazy = [];
    const dyn = [];

    const mockedPackages = new Set();
    for (const m of src.matchAll(MOCK_PKG_RE)) if (!m[2].startsWith('.')) mockedPackages.add(m[2]);

    const consume = (specRe, dynamic) => {
      for (const m of src.matchAll(specRe)) {
        const spec = dynamic ? m[1] : m[4];
        if (!spec) continue;
        if (dynamic && !spec.startsWith('.')) {
          if (isClientModule(spec)) {
            const mocked = mockedPackages.has(spec);
            if (isTest) dyn.push({ spec, mocked });
            else if (!mocked) lazy.push(spec);
          }
          continue;
        }
        const r = resolveSpecifier(rel, spec);
        if (r) edges.add(r);
      }
    };
    consume(IMPORT_RE, false);
    consume(EXPORT_FROM_RE, true);
    consume(DYNAMIC_RE, true);

    graph.set(rel, edges);
    if (dyn.length) {
      const hard = dyn.filter((d) => !d.mocked).map((d) => d.spec);
      if (hard.length) testUnanalysable.set(rel, hard);
    }
    if (lazy.length) deferred.set(rel, [...new Set(lazy)]);
  }

  function findChain(start) {
    const seen = new Set([start]);
    const queue = [[start]];
    while (queue.length) {
      const chain = queue.shift();
      const tail = chain[chain.length - 1];
      if (CLIENT_BOOTSTRAP.has(tail) && chain.length > 1) return chain;
      for (const next of graph.get(tail) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        if (CLIENT_BOOTSTRAP.has(next)) return [...chain, next];
        queue.push([...chain, next]);
      }
    }
    return null;
  }

  const emulatorTests = readEmulatorTests(ROOT);
  const testFiles = files.filter((f) => /\.test\.tsx?$/.test(f)).map(relOf);
  const violations = [];
  let cutByMock = 0;

  for (const rel of testFiles) {
    if (emulatorTests && emulatorTests.includes(rel)) continue;

    const src = codeOf(rel);
    const mocks = new Set();
    for (const m of src.matchAll(MOCK_RESOLVED_RE)) {
      const r = resolveSpecifier(rel, m[2]);
      if (r) mocks.add(r);
    }
    const mockedPackages = new Set();
    for (const m of src.matchAll(MOCK_PKG_RE)) mockedPackages.add(m[2]);
    const stubs = [...src.matchAll(STUB_GLOBAL_RE)].map((m) => m[1]);
    const bypasses = [];
    if (IMPORT_ACTUAL_RE.test(src)) bypasses.push('uses vi.importActual()');
    if (stubs.length) bypasses.push(`stubs globals: ${stubs.join(', ')}`);

    // ── 1. direct client-reaching imports ───────────────────────────────────
    const direct = directClientImports(src);
    const unmockedDirect = direct.filter((d) => {
      const spec = d.split(':')[0].replace(/ \(.*$/, '');
      if (mocks.has(spec)) return false;
      if (mockedPackages.has(spec)) return false;
      // a resolved mock of the same module
      const r = resolveSpecifier(rel, spec.startsWith('.') ? spec : '');
      if (r && mocks.has(r)) return false;
      return true;
    });
    if (unmockedDirect.length > 0) {
      violations.push({
        test: rel,
        chain: [`${rel} (direct import)`, ...unmockedDirect],
        bypasses,
      });
      continue;
    }

    // ── 2. transitive reachability to a client-constructing module ───────────
    const chain = findChain(rel);
    if (!chain) continue;

    const hops = chain.slice(0, -1).map((f, i) => ({
      to: chain[i + 1],
      // A mock replaces a MODULE, so the edge to cut is the one pointing AT it.
      mocked: mocks.has(chain[i + 1]),
    }));
    const firstMocked = hops.findIndex((h) => h.mocked);
    if (firstMocked >= 0) {
      cutByMock++;
      continue;
    }
    violations.push({ test: rel, chain, bypasses });
  }

  return {
    violations,
    unanalysable: [...testUnanalysable.entries()].map(([f, s]) => ({ file: f, specifiers: s })),
    deferred: [...deferred.entries()].map(([f, s]) => ({ file: f, specifiers: s })),
    testFiles: testFiles.length,
    sourceFiles: files.length,
    emulatorTests,
    cutByMock,
  };
}
