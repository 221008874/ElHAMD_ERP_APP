/**
 * GO FIX: `payments` settlement freeze used a Firestore builtin that does not exist.
 *
 * `paymentAmountsFrozenOnceSettled()` ended in
 *
 *     request.resource.data.diff(resource.data).affectedKeys().hasNone([...])
 *
 * `affectedKeys()` returns a rules `Set`, which supports `hasAll()`, `hasAny()`
 * and `hasOnly()`. There is no `hasNone()`. The compile step only warns
 * (`[W] ... Invalid function name: hasNone`) and still publishes, so the broken
 * expression sits in the LIVE `payments` update branch and raises an evaluation
 * error when it is reached. A rules error fails closed, so the branch denied
 * strictly more than intended.
 *
 * Because the three `||` clauses before it short-circuit, the error only fired
 * for a payment whose status is already settled AND is not being changed -- so
 * every legitimate non-monetary edit to a POSTED payment (attach a receipt,
 * correct a note, backfill a reference) was impossible, while the protection it
 * was written to provide (amount frozen once settled) happened to hold by
 * accident.
 *
 * The fix is `hasNone([...])` -> `!hasAny([...])`, which is the same predicate.
 * These tests pin the intent from both sides so the negation cannot be reverted:
 * a note-only edit must be ALLOWED, and any touched monetary field must still be
 * DENIED, in the same settled-and-unchanged state where the bug bit.
 *
 * Every test asserts PERSISTED STATE, read back through the real rules: an
 * `assertFails` alone would not prove the document is untouched.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

/**
 * A full accountant. `accounting:post` is required here because
 * `postedRequiresPostPerm()` fires on the NEW status: a note-only edit leaves
 * `status: 'posted'`, so without `accounting:post` the write is refused by that
 * clause and never reaches the freeze predicate this file is about.
 */
const ACCOUNTANT = 'p12-accountant';
const ACCOUNTANT_DB = () => testEnv!.authenticatedContext(ACCOUNTANT, { roleId: 'p12-role-accountant' }).firestore();

/** `accounting:write` but NOT `accounting:post`: cannot move a payment into `posted`. */
const CLERK = 'p12-clerk';
const CLERK_DB = () => testEnv!.authenticatedContext(CLERK, { roleId: 'p12-role-clerk' }).firestore();

const POSTED_ID = 'pay-7001';
const REVERSED_ID = 'pay-7002';

const AMOUNT = 500;
const BASE_AMOUNT = 1500;

/** Fields the freeze predicate protects. `notes`/`reference` are deliberately absent. */
const FROZEN_FIELDS = ['amount', 'baseAmount', 'exchangeRate', 'valueDate', 'paymentDate', 'accountId'];

function paymentBase(over: Record<string, unknown> = {}) {
  return {
    paymentNumber: 'PAY-7001',
    direction: 'payable',
    counterpartyId: 'sup-1',
    method: 'bank',
    status: 'posted',
    currency: 'SAR',
    amount: AMOUNT,
    baseAmount: BASE_AMOUNT,
    exchangeRate: 3,
    valueDate: new Date('2026-01-05T00:00:00Z'),
    paymentDate: new Date('2026-01-05T00:00:00Z'),
    accountId: 'acc-bank',
    notes: null,
    reference: null,
    allocations: [],
    createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    ...over,
  };
}

async function resetPayments() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'payments', POSTED_ID), paymentBase());
    await setDoc(
      doc(d, 'payments', REVERSED_ID),
      paymentBase({ paymentNumber: 'PAY-7002', status: 'reversed' }),
    );
  });
}

