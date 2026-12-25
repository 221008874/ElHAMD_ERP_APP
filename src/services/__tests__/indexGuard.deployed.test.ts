/**
 * The composite-index guard is only worth having if it FAILS when the code
 * regresses. This test runs scripts/check-indexes.mjs for real, and re-runs it
 * against a temporary copy of the tree where a master-data picker read has been
 * put back on a query shape that no deployed index serves.
 *
 * The production defect: every reference dropdown read
 * `where(deletedAt == null) + where(isActive == true) + orderBy(name)`, which
 * needs an `(isActive, deletedAt, name)` composite. `firestore.indexes.json`
 * declared it; the live project `elhamd-erp-b755a` never had it. The read failed
 * with FAILED_PRECONDITION and the dropdown rendered empty, while the source, the
 * index file and CI were all green. The guard therefore validates against
 * `scripts/deployed-indexes.snapshot.json`, not against the wish list.
 *
 * Since that deploy, every declared composite IS live, so a shape can no longer
 * be "the isActive family, which happens to be missing" by accident of history.
 * These tests therefore never hard-code which real shape is absent: they derive
 * a probe field that the deployed set provably does not contain, and assert the
 * guard bites on that. The invariant under test is the guard's behaviour, not a
 * number that moves every time the wish list is deployed.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GUARD = join(ROOT, 'scripts', 'check-indexes.mjs');
const SNAPSHOT = join(ROOT, 'scripts', 'deployed-indexes.snapshot.json');
const WISHLIST = join(ROOT, 'firestore.indexes.json');

const GUARD_TIMEOUT_MS = 180_000;

interface IndexShape {
  collectionGroup: string;
  fields: Array<{ fieldPath: string; order?: string }>;
}

const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as {
  project: string;
  capturedAt: string;
  refreshCommand: string;
  indexCount: number;
  indexes: IndexShape[];
};
const wishlist = JSON.parse(readFileSync(WISHLIST, 'utf8')) as { indexes: IndexShape[] };

const shapeKey = (fields: Array<{ fieldPath: string }>) =>
  fields.map((f) => f.fieldPath).filter((f) => f !== '__name__').join(',');

const keyOf = (index: IndexShape) => `${index.collectionGroup}(${shapeKey(index.fields)})`;

const deployedKeys = new Set(snapshot.indexes.map(keyOf));
const declaredKeys = wishlist.indexes.map(keyOf);
const declaredKeySet = new Set(declaredKeys);
const declaredButNotDeployed = declaredKeys.filter((k) => !deployedKeys.has(k)).sort();
const liveOnlyExtras = [...deployedKeys].filter((k) => !declaredKeySet.has(k)).sort();

/**
 * Composites that exist live but are deliberately not in the wish list. The
 * deployed set is allowed to be a superset; it is never allowed to be a subset.
 */
const DOCUMENTED_LIVE_ONLY_EXTRAS = ['documents(deletedAt,referenceType,referenceId,createdAt)'];

/**
 * A field path that provably appears in NO deployed composite, so a query shape
 * built on it can never be served. Derived rather than hard-coded so the
 * regression fixtures below stay gaps no matter what gets deployed later.
 */
const UNDEPLOYED_PROBE_FIELD = (() => {
  const used = new Set(snapshot.indexes.flatMap((i) => i.fields.map((f) => f.fieldPath)));
  let candidate = 'guardProbeField';
  let n = 0;
  while (used.has(candidate)) candidate = `guardProbeField${++n}`;
  return candidate;
})();

const quote = (fields: string[]) => fields.map((f) => `'${f}'`).join(', ');

/** The picker shape that broke production, plus the probe: 4 fields, so unserved. */
const PROBE_PICKER_FIELDS = ['isActive', 'deletedAt', UNDEPLOYED_PROBE_FIELD, 'name'];
const PROBE_PICKER_SHAPE = PROBE_PICKER_FIELDS.join(',');
/** A cost-centre picker shape that leaves the automatic single-field name query. */
const PROBE_COST_CENTER_FIELDS = ['isActive', UNDEPLOYED_PROBE_FIELD];
const PROBE_COST_CENTER_SHAPE = PROBE_COST_CENTER_FIELDS.join(',');
/** A deletedAt equality on the cost-centre picker, plus the probe. */
const PROBE_DELETED_AT_COST_CENTER_FIELDS = ['deletedAt', UNDEPLOYED_PROBE_FIELD];
const PROBE_DELETED_AT_COST_CENTER_SHAPE = PROBE_DELETED_AT_COST_CENTER_FIELDS.join(',');

