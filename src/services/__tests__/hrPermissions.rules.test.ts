/**
 * HR PERMISSIONS - who may read and write the new HR/payroll module, and
 * whether `owner` really has all of it, asserted against a real Firestore
 * emulator with `firestore.rules` enforcing.
 *
 * Why this cannot be a unit test: the interesting question is not what the app
 * *asks* for, it is what the *database* allows. A mocked store can only assert
 * that `requirePermission('hr:write')` was called; only the real rules can
 * prove that a caller holding the claim `roleId: 'owner'` is granted
 * `hr:approve` on `payroll_runs`, and that a deactivated owner is not.
 *
 * The HR tranche added three permissions (`hr:read`, `hr:write`, `hr:approve`)
 * to a 50-permission catalog. Adding a permission is the easy half; proving it
 * reaches the owner and that it did NOT leak to roles that must not have it is
 * the half that silently regresses. So this suite asserts BOTH directions:
 *
 *   1. owner gets the new HR permissions, and everything else;
 *   2. the bypass is still gated on account activation (it is not a hole);
 *   3. the operational roles still cannot read salaries or employee records.
 *
 * Role grants are read from `firestore-seed/role-seed.json` rather than
 * hardcoded, so this suite fails if the seed ever drifts from the intent -
 * including if someone "helpfully" adds `hr:*` to a clerk role.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, getDocs, deleteDoc, updateDoc, collection,
  serverTimestamp, Timestamp,
} from 'firebase/firestore';
import { Permissions, ALL_PERMISSIONS } from '../../constants/permissions';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

/** The canonical seeded grants, read rather than restated. */
const SEED = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../firestore-seed/role-seed.json'), 'utf8'),
).roles as Record<string, { permissions: string[] }>;

const ACTORS = {
  owner: 'hr-owner',
  retiredOwner: 'hr-owner-retired',
  admin: 'hr-admin',
  manager: 'hr-manager',
  viewer: 'hr-viewer',
  clerk: 'hr-clerk',
} as const;

type Actor = keyof typeof ACTORS;

const ROLE_OF: Record<Actor, string> = {
  owner: 'owner',
  retiredOwner: 'owner',
  admin: 'admin-role',
  manager: 'manager-role',
  viewer: 'viewer-role',
  clerk: 'inventory-clerk-role',
};

/**
 * A Firestore handle carrying the `roleId` custom claim, exactly as
 * `bootstrap-owner.ts` / the Firebase console set it. `firestore.rules`
 * resolves the role from this claim (`roleId()`), never from the user's role
 * document, so this is the whole of the owner's identity.
 */
const db = (actor: Actor) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: ROLE_OF[actor] }).firestore();

const uid = (actor: Actor) => ACTORS[actor];

// ── Fixtures shaped to satisfy the real rule validators ─────────────────────

function employeeDoc(actor: Actor, over: Record<string, unknown> = {}) {
  return {
    code: 'EMP-0001',
    userId: 'linked-user-1',
    fullName: 'أحمد عبدالله',
    hireDate: Timestamp.fromDate(new Date('2026-01-01T00:00:00Z')),
    status: 'active',
    jobTitle: 'مهندس',
    department: 'الهندسة',
    salary: { basic: 6000, housingAllowance: 1000 },
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid(actor),
    deletedAt: null,
    ...over,
  };
}

function attendanceDoc(actor: Actor, over: Record<string, unknown> = {}) {
  return {
    employeeId: 'emp-1',
    date: '2026-01-05',
    status: 'present',
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid(actor),
    deletedAt: null,
    ...over,
  };
}

function payrollRunDoc(actor: Actor, over: Record<string, unknown> = {}) {
  return {
    runNumber: 'PR-000001',
    period: '2026-01',
    payDate: Timestamp.fromDate(new Date('2026-01-31T00:00:00Z')),
    status: 'draft',
    currency: 'SAR',
    payslips: [{ id: 'PR-000001-EMP-0001', employeeId: 'emp-1', grossPay: 7000, netPay: 6000 }],
    totals: { employeeCount: 1, grossTotal: 7000, netTotal: 6000, employerInsuranceTotal: 0 },
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: uid(actor),
    deletedAt: null,
    ...over,
  };
}

