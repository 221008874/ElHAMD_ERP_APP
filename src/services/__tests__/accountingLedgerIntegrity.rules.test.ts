/**
 * Accounting ledger-integrity rules — the SAME three defects the production
 * reservation audit found, in the accounting surface. Each is the exact shape of
 * that P0: state that must be immutable was mutable, and a permission below the
 * one that owns the invariant could reach it, so a document could CLAIM a
 * financial outcome that no money/journal movement backs.
 *
 *  1. The accrual release ledger (`productRelease`) — a QUANTITY map whose values
 *     the rules language cannot shape-check — advanced on a posted entry by a
 *     plain `accounting:write` holder (the posted->posted accrual branch lacked
 *     the `accounting:post` its sibling required). It drives purchase-return
 *     headroom (`receivedQty - releasedQty`). Both real writers (postInvoice,
 *     postPurchaseReturn) already hold ACCOUNTING_POST, so the gate is free.
 *  2. A SETTLED payment could be restated in one write by demoting `posted ->
 *     draft` (the freeze was disarmed by the status change) — a permanent
 *     payment-vs-GL restatement with no way back.
 *  3. An invoice could reach `paid` with only procurement/sales write — clearing a
 *     liability/receivable (`balance:0`) with no payment, no cash, no journal,
 *     while the frozen `total` kept the GL side of it.
 *
 * These assert the rules themselves against a REAL Firestore emulator
 * (`assertRealFirestoreEmulator` throws rather than skipping, so a silent skip
 * can never read as a pass). Baselines are seeded with rules DISABLED to hold an
 * exact state; each actor then attempts the write through the rules, so a denial
 * is attributable to the guard under test and not to document noise.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initializeTestEnvironment, assertSucceeds, assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const PROJECT_ID = 'demo-factory-erp';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

let testEnv: RulesTestEnvironment | undefined;

/**
 * Actors are real identities; `firestore.rules` resolves permissions from the
 * `roleId` custom claim and fails closed on an inactive `users` document. The
 * `acctWriter` role (accounting:write WITHOUT accounting:post) is synthetic and
 * deliberate: no default seed role pairs them, but a CUSTOM role can, and the
 * rules must hold regardless of what roles an install happens to ship.
 */
const ACTORS = {
  acctWriter: 'ac-writer',
  acctPoster: 'ac-poster',
  procOfficer: 'po-officer',
  salesRep: 'sr-rep',
} as const;
type Actor = keyof typeof ACTORS;

const ROLES: Record<Actor, string[]> = {
  acctWriter: ['accounting:read', 'accounting:write'],
  acctPoster: ['accounting:read', 'accounting:write', 'accounting:post'],
  procOfficer: ['procurement:read', 'procurement:write'],
  salesRep: ['sales:read', 'sales:write'],
};
const ROLE_OF: Record<Actor, string> = {
  acctWriter: 'ac-writer-role',
  acctPoster: 'ac-poster-role',
  procOfficer: 'po-role',
  salesRep: 'sr-role',
};

const db = (a: Actor) =>
  testEnv!.authenticatedContext(ACTORS[a], { roleId: ROLE_OF[a] }).firestore();
const uid = (a: Actor) => ACTORS[a];

/** Per-run suffix: the emulator is a long-lived shared DB, not wiped per run. */
const RUN = `r${Date.now().toString(36)}`;
const P = (n: string) => `${n}-${RUN}`;

async function seedIdentities() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    for (const [a, perms] of Object.entries(ROLES) as Array<[Actor, string[]]>) {
      await setDoc(doc(d, 'roles', ROLE_OF[a]), {
        name: ROLE_OF[a], permissions: perms, isSystem: true, isActive: true,
      });
    }
    for (const a of Object.keys(ACTORS) as Actor[]) {
      await setDoc(doc(d, 'users', uid(a)), {
        firebaseUid: uid(a), email: `${a}@example.com`, displayName: a,
        roleId: ROLE_OF[a], isActive: true, deletedAt: null,
      });
    }
  });
}

/** A settled (posted) payment baseline — the `payments` rule has no schema gate,
 *  only the settlement guards, so this is exactly what those guards see. */
