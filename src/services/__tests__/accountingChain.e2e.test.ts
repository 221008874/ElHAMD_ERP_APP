/**
 * FINAL READINESS AUDIT - the accounting write chain, end to end against a real
 * Firestore emulator, asserting PERSISTED STATE rather than return values.
 *
 * Phases 1-7 proved journal integrity, the fiscal-period lifecycle and audit
 * immutability largely with mocked stores. Those mocks validate the SERVICE's
 * arithmetic; they cannot prove that the payload the service actually produces is
 * accepted by the real database, nor that a rejected write leaves nothing behind.
 * That is what this file covers, and it is the evidence the GO gate needs for the
 * highest-risk workflows in the product.
 *
 * Scope note, stated plainly: these are real-database assertions through the
 * real rules using the exact document shapes the services emit. They are not a
 * browser E2E; the UI layer is covered by the component suites, and the service
 * layer by the mocked unit suites. The composition is deliberate: service logic
 * (mocked) + database boundary (real).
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
  doc, setDoc, getDoc, getDocs, collection, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

const ACTORS = {
  post: 'p8-post',
  writeOnly: 'p8-write',
  viewer: 'p8-viewer',
  inactive: 'p8-inactive',
} as const;

const ROLES = {
  post: { permissions: ['accounting:read', 'accounting:write', 'accounting:post', 'audit:read'] },
  writeOnly: { permissions: ['accounting:read', 'accounting:write'] },
  viewer: { permissions: ['products:read'] },
  inactive: { permissions: ['accounting:read', 'accounting:write', 'accounting:post'] },
} as const;

const db = (actor: keyof typeof ACTORS) =>
  testEnv!.authenticatedContext(ACTORS[actor], { roleId: `p8-role-${actor}` }).firestore();

const ACCOUNTS = {
  cash: { id: 'acc-cash', code: '1110', name: 'Cash' },
  ap: { id: 'acc-ap', code: '2110', name: 'Accounts Payable' },
  revenue: { id: 'acc-rev', code: '4100', name: 'Revenue' },
} as const;

/** The exact shape `JournalService` writes for a two-line posted entry. */
function postedJournal(over: Record<string, unknown> = {}) {
  return {
    entryNumber: 'JE-000001',
    entryDate: new Date('2026-01-15T00:00:00Z'),
    status: 'posted',
    sourceModule: 'manual',
    sourceDocumentId: 'MAN-1',
    sourceDocumentType: 'manual_adjustment',
    description: 'audit probe',
    currency: 'SAR',
    periodId: 'fp-open',
    postedBy: ACTORS.post,
    postedAt: serverTimestamp(),
    lines: [
      { id: 'line-1', accountId: ACCOUNTS.cash.id, accountCode: ACCOUNTS.cash.code, accountName: ACCOUNTS.cash.name, debit: 100, credit: 0 },
      { id: 'line-2', accountId: ACCOUNTS.ap.id, accountCode: ACCOUNTS.ap.code, accountName: ACCOUNTS.ap.name, debit: 0, credit: 100 },
    ],
    totalDebit: 100,
    totalCredit: 100,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: ACTORS.post,
    ...over,
  };
}

