/**
 * Regression test: notification fanout is EITHER/OR, so a caller that needs two
 * audiences must issue two requests.
 *
 * The contract is documented (`docs/FIRESTORE-RULES.md`: "explicit `userIds` win
 * when non-empty; otherwise every usable role granting any of the requested
 * permissions") and test-locked in `apiNotificationsFanout.test.ts` — which passes
 * BOTH `userIds` and `permissions` and asserts only the userIds recipient comes
 * back. That is correct server behaviour; the bug was at the CALLERS, which
 * passed both and therefore silently dropped the permission audience.
 *
 * This pins the *resolution rule* the call sites must satisfy, restated from the
 * API implementation, and asserts the three real call sites conform by reading
 * their source. It deliberately does NOT import the service modules: they reach
 * `src/lib/firebase.ts`, which constructs a Firestore client at import time, and
 * the Firestore-I/O guard correctly refuses a test that does that.
 *
 * ZERO Firestore I/O.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The API's own resolution rule, restated from `api/_lib/notifications.ts`
 * (`explicitUserIds` short-circuits twice: roles are only enumerated when
 * `userIds` is empty, and the per-user branch `continue`s before the role check).
 */
function resolvedAudience(req: { userIds?: string[]; permissions?: string[] }): 'userIds' | 'permissions' {
  return (req.userIds?.length ?? 0) > 0 ? 'userIds' : 'permissions';
}

/** Resolve a sibling service module (`../X.ts`) from this test file. */
function serviceSource(file: string): string {
  // `__dirname` is `src/services/__tests__`; the file arg is relative to `src/services`.
  return readFileSync(resolve(__dirname, '..', file.replace(/^\.\.\//, '')), 'utf8');
}

/** Every literal `notifyUsers({ ... })` request object in a service source. */
function notifyRequestsIn(file: string): Array<{ userIds?: string[]; permissions?: string[] }> {
  const src = serviceSource(file);
  const out: Array<{ userIds?: string[]; permissions?: string[] }> = [];
  const re = /notifyUsers\(\{([\s\S]*?)\n\s*\}\);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const body = m[1];
    const uids = body.match(/userIds:\s*(\[[^\]]*\]|!?\w+)/);
    const perms = body.match(/permissions:\s*(\[[^\]]*\]|!?\w+)/);
    out.push({
      userIds: uids ? uids[1] : undefined,
      permissions: perms ? perms[1] : undefined,
    });
  }
  return out;
}

/** A literal `[]` is empty; anything else (an identifier / array literal) may carry ids. */
function isEmptyUserIds(expr?: string): boolean {
  return expr === undefined || expr === '[]';
}

describe('notification fanout: either/or, so two audiences need two calls', () => {
  it('a single request carrying BOTH is resolved to userIds only', () => {
    // This is the exact defect shape: the permission list is dead weight.
    expect(resolvedAudience({ userIds: ['u-1'], permissions: ['accounting:write'] })).toBe('userIds');
  });

  it('an empty userIds falls through to the permission audience', () => {
    expect(resolvedAudience({ userIds: [], permissions: ['accounting:write'] })).toBe('permissions');
  });

  it('two companion calls reach BOTH audiences', () => {
    expect([
      resolvedAudience({ userIds: ['u-1'] }),
      resolvedAudience({ permissions: ['accounting:write'] }),
    ]).toEqual(['userIds', 'permissions']);
  });

  describe('real call sites conform', () => {
    // Every one of these must either target a single audience, or be one half of
    // a companion pair. A single request carrying both silently drops the
    // permission audience.
    const sites: Array<[string, string]> = [
      ['approveRequisition', '../ProcurementService.ts'],
      ['approveStocktake', '../InventoryService.ts'],
      ['completeProduction', '../ProductionService.ts'],
    ];

    for (const [name, file] of sites) {
      it(`${name} issues no request that carries both audiences`, () => {
        const requests = notifyRequestsIn(file);
        expect(requests.length).toBeGreaterThan(0);
        const both = requests.filter(
          (r) => !isEmptyUserIds(r.userIds) && r.permissions !== undefined,
        );
        expect(
          both,
          `every notifyUsers() call must target exactly one audience; found ${both.length} that passed both`,
        ).toEqual([]);
      });
    }
  });

  it('InventoryService issues a companion permission call for the stocktake approval', () => {
    const requests = notifyRequestsIn('../InventoryService.ts');
    // The comment at the call site promises the accounting team is told; that
    // only happens if a permission-targeted call exists alongside the userIds one.
    const audiences = requests.map(resolvedAudience);
    expect(audiences).toContain('userIds');
    expect(audiences).toContain('permissions');
  });

  it('ProcurementService approval matches its own reject twin (single-actor, no permissions)', () => {
    const src = serviceSource('../ProcurementService.ts');
    // `rejectRequisition` is the twin and never passed permissions; the approval
    // call used to, which was a no-op under the either/or contract. Both must now
    // be a single-actor request.
    const approveAt = src.indexOf("title: 'تم اعتماد طلب شراء'");
    const rejectAt = src.indexOf("title: 'تم رفض طلب شراء'");
    expect(approveAt).toBeGreaterThan(-1);
    expect(rejectAt).toBeGreaterThan(-1);
    const approve = src.slice(approveAt - 400, approveAt);
    const reject = src.slice(rejectAt - 400, rejectAt);
    expect(approve).not.toMatch(/permissions:/);
    expect(reject).not.toMatch(/permissions:/);
  });
});
