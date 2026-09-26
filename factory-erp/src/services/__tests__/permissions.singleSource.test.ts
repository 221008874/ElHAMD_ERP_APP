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
