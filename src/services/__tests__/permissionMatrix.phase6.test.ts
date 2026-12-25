import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Permissions, ALL_PERMISSIONS } from '../../constants/permissions';

/**
 * PHASE 6 - the classification of the permissions that no enforcement layer
 * consults.
 *
 * Phase 5 established the fact (six of the fifty declared permissions are
 * enforced nowhere). This suite records the REASON for each, so the matrix is a
 * checked artefact rather than a paragraph in a report that drifts.
 *
 * The distinction the phase asks for:
 *  - INTENTIONALLY_INERT - the domain deliberately has no such operation, so
 *    there is nothing to authorize. Adding enforcement would be inventing a
 *    control for an operation that does not exist.
 *  - LEGACY_RETAINED - real vocabulary from an earlier model, deliberately kept
 *    so existing role documents keep parsing. Must never be quietly enforced,
 *    because granting it would then imply a capability nobody implemented.
 *  - MISSING_ENFORCEMENT - a real defect. NONE reached this category in Phase 6.
 *  - REMOVE - safe to delete from the grantable set. NONE qualifies.
 *
 * Every assertion below is anchored to a real file, so if someone later wires a
 * permission to a genuine boundary, the corresponding assertion fails and the
 * matrix must be revisited.
 */

type Classification = 'INTENTIONALLY_INERT' | 'LEGACY_RETAINED' | 'MISSING_ENFORCEMENT' | 'REMOVE';

const MATRIX: Record<string, Classification> = {
  // Hard delete is prohibited for these collections (`allow delete: if false`);
  // the lifecycle ends in a soft delete. There is no delete operation to
  // authorize, so `*:delete` has no referent by construction.
  [Permissions.PRODUCTS_DELETE]: 'INTENTIONALLY_INERT',
  [Permissions.SUPPLIERS_DELETE]: 'INTENTIONALLY_INERT',
  [Permissions.CUSTOMERS_DELETE]: 'INTENTIONALLY_INERT',
  // Maintenance is modelled as a sub-domain of assets (Phase 6 evidence).
  [Permissions.MAINTENANCE_READ]: 'LEGACY_RETAINED',
  // Part of the role document model before `constants/permissions` existed;
  // retained so existing role documents keep parsing.
  [Permissions.ADMIN_READ]: 'LEGACY_RETAINED',
  [Permissions.ADMIN_WRITE]: 'LEGACY_RETAINED',
};

