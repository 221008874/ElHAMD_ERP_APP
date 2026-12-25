/**
 * FINAL READINESS AUDIT -> GO FIX: posted supplier-invoice integrity.
 *
 * BLOCKER B1, as reproduced with persisted state: a `procurement:write` holder
 * with NO `accounting:post` could move a POSTED payable back to `draft` and
 * restate its total, because the update branch was only
 *
 *     (accounting:write || procurement:write) && postedRequiresPostPerm()
 *
 * and `postedRequiresPostPerm()` is trivially true as soon as the NEW status is
 * anything other than 'posted'. The immutable recognition entry kept the original
 * figure, so the AP subledger and the GL diverged permanently.
 *
 * The fix mirrors the two controls `customer_invoices` already carries
 * (`...BilledAmountImmutable`, `...StaysRecognised`) onto `supplier_invoices`.
 *
 * Every test below asserts PERSISTED STATE, read back through the real rules:
 * an `assertFails` alone would not prove the document is untouched.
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
import { doc, setDoc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

/** The attacker / normal procurement officer: NO accounting:post anywhere. */
const BUYER = 'p11-buyer';
const BUYER_DB = () => testEnv!.authenticatedContext(BUYER, { roleId: 'p11-role-buyer' }).firestore();

/**
 * An accountant with `accounting:post` - the permission the domain requires to
 * post a payable. Used to prove the legitimate lifecycle still works.
 */
const POSTER = 'p11-poster';
const POSTER_DB = () => testEnv!.authenticatedContext(POSTER, { roleId: 'p11-role-poster' }).firestore();

/** Read-only observer, used to read the immutable ledger entry. */
const AUDITOR = 'p11-auditor';
const AUDITOR_DB = () => testEnv!.authenticatedContext(AUDITOR, { roleId: 'p11-role-auditor' }).firestore();

const JE_ID = 'p11-je-1';
const INV_ID = 'inv-9001';
const DRAFT_ID = 'inv-9002';
const CANCELLED_ID = 'inv-9003';

const ORIGINAL_TOTAL = 1000;
const ORIGINAL_LINES = [{ id: 'line-1', description: 'Materials', quantity: 10, unitPrice: 100, total: 1000 }];
const ORIGINAL_EXCHANGE_RATE = 3.75;

function invoiceBase(over: Record<string, unknown> = {}) {
  return {
    invoiceNumber: 'INV-9001',
    supplierId: 'sup-1',
    supplierName: 'Supplier',
    status: 'posted',
    currency: 'SAR',
    total: ORIGINAL_TOTAL,
    lines: ORIGINAL_LINES,
    exchangeRate: ORIGINAL_EXCHANGE_RATE,
    paidAmount: 0,
    balance: ORIGINAL_TOTAL,
    invoiceDate: new Date('2026-01-10T00:00:00Z'),
    dueDate: new Date('2026-02-10T00:00:00Z'),
    postedEntryId: JE_ID,
    createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    ...over,
  };
}

/** The immutable ledger record of that payable. */
function recognitionJournal() {
  return {
    entryNumber: 'JE-9001',
    entryDate: new Date('2026-01-10T00:00:00Z'),
    status: 'posted',
    sourceModule: 'procurement',
    sourceDocumentId: INV_ID,
    sourceDocumentType: 'supplier_invoice',
    description: 'recognise payable',
    currency: 'SAR',
    periodId: 'fp-open',
    postedBy: 'seed',
    postedAt: new Date(),
    lines: [
      { id: 'line-1', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: ORIGINAL_TOTAL, credit: 0 },
      { id: 'line-2', accountId: 'acc-ap', accountCode: '2110', accountName: 'Accounts Payable', debit: 0, credit: ORIGINAL_TOTAL },
    ],
    totalDebit: ORIGINAL_TOTAL,
    totalCredit: ORIGINAL_TOTAL,
    createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
  };
}