const PAYMENT_ID = P('pay');
async function seedPostedPayment() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'payments', PAYMENT_ID), {
      id: PAYMENT_ID, paymentNumber: P('PAY'), direction: 'receivable',
      amount: 1000, baseAmount: 1000, currency: 'EGP', exchangeRate: 1,
      accountId: 'acc-bank', valueDate: Timestamp.now(), paymentDate: Timestamp.now(),
      status: 'posted', paidAmount: 0, unallocatedAmount: 1000,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid('acctPoster'), deletedAt: null,
    });
  });
}

/** A recognised (posted) supplier invoice baseline. */
const SUPPLIER_ID = P('sup');
async function seedPostedSupplierInvoice() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'supplier_invoices', SUPPLIER_ID), {
      id: SUPPLIER_ID, invoiceNumber: P('SUP'), supplierId: 'sup-1', supplierName: 'Supplier',
      status: 'posted', total: 1000, paidAmount: 0, balance: 1000, currency: 'EGP', exchangeRate: 1,
      lines: [{ id: 'l1', productId: 'P1', quantity: 1, unitPrice: 1000, amount: 1000 }],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid('acctPoster'), deletedAt: null,
    });
  });
}

/** A recognised (posted) customer invoice baseline. */
const CUSTOMER_ID = P('cus');
async function seedPostedCustomerInvoice() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'customer_invoices', CUSTOMER_ID), {
      id: CUSTOMER_ID, invoiceNumber: P('CUS'), customerId: 'cus-1', customerName: 'Customer',
      status: 'posted', total: 1000, paidAmount: 0, balance: 1000, currency: 'EGP', exchangeRate: 1,
      lines: [{ id: 'l1', productId: 'P1', quantity: 1, unitPrice: 1000, amount: 1000 }],
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid('acctPoster'), deletedAt: null,
    });
  });
}

/** A posted purchase_receipt accrual baseline — the entry that carries
 *  `productRelease` / `reversedAmount`. Satisfies validJournalEntrySchema so the
 *  update reaches the accrual branch rather than failing on schema noise. */
const ACCRUAL_ID = P('je');
async function seedPostedAccrual() {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'journal_entries', ACCRUAL_ID), {
      id: ACCRUAL_ID, entryNumber: P('JE'), entryDate: Timestamp.now(), status: 'posted',
      sourceModule: 'procurement', sourceDocumentId: 'gr-1', sourceDocumentType: 'purchase_receipt',
      description: 'goods receipt accrual', currency: 'EGP',
      lines: [
        { id: 'l1', accountId: 'acc-inv', accountCode: '1141', accountName: 'Inventory', debit: 100, credit: 0 },
        { id: 'l2', accountId: 'acc-ap', accountCode: '2210', accountName: 'Payables', debit: 0, credit: 100 },
      ],
      totalDebit: 100, totalCredit: 100,
      periodId: 'fp-1', postedBy: uid('acctPoster'), postedAt: Timestamp.now(),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: uid('acctPoster'), deletedAt: null,
    });
  });
}

beforeAll(async () => {
  await assertRealFirestoreEmulator(PROJECT_ID);
  testEnv = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: { host: '127.0.0.1', port: PORT } });
  await seedIdentities();
});
afterAll(async () => { await testEnv?.cleanup(); });