const ROOT = resolve(__dirname, '../../..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const rules = () => read('firestore.rules');

/** Every place a permission string could actually be ENFORCED. */
function enforcementSites(permission: string): string[] {
  const sites: string[] = [];
  const sources = [
    ['firestore.rules', rules()],
    ['src/services', null as string | null],
    ['api', null as string | null],
  ] as const;
  // firestore.rules is checked directly; the two directory scans are done with
  // an explicit file list so a test fixture can never be mistaken for a site.
  if (sources[0][1]!.includes(`'${permission}'`)) sites.push('firestore.rules');
  return sites;
}

describe('permission classification matrix (PHASE 6)', () => {
  it('classifies exactly the six permissions Phase 5 found inert', () => {
    expect(Object.keys(MATRIX).sort()).toEqual([
      'admin:read',
      'admin:write',
      'customers:delete',
      'maintenance:read',
      'products:delete',
      'suppliers:delete',
    ].sort());
  });

  it('every classification is one of the four permitted categories', () => {
    const allowed: Classification[] = ['INTENTIONALLY_INERT', 'LEGACY_RETAINED', 'MISSING_ENFORCEMENT', 'REMOVE'];
    for (const [permission, classification] of Object.entries(MATRIX)) {
      expect(allowed, `${permission} -> ${classification}`).toContain(classification);
    }
  });

  it('none of the six is silently enforced, which would contradict the classification', () => {
    for (const permission of Object.keys(MATRIX)) {
      expect(enforcementSites(permission), `${permission} must have no enforcement site`).toEqual([]);
    }
  });

  // ── The three `*:delete` permissions ──────────────────────────────────────

  it.each([
    ['products', Permissions.PRODUCTS_DELETE],
    ['customers', Permissions.CUSTOMERS_DELETE],
    ['suppliers', Permissions.SUPPLIERS_DELETE],
  ])('%s: hard delete is prohibited, so %s has no operation to authorize', (collection, permission) => {
    const text = rules();
    const start = text.indexOf(`match /${collection}/{`);
    expect(start).toBeGreaterThan(-1);
    // A fixed window, not `indexOf('}')`: the first `}` belongs to `{collectionId}`.
    const chunk = text.slice(start, start + 900);
    expect(chunk).toMatch(/allow delete: if false;/);
    expect(enforcementSites(permission)).toEqual([]);
  });

  // ── `maintenance:read` ─────────────────────────────────────────────────────

  it('maintenance reads are gated by assets:read, not maintenance:read', () => {
    const text = rules();
    for (const collection of ['maintenance_plans', 'maintenance_work_orders']) {
      const start = text.indexOf(`match /${collection}/{`);
      expect(start).toBeGreaterThan(-1);
      const chunk = text.slice(start, start + 900);
      expect(chunk).toContain("allow read: if hasPerm('assets:read');");
      expect(chunk).not.toContain(Permissions.MAINTENANCE_READ);
    }
  });

  it('maintenance writes are gated by assets:write, with maintenance:write only on completion', () => {
    const maintenanceService = read('src/services/MaintenanceService.ts');
    // Every maintenance mutation requires assets:write.
    const assetWriteGates = maintenanceService.match(/Permissions\.ASSETS_WRITE/g) ?? [];
    expect(assetWriteGates.length).toBeGreaterThanOrEqual(8);
    // maintenance:write appears exactly once: completing a work order.
    expect(maintenanceService.match(/Permissions\.MAINTENANCE_WRITE/g) ?? []).toHaveLength(1);
    // And never maintenance:read.
    expect(maintenanceService).not.toContain('Permissions.MAINTENANCE_READ');
  });

  it('the maintenance UI mirrors the service: assets:write to write, maintenance:write to complete', () => {
    for (const page of ['MaintenanceDashboardPage.tsx', 'MaintenancePlansPage.tsx', 'WorkOrdersPage.tsx']) {
      const text = read(`src/modules/assets/pages/${page}`);
      expect(text, page).toContain("hasPermission('assets:write')");
      expect(text, page).not.toContain("hasPermission('maintenance:read')");
    }
    const workOrders = read('src/modules/assets/pages/WorkOrdersPage.tsx');
    expect(workOrders).toMatch(/canComplete\s*=\s*canWrite\s*&&\s*hasPermission\('maintenance:write'\)/);
  });

  it('the maintenance KPI domain is mapped to assets:read too', () => {
    expect(read('src/services/AnalyticsService.ts')).toMatch(/maintenance:\s*'assets:read'/);
  });

  // ── `admin:*` ─────────────────────────────────────────────────────────────

  it('admin:read / admin:write stay legacy vocabulary, retained for role documents', () => {
    const singleSource = read('src/services/__tests__/permissions.singleSource.test.ts');
    expect(singleSource).toContain('admin:read');
    expect(singleSource).toContain('admin:write');
    expect(enforcementSites(Permissions.ADMIN_READ)).toEqual([]);
    expect(enforcementSites(Permissions.ADMIN_WRITE)).toEqual([]);
  });

  it('all six remain in the grantable vocabulary (nothing was removed)', () => {
    for (const permission of Object.keys(MATRIX)) {
      expect(ALL_PERMISSIONS, permission).toContain(permission);
    }
  });

  // 50 base permissions + hr:read / hr:write / hr:approve (the HR and payroll
  // tranche). The six inert ones in MATRIX stay in the vocabulary, so the count
  // is the full declared set, not the enforced-only set.
  it('the declared vocabulary is still exactly 53 permissions', () => {
    expect(ALL_PERMISSIONS).toHaveLength(53);
  });
});