/** The exact shape `AccountBalanceService.upsertBalances` writes. */
function balanceDoc(accountId: string, periodId: string, code: string, name: string, debit: number, credit: number) {
  const net = debit - credit;
  return {
    id: `${accountId}_${periodId}`,
    accountId,
    accountCode: code,
    accountName: name,
    periodId,
    openingDebit: 0, openingCredit: 0,
    periodDebit: debit, periodCredit: credit,
    closingDebit: debit, closingCredit: credit,
    netBalance: net,
    balanceSide: net >= 0 ? 'debit' : 'credit',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: ACTORS.post,
  };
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
    for (const [key, role] of Object.entries(ROLES)) {
      await setDoc(doc(d, 'roles', `p8-role-${key}`), {
        name: `P8 ${key}`, permissions: role.permissions, isSystem: false,
      });
      await setDoc(doc(d, 'users', ACTORS[key]), {
        firebaseUid: ACTORS[key],
        email: `${key}@example.com`,
        displayName: key,
        roleId: `p8-role-${key}`,
        // The whole Phase 2/5 hinge: only a literal `true` is active.
        isActive: key !== 'inactive',
        deletedAt: null,
      });
    }
    for (const acc of Object.values(ACCOUNTS)) {
      await setDoc(doc(d, 'accounts', acc.id), {
        code: acc.code, name: acc.name, accountType: 'asset', level: 2,
        isGroup: false, allowPosting: true, isActive: true,
        createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
      });
    }
    // Three periods so the lifecycle boundary is exercised for real.
    const period = (id: string, status: string, start: string, end: string) => setDoc(doc(d, 'fiscal_periods', id), {
      periodNumber: `FP-${id}`, name: id, startDate: new Date(start), endDate: new Date(end),
      granularity: 'monthly', status, createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
    await period('fp-open', 'open', '2026-01-01T00:00:00Z', '2026-01-31T23:59:59Z');
    await period('fp-closed', 'closed', '2026-02-01T00:00:00Z', '2026-02-28T23:59:59Z');
    await period('fp-locked', 'locked', '2026-03-01T00:00:00Z', '2026-03-31T23:59:59Z');
  });
});

afterEach(async () => {
  // Clean only what these tests write, so counts are meaningful.
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const id of ['je-happy', 'je-unbalanced', 'je-late-line', 'je-closed', 'je-locked', 'je-no-post', 'je-inactive', 'je-draft', 'je-mutated']) {
      await deleteDoc(doc(d, 'journal_entries', id));
    }
    for (const name of ['acc-cash_fp-open', 'acc-ap_fp-open', 'acc-rev_fp-open', 'forged']) {
      await deleteDoc(doc(d, 'account_balances', name));
    }
    const logs = await getDocs(collection(d, 'audit_logs'));
    for (const l of logs.docs) await deleteDoc(l.ref);
  });
});