describe('P0 · accrual release ledger (productRelease) requires accounting:post', () => {
  it('DENIES a plain accounting:write holder advancing productRelease on a posted accrual', async () => {
    await seedPostedAccrual();
    await assertFails(
      updateDoc(doc(db('acctWriter'), 'journal_entries', ACCRUAL_ID), {
        productRelease: { P1: { receivedQty: 1e9, releasedQty: 0, accrualValue: 100 } },
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('ALLOWS the sanctioned writer (postInvoice / postPurchaseReturn hold accounting:post)', async () => {
    await seedPostedAccrual();
    await assertSucceeds(
      updateDoc(doc(db('acctPoster'), 'journal_entries', ACCRUAL_ID), {
        productRelease: { P1: { receivedQty: 10, releasedQty: 4, accrualValue: 100 } },
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it('still CAPS reversedAmount at the entry total (existing monotonic/cap guards intact)', async () => {
    await seedPostedAccrual();
    // reversedAmount 1000 > totalDebit 100 -> capped, so denied for the cap too.
    await assertFails(
      updateDoc(doc(db('acctPoster'), 'journal_entries', ACCRUAL_ID), {
        reversedAmount: 1000, updatedAt: serverTimestamp(),
      }),
    );
  });

  it('STILL refuses a plain accounting:write holder rewinding reversedAmount', async () => {
    await seedPostedAccrual();
    await assertSucceeds(
      updateDoc(doc(db('acctPoster'), 'journal_entries', ACCRUAL_ID), {
        reversedAmount: 50, updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      updateDoc(doc(db('acctWriter'), 'journal_entries', ACCRUAL_ID), {
        reversedAmount: 0, updatedAt: serverTimestamp(),
      }),
    );
  });
});

describe('P1 · settled payment cannot be restated or demoted', () => {
  it('DENIES restating a posted payment amount by demoting it to draft (the one-write restatement)', async () => {
    await seedPostedPayment();
    await assertFails(
      updateDoc(doc(db('acctWriter'), 'payments', PAYMENT_ID), { status: 'draft', amount: 50000, baseAmount: 50000 }),
    );
  });

  it('DENIES demoting a posted payment to draft even with no amount change', async () => {
    await seedPostedPayment();
    await assertFails(updateDoc(doc(db('acctWriter'), 'payments', PAYMENT_ID), { status: 'draft' }));
  });

  it('DENIES restating the amount of a posted payment even for a posting holder', async () => {
    await seedPostedPayment();
    await assertFails(
      updateDoc(doc(db('acctPoster'), 'payments', PAYMENT_ID), { amount: 50000, baseAmount: 50000 }),
    );
  });

  it('ALLOWS a settled->settled transition that changes no amount (posted -> bounced)', async () => {
    await seedPostedPayment();
    await assertSucceeds(updateDoc(doc(db('acctPoster'), 'payments', PAYMENT_ID), { status: 'bounced' }));
  });

  it('ALLOWS reversePayment (posted -> reversed, amounts untouched)', async () => {
    await seedPostedPayment();
    await assertSucceeds(updateDoc(doc(db('acctPoster'), 'payments', PAYMENT_ID), { status: 'reversed' }));
  });
});

describe('P1 · reaching invoice `paid` requires accounting:post', () => {
  it('DENIES procurement:write clearing a supplier payable to paid with no payment/journal', async () => {
    await seedPostedSupplierInvoice();
    await assertFails(
      updateDoc(doc(db('procOfficer'), 'supplier_invoices', SUPPLIER_ID), {
        status: 'paid', paidAmount: 1000, balance: 0,
      }),
    );
  });

  it('ALLOWS the sanctioned settlement (postPayment holds accounting:post)', async () => {
    await seedPostedSupplierInvoice();
    await assertSucceeds(
      updateDoc(doc(db('acctPoster'), 'supplier_invoices', SUPPLIER_ID), {
        status: 'paid', paidAmount: 1000, balance: 0,
      }),
    );
  });

  it('DENIES sales:write clearing a customer receivable to paid', async () => {
    await seedPostedCustomerInvoice();
    await assertFails(
      updateDoc(doc(db('salesRep'), 'customer_invoices', CUSTOMER_ID), {
        status: 'paid', paidAmount: 1000, balance: 0,
      }),
    );
  });

  it('ALLOWS the sanctioned customer settlement (postPayment holds accounting:post)', async () => {
    await seedPostedCustomerInvoice();
    await assertSucceeds(
      updateDoc(doc(db('acctPoster'), 'customer_invoices', CUSTOMER_ID), {
        status: 'paid', paidAmount: 1000, balance: 0,
      }),
    );
  });

  it('STILL allows a partial settlement (posted -> partially_paid) without accounting:post', async () => {
    await seedPostedSupplierInvoice();
    await assertSucceeds(
      updateDoc(doc(db('procOfficer'), 'supplier_invoices', SUPPLIER_ID), {
        status: 'partially_paid', paidAmount: 400, balance: 600,
      }),
    );
  });
});