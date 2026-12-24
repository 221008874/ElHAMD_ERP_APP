/**
 * PAYROLL RUN SCHEMA - the `payroll_runs` document the app must be able to
 * write, asserted against a real Firestore emulator with `firestore.rules`
 * enforcing.
 *
 * Why this file exists
 *
 * Creating a payroll run was rejected by the database with `permission-denied`
 * in production. The message is misleading: the caller was the owner, who
 * bypasses every permission check. `validPayrollRunSchema()` had already run
 * and returned false.
 *
 * The cause was a single missing field. `validPayrollRunSchema()` requires
 * `isActive` (firestore.rules:313 and :322), and the `PayrollRun` type declares
 * it required - but `PayrollService.createDraft` never set it. The write was
 * laundered past the compiler by `data as unknown as Record<string, unknown>`,
 * so neither the type system nor a unit test could see it. Only the rules could,
 * and nothing exercised a real write.
 *
 * So this suite pins the contract from both directions:
 *
 *   1. the EXACT payload shape `createDraft` produces is accepted;
 *   2. the same payload minus `isActive` is rejected.
 *
 * (2) matters as much as (1). A one-character regression here is invisible to
 * every other test in the repository: the unit suite mocks Firestore, so it
 * cannot observe a rules rejection, and it passed happily while the feature was
 * broken in production.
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
  doc, setDoc, getDoc, deleteDoc, updateDoc, serverTimestamp, Timestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const OWNER = 'pr-owner';
const RUN_ID = 'pr-run-1';

/**
 * Field-for-field the document `PayrollService.createDraft` writes: the same
 * keys, in the same shape, for the same single-employee month. If the service
 * gains or drops a key, this fixture must change too - that is the point.
 */
function createDraftPayload(over: Record<string, unknown> = {}) {
  return {
    runNumber: 'PR-000019',
    period: '2026-10',
    payDate: Timestamp.fromDate(new Date('2026-10-03T00:00:00Z')),
    status: 'draft',
    currency: 'EGP',
    payslips: [{
      id: 'PR-000019-221000',
      employeeId: '221000',
      employeeCode: '221000',
      employeeName: 'boda',
      basic: 50000,
      housingAllowance: 0,
      transportAllowance: 0,
      otherAllowances: 0,
      gross: 50000,
      grossPay: 50000,
      overtimePay: 0,
      absenceDeduction: 0,
      daysAbsent: 0,
      employeeInsurance: 0,
      employerInsurance: 0,
      otherDeduction: 0,
      otherAddition: 0,
      netPay: 50000,
      currency: 'EGP',
    }],
    totals: {
      employeeCount: 1,
      grossTotal: 50000,
      grossPay: 50000,
      employeeInsuranceTotal: 0,
      employerInsuranceTotal: 0,
      deductionTotal: 0,
      netTotal: 50000,
    },
    employeeInsuranceRate: 0,
    employerInsuranceRate: 0,
    absenceDeductionEnabled: false,
    overtimeMultiplier: 0,
    // The field whose absence broke payroll creation in production.
    isActive: true,
    // `deletedAt` is stamped by the write path, not by `createDraft`.
    deletedAt: null,
    createdBy: OWNER,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...over,
  };
}

/** Omit one key entirely - the shape the rules actually see when a field is absent. */
function omitting<K extends keyof ReturnType<typeof createDraftPayload>>(key: K) {
  const payload = createDraftPayload();
  const { [key]: _dropped, ...rest } = payload as Record<string, unknown>;
  return rest;
}

/** Omit `isActive` entirely - the exact production defect. */
function withoutIsActive() {
  return omitting('isActive');
}

const db = () =>
  testEnv!.authenticatedContext(OWNER, { roleId: 'owner' }).firestore();

await assertRealFirestoreEmulator(PROJECT_ID);

beforeAll(async () => {
  const rulesPath = path.resolve(__dirname, '../../..', 'firestore.rules');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(rulesPath, 'utf8'), host: HOST, port: PORT },
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    // The owner exists only as an active user; the bypass itself needs no role
    // document, which is exactly why these tests fail on schema rather than on
    // permission when the payload is wrong.
    await setDoc(doc(ctx.firestore(), 'users', OWNER), {
      firebaseUid: OWNER,
      email: 'ElhamdOwner@gmail.com',
      displayName: 'Owner',
      roleId: 'owner',
      isActive: true,
      deletedAt: null,
    });
  });
});