/** The draft -> approved transition, which is the `hr:approve` branch. */
function approveRunUpdate(actor: Actor) {
  return {
    status: 'approved',
    approvedAt: Timestamp.fromDate(new Date('2026-02-01T00:00:00Z')),
    approvedBy: uid(actor),
    updatedAt: serverTimestamp(),
    updatedBy: uid(actor),
  };
}

/** Seed existing HR rows with rules off, as the app itself would have. */
async function seedRows() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'employees', 'emp-1'), employeeDoc('owner', {
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    }));
    await setDoc(doc(d, 'employee_attendance', 'emp-1_2026-01-05'), attendanceDoc('owner', {
      createdAt: new Date('2026-01-05T00:00:00Z'),
      updatedAt: new Date('2026-01-05T00:00:00Z'),
    }));
    await setDoc(doc(d, 'payroll_runs', 'run-1'), payrollRunDoc('owner', {
      createdAt: new Date('2026-01-31T00:00:00Z'),
      updatedAt: new Date('2026-01-31T00:00:00Z'),
    }));
    // A non-HR spread, so "owner has everything else" is proven on real rows
    // rather than on an empty collection where a deny would look identical.
    await setDoc(doc(d, 'accounts', 'acc-cash'), {
      code: '1110', name: 'Cash', accountType: 'asset', level: 2,
      isGroup: false, allowPosting: true, isActive: true,
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
    });
    await setDoc(doc(d, 'journal_entries', 'je-1'), {
      entryNumber: 'JE-000001', status: 'posted', currency: 'SAR',
      totalDebit: 100, totalCredit: 100, lines: [],
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
    });
    await setDoc(doc(d, 'audit_logs', 'log-1'), {
      action: 'TEST', createdAt: new Date(), createdBy: 'seed',
    });
    await setDoc(doc(d, 'categories', 'cat-1'), {
      name: 'Steel', createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
    });
  });
}

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    // Real seeded role documents, straight from the canonical seed.
    for (const [roleId, def] of Object.entries(SEED)) {
      await setDoc(doc(d, 'roles', roleId), {
        name: roleId, permissions: def.permissions, isSystem: true, isActive: true,
      });
    }
    // A role document for `owner` holding NO permissions. Its presence proves
    // the bypass is a claim short-circuit: an empty list here grants nothing on
    // its own, so every owner assertion below is genuinely the bypass.
    await setDoc(doc(d, 'roles', 'owner'), {
      name: 'Owner', description: 'Full system access', permissions: [], isSystem: true, isActive: true,
    });

    for (const actor of Object.keys(ACTORS) as Actor[]) {
      await setDoc(doc(d, 'users', ACTORS[actor]), {
        firebaseUid: ACTORS[actor],
        email: `${actor}@example.com`,
        displayName: actor,
        roleId: ROLE_OF[actor],
        // The retired owner is the control: same claim, switched off.
        isActive: actor !== 'retiredOwner',
        deletedAt: null,
      });
    }
  });
});

