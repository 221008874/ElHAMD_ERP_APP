/**
 * Vitest `globalSetup` gate: refuse to start a test session that can perform
 * Firestore I/O, unless the operator has explicitly opted in.
 *
 * WHY THIS EXISTS
 * ---------------
 * `vitest.config.ts` splits the suite into a `unit` project and an `emulator`
 * project. Plain `npx vitest run` executes BOTH, and the emulator project talks to
 * a Firestore emulator. `SecurityRules.test.ts` additionally gates itself behind a
 * TCP probe of 127.0.0.1:8081, so whether it performs I/O depends on machine state
 * at run time. A static guard script in `audit/static/` cannot prevent that: it has
 * to be remembered, and nothing invokes it. `globalSetup` runs in the Vitest main
 * process BEFORE any test file is collected or executed, so throwing here is the
 * one place that genuinely executes before I/O can happen.
 *
 * WHAT IT ENFORCES
 * ----------------
 * 1. If the session would run any Firestore-executing test (the `emulator` project,
 *    or any file in the declared EMULATOR_TESTS list) and
 *    FACTORY_ERP_ALLOW_FIRESTORE_IO is not exactly '1', fail closed with an
 *    actionable message. Opt-in is explicit, never inferred.
 * 2. Run the shared static reachability analysis. If any `unit`-project test can
 *    reach `src/lib/firebase.ts` (which constructs a client at import time), fail
 *    closed. This keeps the "unit project is Firestore-free" property enforced by
 *    the normal test workflow rather than by remembering to run a script.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 * --------------------------------
 * It never probes the network. Nothing here opens a socket, checks whether an
 * emulator is listening, or contacts a Firebase project. The decision is derived
 * entirely from `vitest.config.ts` and the source tree, so it behaves identically
 * on a machine with no emulator, with one, and in CI.
 *
 * It also fails closed when it cannot determine the selected projects, rather than
 * defaulting to "probably fine".
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const OPT_IN = 'FACTORY_ERP_ALLOW_FIRESTORE_IO';
const ROOT = resolve(__dirname, '..', '..');

function loadCore() {
  // Non-literal specifier on purpose: this is a plain .mjs consumed from a
  // typechecked .ts file, and a literal import would make tsc try to resolve
  // types for a JavaScript module.
  const href = pathToFileURL(
    resolve(ROOT, 'audit', 'static', 'lib', 'firebase-reachability-core.mjs'),
  ).href;
  return import(/* @vite-ignore */ href);
}

/**
 * Determine which projects this session will run, WITHOUT probing anything.
 *
 * Vitest's `globalSetup` context does not reliably expose the filtered project
 * list, so the selection is derived from `process.argv`:
 *
 *   vitest run --project unit   -> ['unit']
 *   vitest run --project=a --project=b -> ['a', 'b']
 *   vitest run                  -> null  (meaning: ALL projects)
 *
 * `null` is the important case: no `--project` flag selects every project, which
 * includes the emulator one. That is precisely the "plain npx vitest run" case the
 * gate exists to catch.
 */
function selectedProjectNames(contextProjects: unknown): string[] | null {
  const argv = process.argv;
  const picked = new Set<string>();
  let sawFlag = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') {
      sawFlag = true;
      const v = argv[i + 1];
      if (v && !v.startsWith('-')) for (const p of v.split(',')) picked.add(p.trim());
    } else if (a.startsWith('--project=')) {
      sawFlag = true;
      for (const p of a.slice('--project='.length).split(',')) picked.add(p.trim());
    }
  }
  // The context is a secondary hint; union it in when it is populated.
  if (Array.isArray(contextProjects)) {
    for (const p of contextProjects) {
      if (p && typeof p === 'object' && 'name' in p) {
        const n = String((p as { name: unknown }).name);
        if (n) picked.add(n);
      }
    }
  }
  if (!sawFlag && picked.size === 0) return null; // no filter -> everything runs
  return [...picked];
}