afterEach(async () => {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), 'payroll_runs', RUN_ID));
  });
});

describe('PAYROLL RUN - the createDraft payload is accepted by the database', () => {
  it('the owner can create a run with the exact payload createDraft builds', async () => {
    await assertSucceeds(setDoc(doc(db(), 'payroll_runs', RUN_ID), createDraftPayload()));

    const stored = await getDoc(doc(db(), 'payroll_runs', RUN_ID));
    expect(stored.exists()).toBe(true);
    expect(stored.data()?.runNumber).toBe('PR-000019');
    expect(stored.data()?.status).toBe('draft');
    expect(stored.data()?.isActive).toBe(true);
    expect(stored.data()?.currency).toBe('EGP');
  });

  it('REGRESSION GUARD: the same payload WITHOUT isActive is rejected', async () => {
    // This is the production failure, reproduced. It is denied even though the
    // caller is the owner, because the schema validator is evaluated
    // independently of the owner bypass inside `hasPerm`.
    await assertFails(setDoc(doc(db(), 'payroll_runs', RUN_ID), withoutIsActive()));
  });

  it('the other required keys keep failing - the fix did not weaken the rule', async () => {
    // Guards against "add the missing field, then relax the validator". A missing
    // `runNumber`, a malformed `period` and an unknown `status` must all still be
    // denied.
    //
    // Note the keys are REMOVED, not set to `undefined`: this client does not set
    // `ignoreUndefinedProperties`, so an explicit `undefined` throws in the SDK
    // before any rule is evaluated and the test would prove nothing.
    await assertFails(setDoc(doc(db(), 'payroll_runs', RUN_ID), omitting('runNumber')));
    await assertFails(setDoc(doc(db(), 'payroll_runs', RUN_ID), createDraftPayload({ period: '2026-13-99' })));
    await assertFails(setDoc(doc(db(), 'payroll_runs', RUN_ID), createDraftPayload({ status: 'nonsense' })));
    await assertFails(setDoc(doc(db(), 'payroll_runs', RUN_ID), createDraftPayload({ totals: { netTotal: 1 } })));
  });
});

/**
 * The APPROVAL write must not change what it approves.
 *
 * `PayrollService.approveRun` builds the journal entry from a snapshot taken
 * BEFORE its transaction, then re-reads the run inside. `validPayrollApprovedImmutable`
 * only guards a run that was already approved, so a draft->approved write used
 * to be able to carry edited payslips/totals in the same request. These tests
 * pin the database-side half of the fix.
 */
describe('PAYROLL RUN - approval cannot change what it approves', () => {
  async function seedDraft() {
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'payroll_runs', RUN_ID), createDraftPayload());
    });
  }

  const approval = (over: Record<string, unknown> = {}) => ({
    status: 'approved',
    approvedBy: OWNER,
    approvedAt: serverTimestamp(),
    postedEntryId: 'je-1',
    entryNumber: 'JE-000001',
    updatedAt: serverTimestamp(),
    updatedBy: OWNER,
    ...over,
  });

  it('accepts an approval that leaves payslips, totals and pay date untouched', async () => {
    await seedDraft();
    await assertSucceeds(updateDoc(doc(db(), 'payroll_runs', RUN_ID), approval()));
  });

  it('rejects an approval that edits a payslip in the same write', async () => {
    await seedDraft();
    const tampered = createDraftPayload().payslips.map((slip) => ({ ...slip, netPay: 999_999 }));
    await assertFails(updateDoc(doc(db(), 'payroll_runs', RUN_ID), approval({ payslips: tampered })));
  });

  it('rejects an approval that edits the totals in the same write', async () => {
    await seedDraft();
    await assertFails(updateDoc(doc(db(), 'payroll_runs', RUN_ID), approval({
      totals: { ...createDraftPayload().totals, netTotal: 999_999 },
    })));
  });

  it('rejects an approval that moves the pay date in the same write', async () => {
    await seedDraft();
    await assertFails(updateDoc(doc(db(), 'payroll_runs', RUN_ID), approval({
      payDate: Timestamp.fromDate(new Date('2026-11-30T00:00:00Z')),
    })));
  });
});