async function readPayment(id: string) {
  const snap = await getDoc(doc(ACCOUNTANT_DB(), 'payments', id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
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
    const roles: Record<string, string[]> = {
      'p12-role-accountant': ['accounting:read', 'accounting:write', 'accounting:post'],
      'p12-role-clerk': ['accounting:read', 'accounting:write'],
    };
    for (const [roleId, permissions] of Object.entries(roles)) {
      await setDoc(doc(d, 'roles', roleId), { name: roleId, permissions, isSystem: false });
    }
    for (const [uid, roleId] of Object.entries({
      [ACCOUNTANT]: 'p12-role-accountant',
      [CLERK]: 'p12-role-clerk',
    })) {
      await setDoc(doc(d, 'users', uid), {
        firebaseUid: uid, email: `${uid}@example.com`, displayName: uid,
        roleId, isActive: true, deletedAt: null,
      });
    }
  });
  await resetPayments();
});

beforeEach(async () => {
  await resetPayments();
});

describe('GO FIX - paymentAmountsFrozenOnceSettled hasNone -> !hasAny', () => {
  it('ALLOWS a note/receipt-only edit on a settled payment and persists it', async () => {
    // The exact state that used to raise the `hasNone` evaluation error:
    // settled status, status NOT being changed.
    await assertSucceeds(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', POSTED_ID), {
        notes: 'receipt attached',
        reference: 'RCPT-55',
      }),
    );

    const after = await readPayment(POSTED_ID);
    expect(after).not.toBeNull();
    expect(after!.notes).toBe('receipt attached');
    expect(after!.reference).toBe('RCPT-55');
    // And the frozen figure is untouched by a permitted edit.
    expect(after!.amount).toBe(AMOUNT);
    expect(after!.baseAmount).toBe(BASE_AMOUNT);
  });

  it('DENIES an amount change on a settled payment and leaves it untouched', async () => {
    await assertFails(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', POSTED_ID), { amount: 999 }),
    );

    const after = await readPayment(POSTED_ID);
    expect(after!.amount).toBe(AMOUNT);
  });

  it.each(FROZEN_FIELDS)('DENIES a change to the frozen field %s', async (field) => {
    await assertFails(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', POSTED_ID), { [field]: 'TAMPERED' }),
    );

    const after = await readPayment(POSTED_ID);
    expect(after![field as keyof typeof after]).not.toBe('TAMPERED');
  });

  it('DENIES a permitted edit smuggled alongside a frozen field in one write', async () => {
    await assertFails(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', POSTED_ID), {
        notes: 'looks harmless',
        amount: 999,
      }),
    );

    const after = await readPayment(POSTED_ID);
    expect(after!.amount).toBe(AMOUNT);
    // The whole write is refused, so the innocent field is not applied either.
    expect(after!.notes).toBeNull();
  });

  it('PRESERVES the lifecycle: a posted payment can still be reversed', async () => {
    await assertSucceeds(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', POSTED_ID), { status: 'reversed' }),
    );

    const after = await readPayment(POSTED_ID);
    expect(after!.status).toBe('reversed');
    expect(after!.amount).toBe(AMOUNT);
  });

  it('PRESERVES the lifecycle: a reversed payment is terminal and accepts nothing', async () => {
    await assertFails(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', REVERSED_ID), { notes: 'late edit' }),
    );

    const after = await readPayment(REVERSED_ID);
    expect(after!.status).toBe('reversed');
    expect(after!.notes).toBeNull();
  });

  it('PRESERVES postedRequiresPostPerm: accounting:write alone cannot reach posted', async () => {
    await assertFails(
      updateDoc(doc(CLERK_DB(), 'payments', POSTED_ID), { amount: 1 }),
    );

    const after = await readPayment(POSTED_ID);
    expect(after!.amount).toBe(AMOUNT);
  });

  it('LEAVES a draft payment freely editable, whatever it touches', async () => {
    await testEnv!.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'payments', 'pay-7003'), paymentBase({
        paymentNumber: 'PAY-7003', status: 'draft',
      }));
    });

    await assertSucceeds(
      updateDoc(doc(ACCOUNTANT_DB(), 'payments', 'pay-7003'), { amount: 42, notes: 'n' }),
    );

    const after = await readPayment('pay-7003');
    expect(after!.amount).toBe(42);
    expect(after!.status).toBe('draft');
  });
});