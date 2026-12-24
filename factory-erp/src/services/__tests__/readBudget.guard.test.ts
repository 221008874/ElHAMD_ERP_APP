/**
 * The read-budget guard is only worth having if it FAILS when the code
 * regresses. This test runs scripts/check-read-budget.mjs for real, and then
 * re-runs it against temporary copies of the governed files containing the
 * pre-fix shapes to prove each rule bites.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GUARD = join(ROOT, 'scripts', 'check-read-budget.mjs');

function runGuard(cwd: string, root?: string): { code: number; out: string } {
  const args = [GUARD];
  if (root) args.push(root);
  try {
    const out = execFileSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
  }
}

describe('read-budget guard', () => {
  it('passes on the current tree', () => {
    const r = runGuard(ROOT);
    expect(r.out).toContain('read-budget check OK');
    expect(r.code).toBe(0);
  });

  describe('catches a reintroduced regression', () => {
    let sandbox: string;
    const governed = [
      'scripts/check-read-budget.mjs',
      'src/services/NotificationService.ts',
      'src/services/InventoryService.ts',
      'src/services/CommitmentReportService.ts',
      'src/services/SupplierScorecardService.ts',
      'src/services/SmartDefaultsService.ts',
      'src/services/DocumentChainService.ts',
      'src/hooks/useCostCenters.ts',
      'src/services/CostCenterService.ts',
      'src/services/MasterDataService.ts',
      'src/services/ProductsService.ts',
      'src/services/UsersService.ts',
      'src/services/referencePicker.ts',
      'src/modules/reports/pages/ReportsPage.tsx',
      'src/modules/documents/pages/DocumentsPage.tsx',
      'src/services/CategoriesService.ts',
      'src/modules/master-data/pages/ProductsPage.tsx',
    ];

    beforeEach(() => {
      sandbox = join(tmpdir(), `read-budget-${Date.now()}-${Math.random().toString(36).slice(2)}`);
      mkdirSync(sandbox, { recursive: true });
      for (const rel of governed) {
        const dest = join(sandbox, rel);
        mkdirSync(dirname(dest), { recursive: true });
        const src = join(ROOT, rel);
        if (existsSync(src)) {
          writeFileSync(dest, readFileSync(src, 'utf8').replace(/\r\n/g, '\n'));
        } else {
          writeFileSync(dest, '');
        }
      }
    });

    afterEach(() => {
      rmSync(sandbox, { recursive: true, force: true });
    });

    function expectViolation(rel: string, needle: RegExp) {
      const r = runGuard(sandbox, sandbox);
      expect(r.out).toMatch(needle);
      expect(r.code).toBe(1);
      void rel;
    }

    it('H4: an unbounded getAll() on the reports page fails the guard', () => {
      const rel = 'src/modules/reports/pages/ReportsPage.tsx';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        "queryFn: () => inventoryService.listStockLevels({ pageSize: PAGE_SIZE, cursor: cursors[page] })",
        'queryFn: () => inventoryService.stockLevels.getAll()',
      ));
      expectViolation(rel, /H4[\s\S]*unbounded full-collection read/);
    });

    it('H3: a mailbox read with no limit fails the guard', () => {
      const rel = 'src/services/NotificationService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8')
        .replace(
          `    return this.queryPaginated({
      constraints: [where('userId', '==', userId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: options.limitCount ?? NOTIFICATION_PAGE_SIZE,
      cursor: options.cursor,
    });`,
          `    return this.query({
      constraints: [where('userId', '==', userId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });`,
        ));
      expectViolation(rel, /H3[\s\S]*unpaginated query\(\) path/);
    });

    it('H6: re-introducing the N+1 product lookup fails the guard', () => {
      const rel = 'src/services/InventoryService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'limitCount: InventoryService.ABC_CLASS_FETCH_LIMIT,',
        'limitCount: InventoryService.ABC_CLASS_FETCH_LIMIT,\n      });\n      await products.getById(pid);\n      return this.query({',
      ));
      expectViolation(rel, /N\+1 product lookup/);
    });

    it('H7: a per-parent query inside a for-loop fails the guard', () => {
      const rel = 'src/services/CommitmentReportService.ts';
      const p = join(sandbox, rel);
      const src = readFileSync(p, 'utf8');
      writeFileSync(p, `${src}
async function bad(pos: string[]): Promise<number> {
  let n = 0;
  for (const po of pos) {
    const grs = await new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS).query({ constraints: [] });
    n += grs.length;
  }
  return n;
}
void bad;
`);
      expectViolation(rel, /awaited directly in a for-loop body/);
    });

    it('M8: unbatched per-notification writes fail the guard', () => {
      const rel = 'src/services/NotificationService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'const failures: string[] = [];',
        'const failures: string[] = [];\n    await Promise.all(unread.map((n) => this.update(n.id, { isRead: true } as Partial<Notification> & Record<string, unknown>)));',
      ));
      expectViolation(rel, /M8[\s\S]*one unbatched write per notification/);
    });

    it('M9: a pageSize of 200 in form defaults fails the guard', () => {
      const rel = 'src/services/SmartDefaultsService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace('useWarehouseList({ pageSize: 1,', 'useWarehouseList({ pageSize: 200,'));
      expectViolation(rel, /M9[\s\S]*must not download a page of reference rows/);
    });

    it('H5: a 500-row reference list on the documents page fails the guard', () => {
      const rel = 'src/modules/documents/pages/DocumentsPage.tsx';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace('pageSize: PICKER_PAGE_SIZE,', 'pageSize: 500,'));
      expectViolation(rel, /H5[\s\S]*unbounded-ish reference list/);
    });

    it('M10: an unbounded cost-centre dropdown read fails the guard', () => {
      const rel = 'src/services/CostCenterService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'const page = await this.queryPaginated({',
        'const all = await this.getAll(); void all; const page = await this.queryPaginated({',
      ));
      expectViolation(rel, /M10[\s\S]*unbounded full-collection read behind a dropdown/);
    });

    it('M10: an isActive equality in the cost-centre read fails the guard', () => {
      const rel = 'src/services/CostCenterService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'const constraints: QueryConstraint[] = [];',
        "const constraints: QueryConstraint[] = [where('isActive', '==', true)];",
      ));
      expectViolation(rel, /M10[\s\S]*cost_centers has NO deployed composite at all/);
    });

    it('M10: a deletedAt equality in the cost-centre read fails the guard', () => {
      const rel = 'src/services/CostCenterService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'const constraints: QueryConstraint[] = [];',
        "const constraints: QueryConstraint[] = [where('deletedAt', '==', null)];",
      ));
      expectViolation(rel, /M10[\s\S]*must stay on the single-field name query/);
    });

    it('M10: an uncapped cost-centre read fails the guard', () => {
      const rel = 'src/services/CostCenterService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'limitCount: referencePickerLimit(options.limit),',
        'limitCount: options.limit ?? 100000,',
      ));
      expectViolation(rel, /M10[\s\S]*capped whatever limit a caller passes/);
    });

    it('M11: a chain edge resolved by a whole-collection read fails the guard', () => {
      const rel = 'src/services/DocumentChainService.ts';
      const p = join(sandbox, rel);
      const src = readFileSync(p, 'utf8');
      writeFileSync(p, `${src}
async function scanAll(type: DocumentChainType): Promise<DocumentChainRecord[]> {
  return new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS[type]).getAll();
}
void scanAll;
`);
      expectViolation(rel, /M11[\s\S]*downloading a whole collection/);
    });

    it('M11b: a hook that re-declares the cost-centre query shape fails the guard', () => {
      const rel = 'src/hooks/useCostCenters.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        'queryFn: () => costCenterService.listForPicker({ search, limit: pageSize }),',
        "queryFn: () => costCenterService.query({ constraints: [where('isActive', '==', true)], orderByField: 'name' }),",
      ));
      expectViolation(rel, /M11b[\s\S]*must not re-declare the read shape/);
    });

    it('M12: an isActive equality in the master-data picker read fails the guard', () => {
      for (const rel of ['src/services/MasterDataService.ts', 'src/services/ProductsService.ts']) {
        const p = join(sandbox, rel);
        writeFileSync(p, readFileSync(p, 'utf8').replaceAll(
          "const constraints: QueryConstraint[] = [where('deletedAt', '==', null)];",
          "const constraints: QueryConstraint[] = [where('deletedAt', '==', null), where('isActive', '==', true)];",
        ));
        expectViolation(rel, /M12[\s\S]*so the whole dropdown comes back empty/);
      }
    });

    it('M12: dropping the deployed orderBy from the picker read fails the guard', () => {
      const rel = 'src/services/MasterDataService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replaceAll("orderByField: 'name',", ''));
      expectViolation(rel, /M12[\s\S]*must keep the orderBy the deployed/);
    });

    it('M12: removing the browser-side active filter fails the guard', () => {
      const rel = 'src/services/ProductsService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replaceAll(
        'isSelectableReference',
        'keepEverything',
      ));
      expectViolation(rel, /M12[\s\S]*must be dropped from the offered options in the browser/);
    });

    it('M12b: a second, private category picker pattern fails the guard', () => {
      const rel = 'src/services/CategoriesService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, `${readFileSync(p, 'utf8')}
  async listForPicker() {
    return this.query({ constraints: [where('deletedAt', '==', null)] });
  }
`);
      expectViolation(rel, /M12b[\s\S]*must reuse MasterDataService\.listForPicker/);
    });

    it('M14: a server-side isActive filter in the shared picker module fails the guard', () => {
      const rel = 'src/services/referencePicker.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        /const constraints: QueryConstraint\[\] =\s*\n?\s*shape === 'deletedAt\+name' \? \[where\('deletedAt', '==', null\)\] : \[\];/,
        "const constraints: QueryConstraint[] = [where('isActive', '==', true)];",
      ));
      expectViolation(rel, /M14[\s\S]*isActive is a browser-side drop, never a server filter/);
    });

    it('M15: an isActive equality in the employee picker fails the guard', () => {
      const rel = 'src/services/UsersService.ts';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8').replace(
        '    const page = await super.listActive({',
        "    if (!options?.includeInactive) return this.queryPaginated({ constraints: [where('isActive', '==', true)] });\n    const page = await super.listActive({",
      ));
      expectViolation(rel, /M15[\s\S]*every employee dropdown came back empty/);
    });


    it('M13: a fixed un-searchable category list on the product form fails the guard', () => {
      const rel = 'src/modules/master-data/pages/ProductsPage.tsx';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8')
        .replace('onSearchChange={setCategorySearch}', '')
        .replace('useCategoryOptions({ pageSize: CATEGORY_PICKER_MAX_LIMIT })', 'useCategoryList({ pageSize: 200 })'));
      expectViolation(rel, /M13[\s\S]*cannot offer a category that is not on it/);
    });

    it('M13: a category read failure rendered as an empty dropdown fails the guard', () => {
      const rel = 'src/modules/master-data/pages/ProductsPage.tsx';
      const p = join(sandbox, rel);
      writeFileSync(p, readFileSync(p, 'utf8')
        .replace('{categoryOptionsError && (', '{false && ('));
      expectViolation(rel, /M13[\s\S]*not rendered as an empty dropdown/);
    });
  });
});