describe('FINAL AUDIT - accounting chain: persisted state', () => {
  // ── Happy path ───────────────────────────────────────────────────────────

  it('HAPPY PATH: a balanced multi-line entry persists, and so do its balances and audit row', async () => {
    await assertSucceeds(setDoc(doc(db('post'), 'journal_entries', 'je-happy'), postedJournal()));
    await assertSucceeds(setDoc(doc(db('post'), 'account_balances', 'acc-cash_fp-open'),
      balanceDoc(ACCOUNTS.cash.id, 'fp-open', ACCOUNTS.cash.code, ACCOUNTS.cash.name, 100, 0)));
    await assertSucceeds(setDoc(doc(db('post'), 'account_balances', 'acc-ap_fp-open'),
      balanceDoc(ACCOUNTS.ap.id, 'fp-open', ACCOUNTS.ap.code, ACCOUNTS.ap.name, 0, 100)));

    // PERSISTED STATE, read back through the same rules the app uses.
    const stored = await getDoc(doc(db('post'), 'journal_entries', 'je-happy'));
    expect(stored.exists()).toBe(true);
    expect(stored.data()?.status).toBe('posted');
    expect(stored.data()?.periodId).toBe('fp-open');
    expect(stored.data()?.totalDebit).toBe(100);
    expect(stored.data()?.totalCredit).toBe(100);
    expect(stored.data()?.lines).toHaveLength(2);
    expect(stored.data()?.createdBy).toBe(ACTORS.post);

    const cash = await getDoc(doc(db('post'), 'account_balances', 'acc-cash_fp-open'));
    expect(cash.data()?.periodDebit).toBe(100);
    expect(cash.data()?.balanceSide).toBe('debit');
    const ap = await getDoc(doc(db('post'), 'account_balances', 'acc-ap_fp-open'));
    expect(ap.data()?.periodCredit).toBe(100);

    // The audit row, written the way `TransactionContext.flush()` does: an
    // auto-generated id under the collection, stamped with the caller's own uid.
    await assertSucceeds(setDoc(doc(collection(db('post'), 'audit_logs')), {
      action: 'JOURNAL_ENTRY_POSTED',
      resource: 'journal_entries',
      resourceId: 'je-happy',
      userId: ACTORS.post,
      userEmail: 'post@example.com',
      details: { entryNumber: 'JE-000001' },
      timestamp: serverTimestamp(),
    }));

    const audit = await getDocs(collection(db('post'), 'audit_logs'));
    const row = audit.docs.map((d) => d.data()).find((d) => d?.resourceId === 'je-happy');
    expect(row, 'an audit row for the posting must exist').toBeTruthy();
    expect(row!.userId).toBe(ACTORS.post);
    expect(row!.action).toBe('JOURNAL_ENTRY_POSTED');
  });

  it('HAPPY PATH: a draft entry persists without posting rights and without a period', async () => {
    // A draft carries neither periodId nor postedBy/postedAt - the three keys are
    // only added on posting, so they must be deleted rather than set to undefined
    // (the SDK rejects an undefined field value outright).
    const draft = postedJournal();
    delete (draft as Record<string, unknown>).periodId;
    delete (draft as Record<string, unknown>).postedBy;
    delete (draft as Record<string, unknown>).postedAt;
    draft.status = 'draft';
    draft.createdBy = ACTORS.writeOnly;
    await assertSucceeds(setDoc(doc(db('writeOnly'), 'journal_entries', 'je-draft'), draft));
    const stored = await getDoc(doc(db('writeOnly'), 'journal_entries', 'je-draft'));
    expect(stored.data()?.status).toBe('draft');
  });

  // ── Invalid input: rejected, with nothing left behind ────────────────────

  it('INVALID: an unbalanced entry is rejected and NOTHING is persisted', async () => {
    await assertFails(setDoc(doc(db('post'), 'journal_entries', 'je-unbalanced'),
      postedJournal({ totalCredit: 40 })));
    expect((await getDoc(doc(db('post'), 'journal_entries', 'je-unbalanced'))).exists()).toBe(false);
  });

  it('INVALID: a non-numeric header total is rejected', async () => {
    await assertFails(setDoc(doc(db('post'), 'journal_entries', 'je-unbalanced'),
      postedJournal({ totalDebit: '100' } as never)));
  });

  it('INVALID: a zero total is rejected', async () => {
    await assertFails(setDoc(doc(db('post'), 'journal_entries', 'je-unbalanced'),
      postedJournal({ lines: [], totalDebit: 0, totalCredit: 0 })));
  });

  // ── Authorization ────────────────────────────────────────────────────────

  it('UNAUTHORIZED: accounting:write alone cannot POST (draft only)', async () => {
    await assertFails(setDoc(doc(db('writeOnly'), 'journal_entries', 'je-no-post'), postedJournal()));
    expect((await getDoc(doc(db('writeOnly'), 'journal_entries', 'je-no-post'))).exists()).toBe(false);
  });

  it('UNAUTHORIZED: a caller without accounting:read cannot post or read', async () => {
    await assertFails(setDoc(doc(db('viewer'), 'journal_entries', 'je-happy'), postedJournal({ createdBy: ACTORS.viewer, postedBy: ACTORS.viewer })));
    await assertFails(getDoc(doc(db('viewer'), 'journal_entries', 'je-happy')));
  });

  it('UNAUTHORIZED: an INACTIVE accounting:post holder cannot post (Phase 2/5 invariant)', async () => {
    await assertFails(setDoc(doc(db('inactive'), 'journal_entries', 'je-inactive'),
      postedJournal({ createdBy: ACTORS.inactive, postedBy: ACTORS.inactive })));
    expect((await getDoc(doc(db('post'), 'journal_entries', 'je-inactive'))).exists()).toBe(false);
  });

  it('UNAUTHORIZED: a forged account_balances row is rejected (Phase 1 schema)', async () => {
    // The balance cache is derived from journals; forging it would let
    // deleteAccount's hasNonZeroBalance gate be bypassed.
    await assertFails(setDoc(doc(db('post'), 'account_balances', 'forged'), {
      ...balanceDoc(ACCOUNTS.revenue.id, 'fp-open', ACCOUNTS.revenue.code, ACCOUNTS.revenue.name, 0, 0),
      id: 'not-the-composite-key',
    }));
  });

  // ── Fiscal-period boundary ───────────────────────────────────────────────

  it('BOUNDARY: posting into a CLOSED period is rejected and nothing persists', async () => {
    await assertFails(setDoc(doc(db('post'), 'journal_entries', 'je-closed'), postedJournal({
      periodId: 'fp-closed',
      entryDate: new Date('2026-02-15T00:00:00Z'),
    })));
    expect((await getDoc(doc(db('post'), 'journal_entries', 'je-closed'))).exists()).toBe(false);
  });

  it('BOUNDARY: posting into a LOCKED period is rejected', async () => {
    await assertFails(setDoc(doc(db('post'), 'journal_entries', 'je-locked'), postedJournal({
      periodId: 'fp-locked',
      entryDate: new Date('2026-03-15T00:00:00Z'),
    })));
  });

  it('BOUNDARY: an entry dated OUTSIDE its open period is rejected', async () => {
    await assertFails(setDoc(doc(db('post'), 'journal_entries', 'je-happy'), postedJournal({
      entryDate: new Date('2026-06-15T00:00:00Z'),
    })));
  });

  // ── Immutability of a posted entry ───────────────────────────────────────

  it('a POSTED entry cannot be silently rewritten to change its figures', async () => {
    await assertSucceeds(setDoc(doc(db('post'), 'journal_entries', 'je-happy'), postedJournal()));
    await assertFails(updateDoc(doc(db('post'), 'journal_entries', 'je-happy'), {
      totalDebit: 500, updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db('post'), 'journal_entries', 'je-happy'), {
      lines: [], updatedAt: serverTimestamp(),
    }));
    const stored = await getDoc(doc(db('post'), 'journal_entries', 'je-happy'));
    expect(stored.data()?.totalDebit).toBe(100);
    expect(stored.data()?.lines).toHaveLength(2);
  });

  it('a POSTED entry is never deleted', async () => {
    await assertSucceeds(setDoc(doc(db('post'), 'journal_entries', 'je-happy'), postedJournal()));
    await assertFails(deleteDoc(doc(db('post'), 'journal_entries', 'je-happy')));
    expect((await getDoc(doc(db('post'), 'journal_entries', 'je-happy'))).exists()).toBe(true);
  });

  // ── The documented rules limitation, asserted so it cannot drift ─────────

  it('KNOWN LIMITATION (documented in Phase 4): rules do NOT validate lines beyond the first', async () => {
    // The service validator (`assertValidJournalLines`) refuses this, and every
    // production write path calls it - see JournalService.integrity.test.ts.
    // Firestore rules cannot iterate a list, so the DATABASE accepts it. Asserted
    // here so the gap stays visible and cannot silently widen; closing it needs a
    // trusted server, which is out of scope.
    await assertSucceeds(setDoc(doc(db('post'), 'journal_entries', 'je-late-line'), postedJournal({
      lines: [
        { id: 'line-1', accountId: ACCOUNTS.cash.id, accountCode: ACCOUNTS.cash.code, accountName: ACCOUNTS.cash.name, debit: 100, credit: 0 },
        // no accountId, and referencing an account that does not exist
        { id: 'line-2', accountId: '', accountCode: '', accountName: '', debit: 0, credit: 100 },
      ],
    })));
    const stored = await getDoc(doc(db('post'), 'journal_entries', 'je-late-line'));
    expect(stored.exists()).toBe(true);
  });
});