afterEach(async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    // Every document these tests CREATE, not just the ones they read. A leftover
    // row would turn the next run's `setDoc` into an overwrite, which the
    // `validUpdateMetadata` immutability checks reject - the test would then fail
    // for a reason that has nothing to do with permissions.
    await deleteDoc(doc(d, 'employees', 'emp-new'));
    await deleteDoc(doc(d, 'employee_attendance', 'emp-new_2026-01-06'));
    await deleteDoc(doc(d, 'payroll_runs', 'run-new'));
    await deleteDoc(doc(d, 'payroll_period_claims', '2026-01'));
    await deleteDoc(doc(d, 'categories', 'cat-new'));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 1. OWNER - the new HR permissions
// ═══════════════════════════════════════════════════════════════════════════

describe('OWNER - the new HR permissions reach the database', () => {
  it('owner READS all three HR collections', async () => {
    await seedRows();
    await assertSucceeds(getDoc(doc(db('owner'), 'employees', 'emp-1')));
    await assertSucceeds(getDoc(doc(db('owner'), 'employee_attendance', 'emp-1_2026-01-05')));
    await assertSucceeds(getDoc(doc(db('owner'), 'payroll_runs', 'run-1')));
    await assertSucceeds(getDocs(collection(db('owner'), 'employees')));
  });

  it('owner CREATES an employee, an attendance day and a payroll run', async () => {
    await assertSucceeds(setDoc(doc(db('owner'), 'employees', 'emp-new'), employeeDoc('owner')));
    await assertSucceeds(setDoc(
      doc(db('owner'), 'employee_attendance', 'emp-new_2026-01-06'),
      attendanceDoc('owner', { employeeId: 'emp-new', date: '2026-01-06', status: 'absent' }),
    ));
    await assertSucceeds(setDoc(doc(db('owner'), 'payroll_runs', 'run-new'), payrollRunDoc('owner')));
  });

  it('owner APPROVES a payroll run - the hr:approve branch', async () => {
    await seedRows();
    await assertSucceeds(updateDoc(doc(db('owner'), 'payroll_runs', 'run-1'), approveRunUpdate('owner')));

    const stored = await getDoc(doc(db('owner'), 'payroll_runs', 'run-1'));
    expect(stored.data()?.status).toBe('approved');
  });

  // The period claim is the transactional half of "one approved run per period".
  it('owner CLAIMS a payroll period and can never delete the claim', async () => {
    await assertSucceeds(setDoc(doc(db('owner'), 'payroll_period_claims', '2026-01'), {
      period: '2026-01', runId: 'run-1', runNumber: 'PR-000001', approvedBy: uid('owner'),
    }));
    await assertSucceeds(updateDoc(doc(db('owner'), 'payroll_period_claims', '2026-01'), { runId: 'run-1' }));
    await assertFails(deleteDoc(doc(db('owner'), 'payroll_period_claims', '2026-01')));
  });

  it('owner UPDATES an employee and an attendance day', async () => {
    await seedRows();
    await assertSucceeds(updateDoc(doc(db('owner'), 'employees', 'emp-1'), {
      jobTitle: 'مهندس أول',
      updatedAt: serverTimestamp(),
      updatedBy: uid('owner'),
    }));
    await assertSucceeds(updateDoc(doc(db('owner'), 'employee_attendance', 'emp-1_2026-01-05'), {
      status: 'absent',
      updatedAt: serverTimestamp(),
      updatedBy: uid('owner'),
    }));
  });

  it('owner cannot DELETE HR records - except an unapproved payroll draft', async () => {
    await seedRows();
    await assertFails(deleteDoc(doc(db('owner'), 'employees', 'emp-1')));
    await assertFails(deleteDoc(doc(db('owner'), 'employee_attendance', 'emp-1_2026-01-05')));
    // A DRAFT payroll run is the one deletable HR record: it corrects a
    // calculation that never reached the ledger.
    await assertSucceeds(deleteDoc(doc(db('owner'), 'payroll_runs', 'run-1')));
  });

  it('owner can never DELETE an APPROVED payroll run', async () => {
    await seedRows();
    await assertSucceeds(updateDoc(doc(db('owner'), 'payroll_runs', 'run-1'), approveRunUpdate('owner')));
    await assertFails(deleteDoc(doc(db('owner'), 'payroll_runs', 'run-1')));
  });

  it('the bypass does not depend on the owner role document granting anything', async () => {
    // The seeded `roles/owner` document carries `permissions: []`. If any owner
    // assertion in this file passed because of that document rather than the
    // claim, deleting it would break them. It must not.
    await seedRows();
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), 'roles', 'owner'));
    });
    await assertSucceeds(getDoc(doc(db('owner'), 'employees', 'emp-1')));
    await assertSucceeds(setDoc(doc(db('owner'), 'employees', 'emp-new'), employeeDoc('owner')));

    // Restore for the remaining tests.
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'owner'), {
        name: 'Owner', description: 'Full system access', permissions: [], isSystem: true, isActive: true,
      });
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. OWNER - "and everything else"
// ═══════════════════════════════════════════════════════════════════════════