/** Would `pattern` (possibly a vitest glob) match `name`? */
function patternMatches(pattern: string, name: string): boolean {
  if (pattern === name) return true;
  if (!/[*?[]/.test(pattern)) return false;
  const rx = new RegExp(
    `^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
  );
  return rx.test(name);
}

export async function setup(project?: { projects?: unknown }) {
  const core = await loadCore();

  const { scanReachability } = core as {
    scanReachability: (root: string) => {
      violations: Array<{ test: string; chain: string[] }>;
      unanalysable: Array<{ file: string; specifiers: string[] }>;
      emulatorTests: string[] | null;
      testFiles: number;
      cutByMock: number;
    };
  };

  const emulatorTests = core.readEmulatorTests(ROOT);
  if (emulatorTests === null) {
    throw new Error(
      '[firestore-io-gate] Could not parse EMULATOR_TESTS from vitest.config.ts. ' +
        'Refusing to start, because a Firestore-executing test may be selected and the gate cannot prove otherwise.',
    );
  }

  const optedIn = process.env[OPT_IN] === '1';

  // ── 1. refuse Firestore-executing sessions unless explicitly opted in ──────
  if (!optedIn) {
    const cfgText = readConfigText();
    // The emulator project's name is derived from the config, not hardcoded, so
    // renaming the project cannot silently re-enable I/O.
    const emulatorProjectName = extractProjectNameFor(cfgText, 'emulator');

    const selected = selectedProjectNames(project?.projects);
    // selected === null means no --project filter, so every project runs.
    const runsEmulator =
      selected === null
        ? emulatorProjectName !== null
        : emulatorProjectName !== null && selected.some((p) => patternMatches(p, emulatorProjectName));

    if (runsEmulator) {
      throw new Error(
        [
          `[firestore-io-gate] BLOCKED: this session would run the "${emulatorProjectName}" project, which`,
          `executes Firestore-backed security tests.`,
          ``,
          `  Firestore-executing tests in this repo:`,
          ...emulatorTests.map((t) => `    - ${t}`),
          ``,
          `  Run the Firestore-free suite instead:  npx vitest run --project unit`,
          `  Or deliberately allow Firestore I/O:  ${OPT_IN}=1 npx vitest run`,
          ``,
          `  (Firestore I/O performed: none - the gate stopped the session first.)`,
        ].join('\n'),
      );
    }
    if (selected === null) {
      throw new Error(
        [
          `[firestore-io-gate] BLOCKED: no --project filter was given, so all projects would run, and this`,
          `repo declares an emulator project. The gate cannot prove the session is Firestore-free.`,
          ``,
          `  Run the Firestore-free suite instead:  npx vitest run --project unit`,
          `  Or deliberately allow Firestore I/O:  ${OPT_IN}=1 npx vitest run`,
        ].join('\n'),
      );
    }
  }

  // ── 2. the unit project must be provably unable to construct a client ──────
  const r = scanReachability(ROOT);
  if (r.violations.length > 0) {
    throw new Error(
      [
        `[firestore-io-gate] BLOCKED: ${r.violations.length} unit test(s) can reach a module that constructs a`,
        `Firestore client at import time (src/lib/firebase.ts calls initializeApp() and`,
        `initializeFirestore() at module scope). Even though no test may currently issue a read`,
        `or write, the client is live and one assertion change away from I/O.`,
        ``,
        ...r.violations.slice(0, 20).map((v) => `  ${v.test}\n      ${v.chain.join(' -> ')}`),
        ``,
        `  Fix: add \`vi.mock('<path>/lib/firebase', () => ({ db: {}, auth: {}, default: {} }))\``,
        `  to the test, matching the pattern already used in sibling suites.`,
        `  Verify: node audit/static/firebase-reachability.mjs`,
      ].join('\n'),
    );
  }
  if (r.unanalysable.length > 0) {
    throw new Error(
      [
        `[firestore-io-gate] BLOCKED: ${r.unanalysable.length} unit test(s) dynamically import a client module`,
        `without mocking it, so this gate cannot prove they are Firestore-free.`,
        ``,
        ...r.unanalysable.map((f) => `  ${f.file}  ->  ${f.specifiers.join(', ')}`),
      ].join('\n'),
    );
  }

  if (!optedIn) {
    console.log(
      `[firestore-io-gate] OK  unit tests analysed=${r.testFiles}  client-reachable=0  ` +
        `cut by vi.mock=${r.cutByMock}  (Firestore I/O performed: none)`,
    );
  }
}

function readConfigText(): string {
  try {
    return readFileSync(resolve(ROOT, 'vitest.config.ts'), 'utf8');
  } catch {
    return '';
  }
}

/**
 * Find the project whose include list equals the EMULATOR_TESTS entries, so the
 * gate keys off the config's own structure rather than a hardcoded string.
 */
function extractProjectNameFor(cfgText: string, marker: string): string | null {
  if (!cfgText) return null;
  const re = /name:\s*'([^']+)'[\s\S]{0,400}?include:\s*EMULATOR_TESTS/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cfgText)) !== null) return m[1];
  const named = new RegExp(`name:\\s*'([^']*${marker}[^']*)'`, 'i').exec(cfgText);
  return named ? named[1] : null;
}