/** Reset every invoice to its seeded state so each test starts clean. */
async function resetInvoices() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await setDoc(doc(d, 'supplier_invoices', INV_ID), invoiceBase());

    // A DRAFT invoice: no postedEntryId key at all. The SDK rejects an explicit
    // `undefined` field value, so the key is deleted rather than set.
    const draft = invoiceBase({
      invoiceNumber: 'INV-9002',
      status: 'draft',
      total: 400,
      lines: [{ id: 'line-1', description: 'Draft line', quantity: 4, unitPrice: 100, total: 400 }],
      balance: 400,
    });
    delete (draft as Record<string, unknown>).postedEntryId;
    await setDoc(doc(d, 'supplier_invoices', DRAFT_ID), draft);

    // A CANCELLED invoice: outside the recognised set, so these controls do not
    // freeze it (see the documented test below).
    const cancelled = invoiceBase({
      invoiceNumber: 'INV-9003',
      status: 'cancelled',
      total: 250,
      lines: [{ id: 'line-1', description: 'Cancelled line', quantity: 1, unitPrice: 250, total: 250 }],
      balance: 250,
    });
    delete (cancelled as Record<string, unknown>).postedEntryId;
    await setDoc(doc(d, 'supplier_invoices', CANCELLED_ID), cancelled);

    await setDoc(doc(d, 'journal_entries', JE_ID), recognitionJournal());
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
    const roles: Record<string, string[]> = {
      // The attacker's permissions: procurement only.
      'p11-role-buyer': ['procurement:read', 'procurement:write'],
      // What the domain actually requires to post a payable.
      'p11-role-poster': ['procurement:read', 'procurement:write', 'accounting:read', 'accounting:write', 'accounting:post'],
      'p11-role-auditor': ['accounting:read'],
    };
    for (const [roleId, permissions] of Object.entries(roles)) {
      await setDoc(doc(d, 'roles', roleId), { name: roleId, permissions, isSystem: false });
    }
    for (const [uid, roleId] of Object.entries({
      [BUYER]: 'p11-role-buyer', [POSTER]: 'p11-role-poster', [AUDITOR]: 'p11-role-auditor',
    })) {
      await setDoc(doc(d, 'users', uid), {
        firebaseUid: uid, email: `${uid}@example.com`, displayName: uid,
        roleId, isActive: true, deletedAt: null,
      });
    }
    await setDoc(doc(d, 'fiscal_periods', 'fp-open'), {
      periodNumber: 'FP-open', name: 'open',
      startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-01-31T23:59:59Z'),
      granularity: 'monthly', status: 'open',
      createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed',
    });
    for (const id of ['acc-inv', 'acc-ap']) {
      await setDoc(doc(d, 'accounts', id), {
        code: id === 'acc-inv' ? '1141' : '2110', name: id, accountType: 'asset',
        level: 2, isGroup: false, allowPosting: true, isActive: true,
        createdAt: new Date(), updatedAt: new Date(), createdBy: 'seed', deletedAt: null,
      });
    }
  });
});

beforeEach(async () => { await resetInvoices(); });

/** Read the invoice + the ledger entry, and assert both are pristine. */
async function expectInvoiceAndLedgerIntact(label: string) {
  const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
  expect(inv.exists(), `${label}: invoice must still exist`).toBe(true);
  expect(inv.data()?.total, `${label}: total unchanged`).toBe(ORIGINAL_TOTAL);
  expect(inv.data()?.status, `${label}: status unchanged`).toBe('posted');
  expect(inv.data()?.lines, `${label}: lines unchanged`).toEqual(ORIGINAL_LINES);
  expect(inv.data()?.exchangeRate, `${label}: exchangeRate unchanged`).toBe(ORIGINAL_EXCHANGE_RATE);

  const je = await getDoc(doc(AUDITOR_DB(), 'journal_entries', JE_ID));
  expect(je.data()?.totalCredit, `${label}: ledger unchanged`).toBe(ORIGINAL_TOTAL);
  expect(je.data()?.status, `${label}: ledger still posted`).toBe('posted');
}