interface GuardResult {
  code: number;
  out: string;
}

function runGuard(cwd: string, extraArgs: string[] = []): GuardResult {
  const res = spawnSync(process.execPath, [GUARD, ...extraArgs], {
    cwd,
    encoding: 'utf8',
    timeout: GUARD_TIMEOUT_MS,
  });
  return { code: res.status ?? 1, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

/**
 * Run the guard COPY that lives inside `root`, so a mutation of the sandbox's
 * guard (e.g. a governed picker shape) is actually exercised.
 */
function runGuardAt(root: string, extraArgs: string[] = []): GuardResult {
  const res = spawnSync(process.execPath, [join(root, 'scripts', 'check-indexes.mjs'), root, ...extraArgs], {
    encoding: 'utf8',
    timeout: GUARD_TIMEOUT_MS,
  });
  return { code: res.status ?? 1, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

/** Copy the whole guarded surface (src/services + src/hooks) plus the guard inputs. */
function makeSandbox(): string {
  const sandbox = join(tmpdir(), `index-guard-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  for (const rel of ['scripts', 'src', 'firestore.indexes.json', 'firestore.rules']) {
    const from = join(ROOT, rel);
    const to = join(sandbox, rel);
    if (!existsSync(from)) continue;
    if (statSync(from).isDirectory()) {
      for (const entry of readdirSync(from)) {
        if (entry === 'node_modules') continue;
        cpSync(join(from, entry), join(to, entry), { recursive: true });
      }
    } else {
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
    }
  }
  return sandbox;
}

describe('index guard', () => {
  it('passes on the current tree against the LIVE deployed index set', () => {
    const r = runGuard(ROOT);
    expect(r.code).toBe(0);
    expect(r.out).toContain('index check OK');
    expect(r.out).toContain('deployed-indexes.snapshot.json');
  }, GUARD_TIMEOUT_MS);

  it('still passes against the wish list (firestore.indexes.json)', () => {
    const r = runGuard(ROOT, ['--wishlist']);
    expect(r.out).toContain('index check OK');
    expect(r.out).toContain('WISH LIST');
    expect(r.code).toBe(0);
  }, GUARD_TIMEOUT_MS);

  it('reports no unserved shape on the current tree, deployed or wish list', () => {
    // The guard's core contract: zero gaps, exit 0. Asserted as an absence so it
    // holds whether the tree is validated against the deployed set or the wish
    // list, and so a future legitimate deploy debt surfaces as a named shape
    // rather than as a bare count mismatch.
    for (const args of [[], ['--wishlist']]) {
      const r = runGuard(ROOT, args);
      expect(r.out).not.toContain('index check FAILED');
      expect(r.code).toBe(0);
    }
  }, GUARD_TIMEOUT_MS);

  it('fails loudly when the deployed snapshot is missing, rather than silently trusting the wish list', () => {
    const sandbox = makeSandbox();
    try {
      rmSync(join(sandbox, 'scripts', 'deployed-indexes.snapshot.json'));
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toContain('deployed-indexes.snapshot.json is missing');
      expect(r.out).toContain('snapshot-deployed-indexes.mjs');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, GUARD_TIMEOUT_MS);

  describe('catches a reintroduced regression', () => {
    let sandbox: string;

    beforeEach(() => {
      sandbox = makeSandbox();
    });

    afterEach(() => {
      rmSync(sandbox, { recursive: true, force: true });
    });

    it('flags a picker shape the live project does not serve, on a master-data service', () => {
      // The static scan cannot see `MasterDataService` (abstract, no collection of
      // its own), which is exactly how the shape shipped. The governed-shape
      // registry in the guard is what has to catch it.
      const p = join(sandbox, 'scripts', 'check-indexes.mjs');
      const original = readFileSync(p, 'utf8');
      const anchor = "{ read: 'MasterDataService.listForPicker / listActive', collection: 'suppliers', fields: ['deletedAt', 'name'] },";
      expect(original).toContain(anchor);
      writeFileSync(
        p,
        original.replace(
          anchor,
          `{ read: 'MasterDataService.listForPicker / listActive', collection: 'suppliers', fields: [${quote(PROBE_PICKER_FIELDS)}] },`,
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toContain('suppliers');
      expect(r.out).toContain(PROBE_PICKER_SHAPE);
      expect(r.out).toContain('FAILED_PRECONDITION');
      expect(r.out).toContain('firebase deploy --only firestore:indexes');
    }, GUARD_TIMEOUT_MS);

    it('flags the same shape for every other master-data collection', () => {
      const p = join(sandbox, 'scripts', 'check-indexes.mjs');
      const original = readFileSync(p, 'utf8');
      expect(original).toContain("fields: ['deletedAt', 'name'] }");
      writeFileSync(p, original.replaceAll(
        "fields: ['deletedAt', 'name'] }",
        `fields: [${quote(PROBE_PICKER_FIELDS)}] }`,
      ));
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      for (const collection of ['categories', 'suppliers', 'customers', 'warehouses', 'locations', 'products']) {
        expect(r.out).toContain(collection);
      }
      expect(r.out).toContain(PROBE_PICKER_SHAPE);
    }, GUARD_TIMEOUT_MS);

    it('flags a cost-centre picker shape that leaves the automatic single-field name query', () => {
      const p = join(sandbox, 'scripts', 'check-indexes.mjs');
      const original = readFileSync(p, 'utf8');
      const anchor = "{ read: 'CostCenterService.listForPicker', collection: 'cost_centers', fields: ['name'] },";
      expect(original).toContain(anchor);
      writeFileSync(
        p,
        original.replace(anchor, `{ read: 'CostCenterService.listForPicker', collection: 'cost_centers', fields: [${quote(PROBE_COST_CENTER_FIELDS)}] },`),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(new RegExp(`cost_centers \\| ${PROBE_COST_CENTER_SHAPE}`));
    }, GUARD_TIMEOUT_MS);

    it('flags an isActive equality on the list read the reference pages use', () => {
      const p = join(sandbox, 'src/services/ProductsService.ts');
      const original = readFileSync(p, 'utf8');
      const anchor = /const constraints: QueryConstraint\[\] = \[where\('deletedAt', '==', null\)\];/;
      expect(anchor.test(original)).toBe(true);
      writeFileSync(
        p,
        original.replace(
          anchor,
          `const constraints: QueryConstraint[] = [where('deletedAt', '==', null), where('isActive', '==', true), where('${UNDEPLOYED_PROBE_FIELD}', '==', true)];`,
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/products \| [^\n]*isActive[^\n]* <= src\/services\/ProductsService\.ts#listByName/);
    }, GUARD_TIMEOUT_MS);

    it('flags a deletedAt equality added to the cost-centre picker, which no deployed composite serves', () => {
      const p = join(sandbox, 'src/services/CostCenterService.ts');
      const original = readFileSync(p, 'utf8');
      expect(original).toContain('const constraints: QueryConstraint[] = [];');
      writeFileSync(
        p,
        original.replace(
          'const constraints: QueryConstraint[] = [];',
          `const constraints: QueryConstraint[] = [where('deletedAt', '==', null), where('${UNDEPLOYED_PROBE_FIELD}', '==', true)];`,
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(new RegExp(`cost_centers \\| ${PROBE_DELETED_AT_COST_CENTER_SHAPE}`));
    }, GUARD_TIMEOUT_MS);

    it('flags the cost-centre isActive shape when the live project does not serve it', () => {
      const p = join(sandbox, 'src/services/CostCenterService.ts');
      const original = readFileSync(p, 'utf8');
      expect(original).toContain('const constraints: QueryConstraint[] = [];');
      writeFileSync(
        p,
        original.replace(
          'const constraints: QueryConstraint[] = [];',
          `const constraints: QueryConstraint[] = [where('isActive', '==', true), where('${UNDEPLOYED_PROBE_FIELD}', '==', true)];`,
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(new RegExp(`cost_centers \\| isActive,${UNDEPLOYED_PROBE_FIELD},name`));
    }, GUARD_TIMEOUT_MS);

    it('flags a composite the deployed project does not have even though the wish list does', () => {
      const p = join(sandbox, 'src/services/CostCenterService.ts');
      writeFileSync(
        p,
        readFileSync(p, 'utf8').replace(
          'const constraints: QueryConstraint[] = [];',
          "const constraints: QueryConstraint[] = [where('department', '==', 'x')];",
        ),
      );
      const deployed = runGuardAt(sandbox);
      expect(deployed.code).toBe(1);
      // `cost_centers(department, name)` is in neither the deployed set nor the wish list.
      expect(deployed.out).toMatch(/cost_centers \| department,name/);

      const wishlistRun = runGuardAt(sandbox, ['--wishlist']);
      expect(wishlistRun.code).toBe(1);
      expect(wishlistRun.out).toMatch(/cost_centers \| department,name/);
    }, GUARD_TIMEOUT_MS);

    it('flags a cross-service query the live project does not serve', () => {
      // 2026-10-03 production incident. `AccountingReportService.getVatSummary`
      // reads `customer_invoices` through an IMPORTED service singleton
      // (`customerInvoiceService.query({...})`). The enumerator could not
      // attribute a collection to that receiver, so it skipped the method with
      // `if (!m.collection) continue` — the shape shipped, the VAT report threw
      // FAILED_PRECONDITION in production, and the guard was green.
      const p = join(sandbox, 'src/services/AccountingReportService.ts');
      const original = readFileSync(p, 'utf8');
      const anchor = "where('status', 'in', ['posted', 'partially_paid', 'paid']),";
      expect(original).toContain(anchor);
      writeFileSync(
        p,
        original.replace(
          anchor,
          `${anchor}\n          where('${UNDEPLOYED_PROBE_FIELD}', '==', 'x'),`,
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toContain(UNDEPLOYED_PROBE_FIELD);
      expect(r.out).toMatch(/customer_invoices \| [^\n]* <= src\/services\/AccountingReportService\.ts#getVatSummary/);
    }, GUARD_TIMEOUT_MS);

    it('does not accept a DESC index for a range filter that has no explicit orderBy', () => {
      // `customer_invoices` deploys (customerId ASC, invoiceDate DESC) and, since
      // 2026-10-03, (status ASC, invoiceDate ASC).
      //   - `customerId ==` + `orderBy('invoiceDate','desc')` IS served (DESC index).
      //   - `customerId ==` + `invoiceDate >=` with NO orderBy is NOT: its implied
      //     ordering is (invoiceDate ASC, __name__ ASC) and Firestore asked for the
      //     ASC index by name in production. A wildcard for a range field's
      //     direction would let that shape back through.
      const p = join(sandbox, 'src/services/CustomerInvoiceService.ts');
      const original = readFileSync(p, 'utf8');
      const shape = /constraints: \[where\('customerId', '==', customerId\)\],\s*\r?\n\s*orderByField: 'invoiceDate',\s*\r?\n\s*orderDirection: 'desc',/;
      expect(shape.test(original)).toBe(true);

      // Positive control: the same two fields with an explicit DESC orderBy.
      writeFileSync(p, original);
      expect(runGuardAt(sandbox).code).toBe(0);

      // Now the range form, which no deployed composite serves.
      writeFileSync(
        p,
        original.replace(
          shape,
          "constraints: [where('customerId', '==', customerId), where('invoiceDate', '>=', Timestamp.fromDate(new Date()))],",
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/customer_invoices \| customerId,invoiceDate <= src\/services\/CustomerInvoiceService\.ts#getInvoicesByCustomer/);
    }, GUARD_TIMEOUT_MS);

    it('warns instead of failing for a known shape that still needs a deploy', () => {
      // The live set caught up with the wish list, so there is no real deploy
      // debt left to observe. Register the probe shape in the sandbox's
      // NEEDS_DEPLOY map to prove the warning channel still bites: loud, on
      // stderr, and still exit 0.
      const p = join(sandbox, 'src/services/ProductsService.ts');
      const original = readFileSync(p, 'utf8');
      const anchor = /const constraints: QueryConstraint\[\] = \[where\('deletedAt', '==', null\)\];/;
      expect(anchor.test(original)).toBe(true);
      writeFileSync(
        p,
        original.replace(
          anchor,
          `const constraints: QueryConstraint[] = [where('deletedAt', '==', null), where('isActive', '==', true), where('${UNDEPLOYED_PROBE_FIELD}', '==', true)];`,
        ),
      );
      const g = join(sandbox, 'scripts', 'check-indexes.mjs');
      const guardSrc = readFileSync(g, 'utf8');
      expect(guardSrc).toContain('const NEEDS_DEPLOY = {');
      writeFileSync(
        g,
        guardSrc.replace(
          'const NEEDS_DEPLOY = {',
          `const NEEDS_DEPLOY = {\n  'src/services/ProductsService.ts#listByName': 'probe fixture, not a real shape',`,
        ),
      );
      const r = runGuardAt(sandbox);
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/NEEDS-DEPLOY/);
      expect(r.out).toContain('products');
      expect(r.out).toContain('firebase deploy --only firestore:indexes');
    }, GUARD_TIMEOUT_MS);
  });
});

describe('deployed snapshot agrees with the wish list', () => {
  it('deploys every composite the wish list declares', () => {
    expect(declaredKeys.length).toBeGreaterThan(0);
    expect(declaredButNotDeployed).toEqual([]);
  });

  it('counts exactly what the snapshot says it captured', () => {
    expect(snapshot.indexCount).toBe(snapshot.indexes.length);
  });

  it('has no duplicate composite beyond Firestore reverse-scan direction pairs', () => {
    // Firestore stores the reverse-scan variant of a range composite as its own
    // index, so one shape may legitimately appear twice. A third copy of a shape
    // (or a pair that is not a pure direction flip) would mean a drifted capture.
    const variants = new Map<string, string[]>();
    for (const i of snapshot.indexes) {
      const k = keyOf(i);
      variants.set(k, [...(variants.get(k) ?? []), i.fields.map((f) => `${f.fieldPath}:${f.order ?? 'ASC'}`).join(' ')]);
    }
    for (const [k, shapes] of variants) {
      if (shapes.length === 1) continue;
      expect(shapes.length, `${k} appears ${shapes.length} times in the deployed snapshot`).toBe(2);
      expect(new Set(shapes).size, `${k} is not a direction pair`).toBe(2);
    }
  });

  it('only carries live-only extras that are documented', () => {
    for (const extra of liveOnlyExtras) {
      expect(DOCUMENTED_LIVE_ONLY_EXTRAS, `undeclared live composite: ${extra}`).toContain(extra);
    }
  });

  it('deployed set is a superset of the wish list, never a subset', () => {
    for (const k of declaredKeys) {
      expect(deployedKeys.has(k), `${k} is declared but not deployed`).toBe(true);
    }
  });

  it('does deploy the (deletedAt, name) family every master-data picker now reads', () => {
    for (const collection of ['categories', 'suppliers', 'customers', 'warehouses', 'locations', 'products']) {
      expect(deployedKeys.has(`${collection}(deletedAt,name)`)).toBe(true);
    }
    expect(deployedKeys.has('users(deletedAt,displayName)')).toBe(true);
  });

  it('deploys the (isActive, deletedAt, name) family it used to lack, including cost_centers', () => {
    for (const collection of ['categories', 'suppliers', 'customers', 'warehouses', 'locations', 'products']) {
      expect(deployedKeys.has(`${collection}(isActive,deletedAt,name)`)).toBe(true);
    }
    expect(deployedKeys.has('cost_centers(isActive,name)')).toBe(true);
  });
});
