/**
 * The read-scope guard is only worth having if it FAILS when the thing it
 * exists to prevent happens. This suite runs `scripts/check-read-scopes.mjs`
 * for real against temporary copies of the tree, and asserts it rejects:
 *
 *   1. an exemption with no stated paginated alternative — the shape a ceiling
 *      takes when it is standing in for pagination;
 *   2. a large ceiling with no growth model — "N is big enough" is not a bound;
 *   3. an exemption on a transactional collection (NEVER_EXEMPT), which is the
 *      registry being used as a dumping ground;
 *   4. a registered scope nothing uses — the registry as a museum;
 *   5. a NEW unbounded read — the ratchet;
 *   6. a measured count that disagrees with the committed production
 *      measurement, i.e. a ceiling asserted against a number nobody checked.
 *
 * Why these six and not others: each one is a way the mechanism could be
 * defeated while still LOOKING disciplined — the registry full of entries, the
 * guard green. The invariant under test is the guard's behaviour, not the
 * current registry contents.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GUARD = join(ROOT, 'scripts', 'check-read-scopes.mjs');
const GUARD_TIMEOUT_MS = 120_000;

interface GuardResult {
  code: number;
  out: string;
}

function runGuardAt(root: string, extraArgs: string[] = []): GuardResult {
  const res = spawnSync(process.execPath, [join(root, 'scripts', 'check-read-scopes.mjs'), root, ...extraArgs], {
    encoding: 'utf8',
    timeout: GUARD_TIMEOUT_MS,
  });
  return { code: res.status ?? 1, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

function makeSandbox(): string {
  const sandbox = join(tmpdir(), `read-scope-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  for (const rel of ['scripts', 'src', 'audit']) {
    const from = join(ROOT, rel);
    if (!existsSync(from)) continue;
    // `audit/` is large and only one file in it matters.
    if (statSync(from).isDirectory()) {
      for (const entry of readdirSync(from)) {
        if (entry !== '.collection-cardinality.json' && entry.startsWith('.') && rel === 'audit') continue;
        if (entry === 'node_modules') continue;
        cpSync(join(from, entry), join(sandbox, rel, entry), { recursive: true });
      }
    } else {
      mkdirSync(dirname(join(sandbox, rel)), { recursive: true });
      cpSync(from, join(sandbox, rel));
    }
  }
  // The guard parses TypeScript with the `typescript` package. The sandbox has
  // no node_modules of its own, so the ESM resolver would fail before the guard
  // ran a single rule — which would make every assertion below vacuous. A
  // junction (directory symlink on Windows) gives the sandbox the same packages.
  symlinkSync(join(ROOT, 'node_modules'), join(sandbox, 'node_modules'), 'junction');
  return sandbox;
}
function registryPath(root: string): string {
  return join(root, 'src', 'services', 'readScopes.ts');
}

describe('read-scope guard', () => {
  let sandbox: string;

  beforeEach(() => {
    sandbox = makeSandbox();
  });

  afterEach(() => {
    rmSync(sandbox, { recursive: true, force: true });
  });

  it('passes on the current tree', () => {
    const r = runGuardAt(sandbox);
    expect(r.out).not.toContain('read-scope check FAILED');
    expect(r.code).toBe(0);
  }, GUARD_TIMEOUT_MS);

  it('FAILS an exemption that never says what the paginated alternative would be', () => {
    const p = registryPath(sandbox);
    const src = readFileSync(p, 'utf8');
    // Rename rather than delete: the object stays valid TypeScript, and the
    // registry entry is left WITHOUT the field — which is exactly the state the
    // rule exists to catch (a ceiling nobody argued for).
    const stripped = src.replaceAll('paginationAlternative:', 'paginationAlternativeOmitted:');
    expect(stripped).not.toBe(src);
    writeFileSync(p, stripped);
    const r = runGuardAt(sandbox);
    expect(r.code).toBe(1);
    expect(r.out).toContain('paginationAlternative');
  }, GUARD_TIMEOUT_MS);

  it('FAILS a large ceiling with no growth model', () => {
    const p = registryPath(sandbox);
    const src = readFileSync(p, 'utf8');
    const stripped = src.replaceAll('growthModel:', 'growthModelOmitted:');
    expect(stripped).not.toBe(src);
    writeFileSync(p, stripped);
    const r = runGuardAt(sandbox);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/growthModel is required/);
  }, GUARD_TIMEOUT_MS);

  it('FAILS an exemption on a transactional collection', () => {
    const p = registryPath(sandbox);
    const src = readFileSync(p, 'utf8');
    // Re-point the roles scope at journal_entries: the classic laundering move.
    writeFileSync(p, src.replace("collection: 'roles',", "collection: 'journal_entries',"));
    const r = runGuardAt(sandbox);
    expect(r.code).toBe(1);
    expect(r.out).toContain('NEVER_EXEMPT');
  }, GUARD_TIMEOUT_MS);

  it('FAILS a registered scope nothing uses', () => {
    const p = registryPath(sandbox);
    const src = readFileSync(p, 'utf8');
    const anchor = "'permission-index-keyed-by-role': {";
    expect(src).toContain(anchor);
    // Rename the key at both the declaration and its call site, so the scope is
    // registered but unreferenced — the museum case.
    writeFileSync(p, src.replaceAll("'permission-index-keyed-by-role'", "'permission-index-keyed-by-role-v2'"));
    const r = runGuardAt(sandbox);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/is registered but used nowhere|not in READ_SCOPE_REGISTRY/);
  }, GUARD_TIMEOUT_MS);

  it('FAILS a NEW unbounded read (the ratchet)', () => {
    const p = join(sandbox, 'src', 'services', 'FiscalPeriodService.ts');
    const src = readFileSync(p, 'utf8');
    const anchor = /return this\.query\(\{\s*orderByField: 'startDate',\s*orderDirection: 'asc',\s*\}\);/;
    expect(anchor.test(src)).toBe(true);
    // Same method, same unbounded shape: the ratchet is about the COUNT of
    // unbounded reads, so adding one more must fail even though nothing about
    // this particular read looks new.
    writeFileSync(
      p,
      `${src.replace(anchor, `return this.query({\n      orderByField: 'startDate',\n      orderDirection: 'asc',\n    });`)}\n`
      + '  async listAllPeriodsForTest(): Promise<FiscalPeriod[]> {\n'
      + "    return this.query({ orderByField: 'endDate', orderDirection: 'asc' });\n"
      + '  }\n',
    );
    const r = runGuardAt(sandbox);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/RATCHET BROKEN/);
  }, GUARD_TIMEOUT_MS);

  it('FAILS a measuredCount that disagrees with the committed production measurement', () => {
    const p = registryPath(sandbox);
    const src = readFileSync(p, 'utf8');
    // The measured count is asserted, not decorative: a number nobody checked
    // is not evidence for a ceiling.
    writeFileSync(p, src.replace('measuredCount: 43,', 'measuredCount: 41,'));
    const r = runGuardAt(sandbox);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/disagrees with the committed measurement/);
  }, GUARD_TIMEOUT_MS);
});