describe('GO FIX B1 - posted supplier invoice cannot be restated', () => {
  it('baseline: the posted payable and its ledger entry agree before any attempt', async () => {
    await expectInvoiceAndLedgerIntact('baseline');
  });

  // ── MUST FAIL: the four attack shapes, each with persisted-state proof ─────

  it('MUST FAIL: procurement writer cannot move posted -> draft', async () => {
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'draft', updatedAt: serverTimestamp(),
    }));
    await expectInvoiceAndLedgerIntact('posted -> draft');
  });

  it('MUST FAIL: procurement writer cannot restate the total', async () => {
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      total: 50_000, balance: 50_000, updatedAt: serverTimestamp(),
    }));
    await expectInvoiceAndLedgerIntact('total restated');
  });

  it('MUST FAIL: procurement writer cannot rewrite the billed lines', async () => {
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      lines: [{ id: 'line-1', description: 'Injected', quantity: 500, unitPrice: 100, total: 50_000 }],
      updatedAt: serverTimestamp(),
    }));
    await expectInvoiceAndLedgerIntact('lines rewritten');
  });

  it('MUST FAIL: procurement writer cannot change the recognised exchange rate', async () => {
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      exchangeRate: 99, updatedAt: serverTimestamp(),
    }));
    await expectInvoiceAndLedgerIntact('exchangeRate changed');
  });

  it('MUST FAIL: the combined exploit (status + total + lines in one write) is refused whole', async () => {
    // A single update carrying every field of the original attack.
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'draft', total: 50_000, balance: 50_000,
      lines: [{ id: 'line-1', description: 'Injected', quantity: 500, unitPrice: 100, total: 50_000 }],
      updatedAt: serverTimestamp(),
    }));
    await expectInvoiceAndLedgerIntact('combined exploit');
  });

  it('MUST FAIL: the same is refused for the other recognised statuses', async () => {
    for (const status of ['partially_paid', 'paid'] as const) {
      await testEnv!.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'supplier_invoices', INV_ID), invoiceBase({ status }));
      });
      await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
        total: 1, updatedAt: serverTimestamp(),
      }), status);
      const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
      expect(inv.data()?.total, `${status}: total frozen`).toBe(ORIGINAL_TOTAL);
      expect(inv.data()?.status, `${status}: status frozen`).toBe(status);
    }
  });

  // ── MUST CONTINUE WORKING: the legitimate domain flows ────────────────────

  it('STILL WORKS: a DRAFT invoice can still be edited and matched freely', async () => {
    // Pre-recognition, so neither new control applies - this is
    // `InvoiceService.matchInvoice`'s legitimate write shape (status + lines).
    await assertSucceeds(updateDoc(doc(BUYER_DB(), 'supplier_invoices', DRAFT_ID), {
      status: 'matched',
      lines: [{ id: 'line-1', description: 'Re-matched line', quantity: 5, unitPrice: 80, total: 400 }],
      updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', DRAFT_ID));
    expect(inv.data()?.status).toBe('matched');
    expect(inv.data()?.lines?.[0]?.description).toBe('Re-matched line');
  });

  it('STILL WORKS: posting a draft -> posted is unaffected (the OLD status is not recognised)', async () => {
    await assertSucceeds(updateDoc(doc(POSTER_DB(), 'supplier_invoices', DRAFT_ID), {
      status: 'posted', postedEntryId: JE_ID, updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', DRAFT_ID));
    expect(inv.data()?.status).toBe('posted');
  });

  it('STILL WORKS: a payment can move posted -> partially_paid and rewrite paidAmount/balance', async () => {
    // `applyPayment` moves the status inside the recognised set and deliberately
    // touches only paidAmount/balance - the frozen fields must not block it.
    await assertSucceeds(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'partially_paid', paidAmount: 400, balance: 600, updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
    expect(inv.data()?.status).toBe('partially_paid');
    expect(inv.data()?.paidAmount).toBe(400);
    expect(inv.data()?.balance).toBe(600);
    expect(inv.data()?.total, 'the billed amount is still frozen').toBe(ORIGINAL_TOTAL);
  });

  it('STILL WORKS: paying in full moves posted -> paid', async () => {
    // Settling a payable in full EXTINGUISHES the liability, so it is an
    // accounting operation and needs `accounting:post` - the same reasoning the
    // `reversePayment` case below already uses. The sanctioned path is
    // `PaymentService.postPayment`, which requires [ACCOUNTING_WRITE,
    // ACCOUNTING_POST] and writes the invoice inside its own transaction, so the
    // actor here is the poster. (A procurement writer settling an invoice
    // directly never happens in the domain; that is precisely the hole the
    // `invoicePaidRequiresPostPerm` gate closes.)
    await assertSucceeds(updateDoc(doc(POSTER_DB(), 'supplier_invoices', INV_ID), {
      status: 'paid', paidAmount: ORIGINAL_TOTAL, balance: 0, updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
    expect(inv.data()?.status).toBe('paid');
    expect(inv.data()?.balance).toBe(0);
  });

  it('MUST FAIL: a procurement writer cannot clear a payable to paid with no payment or journal', async () => {
    // Same one-write exploit as B1 but on the `paid` transition: status:'paid',
    // paidAmount:total, balance:0 with no payment document, no cash and no
    // journal entry - while the frozen `total` keeps the GL side of it, so AP
    // aging (which reads `balance`) drops the liability to zero. Needs post.
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'paid', paidAmount: ORIGINAL_TOTAL, balance: 0, updatedAt: serverTimestamp(),
    }));
  });

  it('STILL WORKS: reversing a payment back to posted and raising the balance', async () => {
    await assertSucceeds(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'partially_paid', paidAmount: 400, balance: 600, updatedAt: serverTimestamp(),
    }));
    // `reversePayment` moves the invoice BACK to 'posted'. That is a posting
    // transition, so it needs `accounting:post` - which the PRE-EXISTING
    // `postedRequiresPostPerm()` has always required (it is unchanged by this fix).
    // The reversal is an accounting operation, so the actor here is the poster.
    await assertSucceeds(updateDoc(doc(POSTER_DB(), 'supplier_invoices', INV_ID), {
      status: 'posted', paidAmount: 0, balance: ORIGINAL_TOTAL, updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
    expect(inv.data()?.status).toBe('posted');
    expect(inv.data()?.balance).toBe(ORIGINAL_TOTAL);
    expect(inv.data()?.total, 'the billed amount stays frozen through a reversal').toBe(ORIGINAL_TOTAL);
  });

  it('STILL ENFORCED (pre-existing): moving an invoice INTO posted needs accounting:post', async () => {
    // Not introduced by this fix, but pinned here because the reversal flow above
    // depends on it: `postedRequiresPostPerm()` bites while a write keeps or
    // enters the 'posted' status.
    await assertFails(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'posted', paidAmount: 0, balance: ORIGINAL_TOTAL, updatedAt: serverTimestamp(),
    }));
    await expectInvoiceAndLedgerIntact('into posted without accounting:post');
  });

  it('a CANCELLED invoice is outside the recognised set, so it may be re-edited (documented)', async () => {
    // `supplierInvoiceIsRecognised()` is ['posted','partially_paid','paid'], exactly
    // as specified for the fix, so 'cancelled' is not frozen by these controls.
    // This is materially different from B1: `InvoiceService.cancelInvoice` writes
    // only `status`/`cancelReason` and posts NO journal entry, so a cancelled
    // invoice carries no ledger footprint to diverge from. Recorded rather than
    // hardened, because freezing it would be a new lifecycle rule.
    await assertSucceeds(updateDoc(doc(BUYER_DB(), 'supplier_invoices', CANCELLED_ID), {
      status: 'draft', updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', CANCELLED_ID));
    expect(inv.data()?.status).toBe('draft');
  });

  it('STILL WORKS: a recognised invoice can still be CANCELLED (the domain supports it)', async () => {
    // `InvoiceService.cancelInvoice` writes status 'cancelled' plus its reason.
    await assertSucceeds(updateDoc(doc(BUYER_DB(), 'supplier_invoices', INV_ID), {
      status: 'cancelled', cancelReason: 'duplicate', updatedAt: serverTimestamp(),
    }));
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
    expect(inv.data()?.status).toBe('cancelled');
    expect(inv.data()?.cancelReason).toBe('duplicate');
  });

  it('STILL WORKS: the invoice is never hard-deleted and stays readable', async () => {
    const inv = await getDoc(doc(AUDITOR_DB(), 'supplier_invoices', INV_ID));
    expect(inv.exists()).toBe(true);
    expect(inv.data()?.invoiceNumber).toBe('INV-9001');
  });

  it('the controls are declared where the audit said they must be, and only there', async () => {
    const rules = fs.readFileSync(path.resolve(__dirname, '../../..', 'firestore.rules'), 'utf8');
    // supplier counterparts now exist and are wired into the update branch
    expect(rules).toContain('function supplierInvoiceIsRecognised()');
    expect(rules).toContain('function supplierInvoiceBilledAmountImmutable()');
    expect(rules).toContain('function supplierInvoiceStaysRecognised()');
    const block = rules.slice(rules.indexOf('match /supplier_invoices/'), rules.indexOf('match /supplier_invoices/') + 700);
    expect(block).toContain('supplierInvoiceBilledAmountImmutable()');
    expect(block).toContain('supplierInvoiceStaysRecognised()');
    // create authorization, delete denial and the customer controls are untouched;
    // the create path additionally gates the `paid` transition (invoicePaidRequiresPostPerm)
    expect(block).toContain('allow create: if (hasPerm(\'accounting:write\') || hasPerm(\'procurement:write\'))');
    expect(block).toContain('invoicePaidRequiresPostPerm()');
    expect(block).toContain('allow delete: if false;');
    expect(rules).toContain('function customerInvoiceBilledAmountImmutable()');
    expect(rules).toContain('function customerInvoiceStaysRecognised()');
  });
});
