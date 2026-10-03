/**
 * L1 — one permission vocabulary.
 *
 * `admin:read` / `admin:write` existed in the role document model and in the
 * Arabic label map but not in `constants/permissions`, the module that
 * `AuthorizationService` checks, so the runtime enforced a different list from
 * the one the admin screens and the role documents advertised. Both now derive
 * from the same constant.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Permissions, ALL_PERMISSIONS as ENFORCED_PERMISSIONS } from '../../constants/permissions';
import { ALL_PERMISSIONS, PERMISSION_KEYS } from '../../types/firebase/roles';
import { PERMISSION_LABELS } from '../../modules/admin/permissionLabels';

describe('permission vocabulary', () => {
  it('carries the administration keys that the role model advertised', () => {
    expect(Permissions.ADMIN_READ).toBe('admin:read');
    expect(Permissions.ADMIN_WRITE).toBe('admin:write');
  });

  it('grants exactly the enforced keys to the owner bootstrap role', () => {
    expect(new Set(ALL_PERMISSIONS)).toEqual(new Set(ENFORCED_PERMISSIONS));
    expect(ALL_PERMISSIONS.length).toBe(PERMISSION_KEYS.length);
  });

  it('keeps the enforced list free of duplicates', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it('has an Arabic label for every permission the system enforces', () => {
    const missing = ALL_PERMISSIONS.filter((p) => !PERMISSION_LABELS[p]);
    expect(missing).toEqual([]);
  });

  it('does not label permissions the system no longer enforces', () => {
    const extra = (Object.keys(PERMISSION_LABELS) as Array<keyof typeof PERMISSION_LABELS>)
      .filter((k) => !(ENFORCED_PERMISSIONS as string[]).includes(k));
    expect(extra).toEqual([]);
  });
});

/**
 * The seeded role documents must track `constants/permissions`.
 *
 * `firestore-seed/role-seed.json` is the canonical bootstrap referenced by
 * first-admin-setup.md, deployment-verification.md and go-live-checklist.md,
 * but nothing connected it to the enforced permission list, so it drifted:
 * `admin-role` was missing `quality:*`, `assets:*`, `maintenance:*` and
 * `admin:*` while describing itself as "all permissions granted". Every
 * permission gate in the app is claim-based, and only the `owner` role
 * short-circuits, so the consequence was that the entire Quality, Assets and
 * Maintenance modules were unreachable for every administrator on a freshly
 * seeded install — a dead feature, not a misconfiguration the UI could reveal.
 * These three assertions make the drift fail loudly instead.
 */
describe('seeded role documents', () => {
  const seed = JSON.parse(
    readFileSync(resolve(__dirname, '../../../firestore-seed/role-seed.json'), 'utf8'),
  ) as { roles: Record<string, { name: string; description: string; isSystem: boolean; permissions: string[] }> };

  const roles = Object.entries(seed.roles);
  const everyPermission = new Set<string>(ENFORCED_PERMISSIONS);

  it('parses and declares at least one role', () => {
    expect(roles.length).toBeGreaterThan(0);
  });

  it('grants only permissions the system actually enforces', () => {
    const bogus = roles.flatMap(([id, role]) =>
      role.permissions.filter((p) => !everyPermission.has(p)).map((p) => `${id}: ${p}`),
    );
    expect(bogus).toEqual([]);
  });

  it('gives admin-role every enforced permission, as its description claims', () => {
    const admin = seed.roles['admin-role'];
    expect(admin).toBeDefined();
    const missing = (ENFORCED_PERMISSIONS as string[]).filter((p) => !admin.permissions.includes(p));
    expect(missing).toEqual([]);
  });

  it('leaves every module reachable to at least one seeded role', () => {
    // A module with no seeded grant is a module no non-owner can open, because
    // only `owner` bypasses the permission check. Derived from the enforced
    // list so a new module's read permission is covered automatically.
    const readPermissions = (ENFORCED_PERMISSIONS as string[]).filter((p) => p.endsWith(':read'));
    const granted = new Set(roles.flatMap(([, role]) => role.permissions));
    const orphaned = readPermissions.filter((p) => !granted.has(p));
    expect(orphaned).toEqual([]);
  });

  it('derives the emulator admin role from the catalog instead of restating it', () => {
    // `scripts/seed-emulator.ts` used to carry a hand-copied permission array
    // that fell behind the catalog: when the HR tranche landed it was missing
    // hr:read / hr:write / hr:approve, so an emulator `admin` could not open the
    // HR screens even though the same account could in production. It now spreads
    // `ALL_PERMISSIONS`. This asserts the derivation is still there, so the drift
    // cannot be reintroduced by pasting the list back in.
    const source = readFileSync(resolve(__dirname, '../../../scripts/seed-emulator.ts'), 'utf8');
    expect(source).toContain("import { ALL_PERMISSIONS } from '../src/constants/permissions'");
    expect(source).toMatch(/id:\s*'admin'[\s\S]{0,400}permissions:\s*\[\.\.\.ALL_PERMISSIONS\]/);
  });

  it('gives the seeded admin role and the owner bypass the HR tranche', () => {
    // The user's requirement, stated once: the owner must be able to do the new
    // HR things, and so must a normal admin. `owner` is a claim bypass rather
    // than a seeded grant, so it is asserted where it is actually decided -
    // in AuthorizationService.test.ts and hrPermissions.rules.test.ts.
    const admin = seed.roles['admin-role'];
    for (const hr of [Permissions.HR_READ, Permissions.HR_WRITE, Permissions.HR_APPROVE]) {
      expect(admin.permissions, `admin-role is missing ${hr}`).toContain(hr);
      expect(ENFORCED_PERMISSIONS as string[]).toContain(hr);
    }
  });
});
