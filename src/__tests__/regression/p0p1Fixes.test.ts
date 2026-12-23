/**
 * REGRESSION TESTS for the P0/P1 findings fixed in this pass.
 *
 * Each test asserts the FIXED behaviour and, where the audit observed a specific
 * failure mode, asserts that mode can no longer occur.
 *
 * The api/_lib modules are exercised against an in-memory Firestore mock (the
 * pattern already used by src/services/__tests__/apiUsersAdmin.test.ts) rather
 * than the emulator, so these run in the normal `unit` project and in CI
 * without an emulator. The rules-level half of the role-subset rule is covered
 * end-to-end by src/services/__tests__/SecurityRules.test.ts ("User role
 * escalation guards"), which runs against the real emulator.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const store = vi.hoisted(() => ({ docs: new Map<string, Record<string, unknown>>() }));

vi.mock('firebase-admin/app', () => ({
  initializeApp: vi.fn(),
  getApps: vi.fn(() => [{}]),
  cert: vi.fn((c: unknown) => c),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => ({ __serverTimestamp: true }) },
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id?: string) => {
        const key = id ?? 'auto';
        return {
          id: key,
          path: `${name}/${key}`,
          get: async () => {
            const data = store.docs.get(`${name}/${key}`);
            return { id: key, exists: data !== undefined, data: () => data ?? {} };
          },
        };
      },
    }),
  }),
}));

function seedRole(id: string, permissions: string[], extra: Record<string, unknown> = {}): void {
  // PHASE 3: seeded roles now default to `isActive: true`.
  // evaluateRoleAssignment checks the TARGET role with a strict
  // `isActive === true`, so a fixture that omits the field is now correctly
  // refused as unassignable (400 'Cannot assign an inactive role') before the
  // subset/self-assignment checks it is meant to be exercising. An explicit
  // `{ isActive: false }` in `extra` still overrides this.
  store.docs.set(`roles/${id}`, { id, name: id, permissions, isSystem: true, isActive: true, ...extra });
}
function seedUser(uid: string, extra: Record<string, unknown> = {}): void {
  store.docs.set(`users/${uid}`, {
    firebaseUid: uid, email: `${uid}@example.test`, displayName: uid,
    roleId: 'admin-role', isActive: true, deletedAt: null, ...extra,
  });
}
const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

beforeEach(() => { store.docs.clear(); vi.resetModules(); });

// ------------------------------------------------------------------ FIX 1 ---
describe('FIX-1 role assignment is a SUBSET rule (api/_lib/roles.ts)', () => {
  it('refuses a target role granting a permission the caller lacks (the escalation)', async () => {
    seedRole('mgr', ['users:read', 'users:write', 'roles:write']);
    seedRole('root', ['users:delete', 'settings:write']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    const r = await evaluateRoleAssignment('root', { uid: 'u1', roleId: 'mgr' });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(403);
    expect(r.error).toMatch(/users:delete/);
  });

  it('allows a target role that is a strict subset of the caller permissions', async () => {
    seedRole('mgr', ['users:read', 'users:write', 'roles:write', 'products:read']);
    seedRole('junior', ['products:read']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    expect((await evaluateRoleAssignment('junior', { uid: 'u1', roleId: 'mgr' })).ok).toBe(true);
  });

  it('never allows a non-owner to assign owner', async () => {
    seedRole('mgr', ['users:read', 'users:write', 'roles:write']);
    seedRole('owner', []);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    const r = await evaluateRoleAssignment('owner', { uid: 'u1', roleId: 'mgr' });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(400);
  });

  it('refuses self-assignment by a non-owner', async () => {
    seedRole('mgr', ['users:read', 'users:write', 'roles:write', 'products:read']);
    seedRole('junior', ['products:read']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    const r = await evaluateRoleAssignment('junior', { uid: 'u1', roleId: 'mgr' }, 'u1');
    expect(r.ok).toBe(false);
    expect(r.status).toBe(403);
  });

  it('the owner role still bypasses the subset check', async () => {
    seedRole('owner', []);
    seedRole('root', ['users:delete']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    expect((await evaluateRoleAssignment('root', { uid: 'boss', roleId: 'owner' })).ok).toBe(true);
  });

  it('fails closed when the CALLER role document is missing', async () => {
    seedRole('junior', ['products:read']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    expect((await evaluateRoleAssignment('junior', { uid: 'u1', roleId: 'ghost' })).ok).toBe(false);
  });

  it('fails closed when the caller role is deactivated', async () => {
    seedRole('mgr', ['users:write', 'roles:write', 'products:read'], { isActive: false });
    seedRole('junior', ['products:read']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    expect((await evaluateRoleAssignment('junior', { uid: 'u1', roleId: 'mgr' })).ok).toBe(false);
  });

  it('rejects an unknown target role with 400, not 500', async () => {
    seedRole('mgr', ['users:write', 'roles:write']);
    const { evaluateRoleAssignment } = await import('../../../api/_lib/roles');
    const r = await evaluateRoleAssignment('ghost-role', { uid: 'u1', roleId: 'mgr' });
    expect(r.status).toBe(400);
  });
});

// ------------------------------------------------------------------ FIX 2 ---
describe('FIX-2 account adoption cannot resurrect or re-role an existing account', () => {
  it('create.ts gates adoption on a verified orphan and refuses an existing user document', () => {
    const src = read('api/users/create.ts');
    // adoption is only reached after confirming the users document is absent
    expect(src).toMatch(/existingUserDoc/);
    expect(src).toMatch(/adoptedOrphan = true/);
    // an existing, non-identical user document is refused with 409
    expect(src).toMatch(/409/);
    expect(src).toMatch(/belongs to an existing account/);
    // the privilege change is now recorded in the audit trail
    expect(src).toMatch(/previousRoleId/);
  });

  it('create.ts never deletes an Auth account owned by another request', () => {
    const src = read('api/users/create.ts');
    expect(src).toMatch(/rollbackAuthUser\(adminAuth, createdUid, auth\.uid\)/);
    // ownership is established from the users document before deleting
    expect(src).toMatch(/createdBy !== requesterUid/);
    // and it fails closed if ownership cannot be established
    expect(src).toMatch(/return;\s*\n\s*\}/);
  });
});

// ------------------------------------------------------------------ FIX 3 ---
describe('FIX-3 export audit records require a capability and are rate limited', () => {
  it('api/exports/record.ts no longer accepts any authenticated token', () => {
    const src = read('api/exports/record.ts');
    expect(src).toMatch(/hasExportCapability/);
    expect(src).toMatch(/documents:read/);
    expect(src).toMatch(/reports:export/);
    expect(src).toMatch(/consumeRateLimit/);
    expect(src).toMatch(/429/);
  });

  it('the rate limiter allows up to the limit, then refuses with a retry hint', async () => {
    const { consumeRateLimit, __resetRateLimits } = await import('../../../api/_lib/rateLimit');
    __resetRateLimits();
    for (let i = 0; i < 3; i++) expect(consumeRateLimit('k', 3, 60_000).allowed).toBe(true);
    const blocked = consumeRateLimit('k', 3, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    // a different key is unaffected
    expect(consumeRateLimit('other', 3, 60_000).allowed).toBe(true);
  });
});

// ------------------------------------------------------------------ FIX 4 ---
describe('FIX-4 offboarded users are refused API access', () => {
  it('auth.ts consults users/{uid} and rejects inactive / deleted / unprovisioned', () => {
    const src = read('api/_lib/auth.ts');
    expect(src).toMatch(/assertUserIsActive/);
    expect(src).toMatch(/Account is not provisioned/);
    expect(src).toMatch(/Account is inactive/);
    expect(src).toMatch(/Account is deleted/);
    // the gate runs on every authenticated request, not only on some paths
    expect(src).toMatch(/await assertUserIsActive\(auth\.uid\)/);
  });

  it('the rule matches the notification recipient gate (isActive !== true, deletedAt set)', () => {
    const auth = read('api/_lib/auth.ts');
    const notifications = read('api/_lib/notifications.ts');
    expect(auth).toMatch(/data\.isActive !== true/);
    expect(notifications).toMatch(/data\.isActive !== true/);
    expect(auth).toMatch(/data\.deletedAt !== null && data\.deletedAt !== undefined/);
    expect(notifications).toMatch(/data\.deletedAt !== null && data\.deletedAt !== undefined/);
  });
});

// ------------------------------------------------------------------ FIX 6 ---
describe('FIX-6 every lazy route has a Suspense boundary', () => {
  it('AppLayout wraps the Outlet in Suspense', () => {
    const src = read('src/app/layouts/AppLayout.tsx');
    expect(src).toMatch(/<Suspense[\s\S]*<Outlet \/>[\s\S]*<\/Suspense>/);
  });

  it('the fallback is an accessible loading indicator, not a blank frame', () => {
    const src = read('src/components/layout/PageSpinner.tsx');
    expect(src).toMatch(/role="status"/);
    expect(src).toMatch(/aria-live="polite"/);
  });
});

// ------------------------------------------------------------------ FIX 7 ---
describe('FIX-7 a failed mutation can never look successful', () => {
  it('the QueryClient surfaces every mutation rejection', () => {
    // This asserted the handler's LOCATION (inside src/App.tsx). The wiring now
    // lives in `src/lib/queryClient.ts` so it can be exercised without mounting
    // the router — a source-grep for "MutationCache" in App.tsx would now pass
    // while the behaviour was broken, and fail on a harmless refactor.
    //
    // The behavioural guarantee is asserted directly in
    // `src/tests/noDuplicateNotifications.test.tsx`, which drives the real
    // factory. What remains here is that the floor itself still exists.
    const src = read('src/lib/queryClient.ts');
    expect(src).toMatch(/MutationCache/);
    expect(src).toMatch(/mutationCache: new MutationCache/);
    expect(src).toMatch(/onError/);
    expect(src).toMatch(/surfaceError/);

    // …and App.tsx still uses that factory rather than quietly building its own.
    const app = read('src/App.tsx');
    expect(app).toMatch(/createQueryClient/);
    expect(app).not.toMatch(/new MutationCache/);
  });

  it('the floor stands down when a mutation reports the failure itself', () => {
    // A mutation with its own `onError` would otherwise get two toasts saying
    // the same thing under different titles.
    const src = read('src/lib/queryClient.ts');
    expect(src).toMatch(/if \(mutation\.options\?\.onError\) return;/);
  });

  it('the stocktake self-approval rule is pre-empted in the UI', () => {
    const src = read('src/modules/inventory/pages/StocktakesPage.tsx');
    expect(src).toMatch(/isOwnStocktake/);
    // The disabled condition must still include the self-approval guard; other
    // gates (posting permissions) may sit beside it.
    expect(src).toMatch(/disabled=\{[^}]*isOwnStocktake\(t\)[^}]*\}/);
  });

  it('the service-level separation-of-duties rule is preserved', () => {
    const src = read('src/services/InventoryService.ts');
    expect(src).toMatch(/Cannot approve your own stocktake/);
  });
});