describe('OWNER - every other module too', () => {
  it('owner reads the non-HR collections an owner is expected to reach', async () => {
    await seedRows();
    await assertSucceeds(getDoc(doc(db('owner'), 'accounts', 'acc-cash')));
    await assertSucceeds(getDoc(doc(db('owner'), 'journal_entries', 'je-1')));
    await assertSucceeds(getDoc(doc(db('owner'), 'audit_logs', 'log-1')));
    await assertSucceeds(getDoc(doc(db('owner'), 'categories', 'cat-1')));
  });

  it('owner reads roles and users - the administration surface', async () => {
    await assertSucceeds(getDoc(doc(db('owner'), 'roles', 'admin-role')));
    await assertSucceeds(getDoc(doc(db('owner'), 'users', ACTORS.admin)));
    await assertSucceeds(getDocs(collection(db('owner'), 'users')));
  });

  it('owner writes to a non-HR collection, not just reads', async () => {
    // `categories` needs `name` + `isActive` (validCategorySchema), so the point
    // of this case is the permission, not the payload: reaching the schema
    // validator at all proves `categories:write` was granted.
    await assertSucceeds(setDoc(doc(db('owner'), 'categories', 'cat-new'), {
      name: 'Aluminium',
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: uid('owner'),
      deletedAt: null,
    }));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. OWNER - the bypass is not a hole
// ═══════════════════════════════════════════════════════════════════════════

describe('OWNER - the bypass stays gated on account activation', () => {
  it('a DEACTIVATED owner is refused HR access despite holding the owner claim', async () => {
    await seedRows();
    await assertFails(getDoc(doc(db('retiredOwner'), 'employees', 'emp-1')));
    await assertFails(setDoc(doc(db('retiredOwner'), 'employees', 'emp-new'), employeeDoc('retiredOwner')));
  });

  it('a DEACTIVATED owner cannot approve payroll', async () => {
    await seedRows();
    await assertFails(updateDoc(doc(db('retiredOwner'), 'payroll_runs', 'run-1'), approveRunUpdate('retiredOwner')));
  });

  it('an owner cannot turn an approved run back to draft', async () => {
    // The freeze must survive the bypass: the approved run's figures are already
    // in the ledger.
    await seedRows();
    await assertSucceeds(updateDoc(doc(db('owner'), 'payroll_runs', 'run-1'), approveRunUpdate('owner')));
    await assertFails(updateDoc(doc(db('owner'), 'payroll_runs', 'run-1'), {
      status: 'draft',
      updatedAt: serverTimestamp(),
      updatedBy: uid('owner'),
    }));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. The other seeded roles - the new permissions must not have leaked
// ═══════════════════════════════════════════════════════════════════════════

describe('SEEDED ROLES - HR grants match the canonical seed', () => {
  it('admin can do all three HR things', async () => {
    await seedRows();
    await assertSucceeds(getDoc(doc(db('admin'), 'employees', 'emp-1')));
    await assertSucceeds(setDoc(doc(db('admin'), 'employees', 'emp-new'), employeeDoc('admin')));
    await assertSucceeds(updateDoc(doc(db('admin'), 'payroll_runs', 'run-1'), approveRunUpdate('admin')));
  });

  it('manager can do all three HR things', async () => {
    await seedRows();
    await assertSucceeds(getDoc(doc(db('manager'), 'employees', 'emp-1')));
    await assertSucceeds(setDoc(doc(db('manager'), 'employee_attendance', 'emp-new_2026-01-06'),
      attendanceDoc('manager', { employeeId: 'emp-new', date: '2026-01-06' })));
    await assertSucceeds(updateDoc(doc(db('manager'), 'payroll_runs', 'run-1'), approveRunUpdate('manager')));
  });

  it('manager (hr:write) may delete a draft while viewer may not', async () => {
    await seedRows();
    await assertFails(deleteDoc(doc(db('viewer'), 'payroll_runs', 'run-1')));
    await assertSucceeds(deleteDoc(doc(db('manager'), 'payroll_runs', 'run-1')));
  });

  it('viewer can READ HR but not write it, and cannot approve', async () => {
    await seedRows();
    await assertSucceeds(getDoc(doc(db('viewer'), 'employees', 'emp-1')));
    await assertFails(setDoc(doc(db('viewer'), 'employees', 'emp-new'), employeeDoc('viewer')));
    await assertFails(updateDoc(doc(db('viewer'), 'payroll_runs', 'run-1'), approveRunUpdate('viewer')));
  });

  it('viewer can READ a period claim but cannot write it', async () => {
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'payroll_period_claims', '2026-01'), {
        period: '2026-01', runId: 'run-1',
      });
    });
    await assertSucceeds(getDoc(doc(db('viewer'), 'payroll_period_claims', '2026-01')));
    await assertFails(setDoc(doc(db('viewer'), 'payroll_period_claims', '2026-02'), {
      period: '2026-02', runId: 'run-1',
    }));
    await assertFails(updateDoc(doc(db('viewer'), 'payroll_period_claims', '2026-01'), { runId: 'other' }));
  });

  it('an inventory clerk has NO HR access at all - salaries stay unreadable', async () => {
    await seedRows();
    await assertFails(getDoc(doc(db('clerk'), 'employees', 'emp-1')));
    await assertFails(getDoc(doc(db('clerk'), 'payroll_runs', 'run-1')));
    await assertFails(getDocs(collection(db('clerk'), 'employees')));
    await assertFails(setDoc(doc(db('clerk'), 'employees', 'emp-new'), employeeDoc('clerk')));
  });

  it('the seed itself is what this suite assumes - owner is NOT a seeded role', async () => {
    // Owner is a claim bypass by design (bootstrap-owner.ts creates no role
    // document), so it must never appear in the seed: a seeded owner would be
    // assignable, and the whole "cannot be assigned" guard would be theatre.
    expect(SEED.owner).toBeUndefined();
  });

  it('no seeded role grants an HR permission the catalog does not declare', async () => {
    const declared = new Set<string>(ALL_PERMISSIONS);
    for (const [roleId, def] of Object.entries(SEED)) {
      for (const perm of def.permissions) {
        expect(declared.has(perm), `${roleId} grants undeclared permission ${perm}`).toBe(true);
      }
    }
  });

  it('the three HR permissions exist in the catalog and are granted to someone', async () => {
    for (const perm of [Permissions.HR_READ, Permissions.HR_WRITE, Permissions.HR_APPROVE]) {
      expect(ALL_PERMISSIONS).toContain(perm);
      const granted = Object.values(SEED).some((r) => r.permissions.includes(perm));
      expect(granted, `${perm} is granted to no seeded role, so HR is unreachable`).toBe(true);
    }
  });
});

/**
 * The approval write is a SERVICE bug an emulator test cannot see, so it is
 * pinned at the source instead.
 *
 * `payroll_runs`' update guard calls `validUpdateMetadata()`, which requires
 * `updatedAt == request.time` — the server commit time. `PayrollService.approveRun`
 * wrote `updatedAt: Timestamp.now()` (the browser clock), which can never equal
 * it: EVERY payroll approval was denied with permission-denied, and because the
 * approval is a single transaction the journal entry, the account balances and
 * the audit row all rolled back with it. The suites above passed because their
 * `approveRunUpdate` fixture was written with `serverTimestamp()` — i.e. the
 * fixture matched the RULE, not the service.
 *
 * This asserts the rule and the service agree, and that the service keeps
 * stamping server-side metadata for writes the rules validate.
 */
describe('PayrollService writes metadata the payroll_runs rules accept', () => {
  const SRC = path.resolve(__dirname, '..', 'PayrollService.ts');

  it('never stamps createdAt/updatedAt from the client clock', () => {
    const source = fs.readFileSync(SRC, 'utf8');
    // Server-side metadata everywhere, matching every other posting path: the
    // payroll_runs update guard pins `updatedAt == request.time`, and a client
    // clock is by definition a different instant. Journal entries are not
    // metadata-validated (`validPostedJournalEntryFields` pins only periodId,
    // postedBy and postedAt), but stamping them server-side too keeps one
    // invariant instead of two.
    expect(source).not.toMatch(/(?:createdAt|updatedAt):\s*Timestamp\.now\(\)/);
  });

  it('imports serverTimestamp so the approval path can use it', () => {
    expect(fs.readFileSync(SRC, 'utf8')).toMatch(/import \{[^}]*serverTimestamp[^}]*\} from 'firebase\/firestore'/);
  });

  it('the approval update stamps updatedAt server-side', () => {
    const source = fs.readFileSync(SRC, 'utf8');
    const approval = source.slice(source.indexOf('status: \'approved\''));
    expect(approval).toMatch(/updatedAt:\s*serverTimestamp\(\)/);
  });
});