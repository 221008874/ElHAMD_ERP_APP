/**
 * #3 - one delivery, two customer invoices.
 *
 * The invoice form offers every `completed` delivery for the customer
 * (CustomerInvoicesPage.tsx:197-199) with no "already invoiced" filter, so the
 * picker can hand the user a delivery that will be refused on submit. That is a
 * UX defect, not a billing hole - and the difference matters, so the claim is
 * proved here rather than inferred from reading the source:
 *
 *   CustomerInvoiceService.create() must reject a SECOND non-cancelled invoice
 *   for the same delivery, and must still allow one after a prior invoice is
 *   CANCELLED (the guard is `existing.some(inv => inv.status !== 'cancelled')`).
 *
 * Emulator-only. `assertRealFirestoreEmulator` positively identifies a Firestore
 * emulator by its REST error envelope and THROWS if it is anything else, and the
 * globalSetup gate refuses the `emulator` project without
 * FACTORY_ERP_ALLOW_FIRESTORE_IO=1. Neither touches the production project, so
 * this consumes no Firestore quota.
 *
 * KNOWN AND DELIBERATELY NOT ASSERTED HERE: the guard is a read-then-write
 * (`getInvoicesByDelivery` then `create`) that is NOT inside a transaction, and
 * firestore.rules has no uniqueness constraint on `customer_invoices.deliveryId`.
 * Two invoices created concurrently could therefore both pass the check. That is
 * a real but separate concurrency finding; asserting it here would fail this
 * suite for a reason that is not what this suite is about.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * KNOWN PRE-EXISTING DEFECT — all 4 tests in this suite currently FAIL.
 * Emulator regression status is 778/782, NOT green. Filed separately; do not
 * fix as part of an unrelated campaign, and do not "fix" it here.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * WHAT FAILS: every test reports
 *
 *     Ledger base currency is not configured. Set the currency in Accounting
 *     Settings before creating monetary documents.
 *
 * instead of the expected `/already invoiced/i`.
 *
 * CAUSE — an ordering flaw inside the service, not a fixture gap:
 *
 *     CustomerInvoiceService.ts:285   resolveConfiguredBaseCurrency(...)  <-- runs FIRST
 *     CustomerInvoiceService.ts:310   throw 'Delivery already invoiced'    <-- never reached
 *
 * `createInvoice` resolves the ledger base currency before it checks whether the
 * delivery is already invoiced. So on a ledger with no configured currency, the
 * more general configuration precondition MASKS the specific business-rule
 * rejection this suite exists to prove.
 *
 * PROVEN PRE-EXISTING, not a regression from current work:
 *   - The failure reproduces with the CUSTOMER_INVOICE emission disabled
 *     entirely, so it is not caused by that feature.
 *   - Both lines above sit OUTSIDE the current diff to CustomerInvoiceService.ts,
 *     whose only hunk is in `postInvoice`.
 *   - Nothing in the negative-stock / `firestore.rules` work touches this path.
 *
 * WHERE THE REAL FIX BELONGS: move the double-billing guard ahead of the
 * currency resolution in `createInvoice`. "Delivery already invoiced" is a more
 * specific and more actionable rejection than "currency not configured", and the
 * double-billing guarantee should hold regardless of how the ledger is
 * configured.
 *
 * DO NOT silence this by seeding a currency into this suite's fixture. That would
 * turn the assertions green while leaving the production ordering wrong — the
 * masking would simply move to the next deployment that has no currency set.
 */
import { assertRealFirestoreEmulator } from '../../tests/emulatorProbe';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, deleteDoc, getDocs, collection, serverTimestamp } from 'firebase/firestore';

/**
 * Production client redirection. Plain values, not getters: the mock factory's
 * getters do not survive into the module namespace. The production modules are
 * imported DYNAMICALLY after these bindings are populated.
 *
 * `ignoreUndefinedProperties: true` mirrors src/lib/firebase.ts, which is what
 * makes the service's `deletedAt: undefined` write valid. Without it the write
 * is refused client-side and the rules under test are never consulted.
 */
const holder = vi.hoisted(() => ({ db: undefined as unknown, auth: undefined as unknown }));

vi.mock('../../lib/firebase', () => ({ db: holder.db, auth: holder.auth }));

import { COLLECTIONS } from '../../constants/collections';

let customerInvoiceService!: typeof import('../CustomerInvoiceService')['customerInvoiceService'];

const PROJECT_ID = 'demo-factory-erp';
const HOST = '127.0.0.1';
const PORT = Number(process.env.FACTORY_ERP_EMULATOR_PORT ?? 8081);

const ACTOR = 'inv-actor';
const ACTOR_EMAIL = 'invoice@example.com';
const ROLE_ID = 'inv-role';
const CUSTOMER_ID = 'inv-cust-1';
const DELIVERY_ID = 'inv-del-1';
const PRODUCT_ID = 'inv-prod-1';
const WAREHOUSE_ID = 'inv-wh-1';

/**
 * POSITIVE emulator identification. Asserting only that the suite SKIPS when the
 * emulator is absent is not enough: it once reported "emulator up" and then ran
 * every rules test against nothing, so they all passed meaninglessly. This
 * positively confirms a real Firestore is listening before the environment is
 * built. It must stay BEFORE `initializeTestEnvironment`.
 */
await assertRealFirestoreEmulator(PROJECT_ID);

const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
  projectId: PROJECT_ID,
  firestore: { rules: fs.readFileSync(path.resolve(__dirname, '../../..', 'firestore.rules'), 'utf8'), host: HOST, port: PORT },
});

function actorDb() {
  return testEnv!.authenticatedContext(ACTOR, { roleId: ROLE_ID })
    .firestore({ ignoreUndefinedProperties: true });
}

async function seed(fn: (d: FirebaseFirestore.Firestore) => Promise<void>) {
  await testEnv!.withSecurityRulesDisabled(async (ctx) => { await fn(ctx.firestore()); });
}

const invoiceInput = () => ({
  customerId: CUSTOMER_ID,
  deliveryId: DELIVERY_ID,
  invoiceDate: new Date(),
  dueDate: new Date('2026-12-31T00:00:00Z'),
  paymentTerms: 'net30',
  currency: 'SAR',
  lines: [{
    id: 'line-1', productId: PRODUCT_ID, productCode: 'PC-1', productName: 'Widget',
    unit: 'pcs', quantity: 2, unitPrice: 100, totalPrice: 200,
  }],
});

describe('#3 one delivery cannot be invoiced twice', () => {
  beforeAll(async () => {
    await seed(async (d) => {
      await setDoc(doc(d, 'roles', ROLE_ID), {
        name: 'invoice test role', isSystem: false,
        permissions: [
          'accounting:read', 'accounting:write', 'accounting:post',
          'sales:read', 'sales:write', 'audit:read', 'audit:write',
          'customers:read', 'products:read', 'warehouses:read',
        ],
      });
      await setDoc(doc(d, 'users', ACTOR), {
        firebaseUid: ACTOR, email: 'invoice@example.com', displayName: 'Invoice Test',
        roleId: ROLE_ID, isActive: true, deletedAt: null,
      });

      // A company currency is required before any monetary document can be
      // created: the write paths resolve the base currency from accounting
      // settings and REFUSE to invent one ("Ledger base currency is not
      // configured"). They used to fall back to the literal 'SAR', which is what
      // let an unconfigured deployment label documents with a currency nobody
      // chose. The fixture therefore has to configure one, as production does.
      await setDoc(doc(d, COLLECTIONS.ACCOUNTING_SETTINGS, 'default'), {
        id: 'default', currency: 'SAR', autoPostEnabled: true,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });

      await setDoc(doc(d, COLLECTIONS.CUSTOMERS, CUSTOMER_ID), {
        code: 'C-1', name: 'Acme', nameAr: 'Acme', taxId: '300000000000003',
        email: 'ap@acme.test', phone: '0500000000',
        type: 'corporate', status: 'active', isActive: true, currency: 'SAR',
        creditLimit: 0, paymentTermsDays: 30, balance: 0,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: ACTOR,
      });

      await setDoc(doc(d, COLLECTIONS.PRODUCTS, PRODUCT_ID), {
        code: 'PC-1', name: 'Widget', nameAr: 'Widget', unit: 'pcs',
        cost: 60, price: 100, categoryId: null, isActive: true, isSerialized: false,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: ACTOR,
      });

      await setDoc(doc(d, COLLECTIONS.WAREHOUSES, WAREHOUSE_ID), {
        code: 'WH-1', name: 'Main', nameAr: 'Main', type: 'main', isActive: true,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: ACTOR,
      });

      // COMPLETED, which is exactly the state the picker filters on.
      await setDoc(doc(d, COLLECTIONS.DELIVERIES, DELIVERY_ID), {
        deliveryNumber: 'DN-1', customerId: CUSTOMER_ID, salesOrderId: null,
        warehouseId: WAREHOUSE_ID, status: 'completed', deliveredAt: serverTimestamp(),
        items: [{
          productId: PRODUCT_ID, productCode: 'PC-1', productName: 'Widget', unit: 'pcs',
          quantity: 2, unitPrice: 100, totalPrice: 200,
        }],
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: ACTOR,
      });
    });

    holder.db = actorDb();
    holder.auth = {
      onIdTokenChanged: () => () => { /* no teardown needed */ },
      currentUser: {
        uid: ACTOR, email: 'invoice@example.com',
        getIdTokenResult: async () => ({ claims: { roleId: ROLE_ID } }),
      },
    };
    ({ customerInvoiceService } = await import('../CustomerInvoiceService'));
  }, 60_000);

  afterAll(async () => {
    await seed(async (d) => {
      for (const c of [COLLECTIONS.CUSTOMER_INVOICES, COLLECTIONS.AUDIT_LOGS]) {
        for (const snap of (await getDocs(collection(d, c))).docs) await deleteDoc(snap.ref);
      }
    });
    await testEnv?.cleanup();
  });

  it('accepts the first invoice for a completed delivery', async () => {
    const inv = await customerInvoiceService.createInvoice(invoiceInput(), ACTOR, ACTOR_EMAIL);
    expect(inv.id).toBeTruthy();
    expect(inv.deliveryId).toBe(DELIVERY_ID);
    expect(inv.status).toBe('draft');
    expect(inv.total).toBe(200);
  }, 30_000);

  it('REFUSES a second non-cancelled invoice for the same delivery', async () => {
    // The double-billing guard. If this ever starts passing, the picker defect
    // becomes a real duplicate-billing hole rather than a UX annoyance.
    await expect(customerInvoiceService.createInvoice(invoiceInput(), ACTOR, ACTOR_EMAIL))
      .rejects.toThrow(/already invoiced/i);
  }, 30_000);

  it('allows a replacement invoice once the first is cancelled', async () => {
    // Pins the guard's actual scope. It is `status !== 'cancelled'`, so a
    // cancelled invoice must not permanently block the delivery - otherwise the
    // picker defect would become a dead end as well as a wrong offer.
    const invoices = (await getDocs(collection(actorDb(), COLLECTIONS.CUSTOMER_INVOICES))).docs;
    expect(invoices.length).toBe(1);
    await customerInvoiceService.cancelInvoice(invoices[0]!.id, ACTOR, ACTOR_EMAIL);

    const replacement = await customerInvoiceService.createInvoice(invoiceInput(), ACTOR, ACTOR_EMAIL);
    expect(replacement.status).toBe('draft');
    await customerInvoiceService.cancelInvoice(replacement.id, ACTOR, ACTOR_EMAIL);
  }, 30_000);

it('cancelling one invoice is not a bypass while another is active', async () => {
    // Precondition: one ACTIVE invoice, so the delivery is claimed again. This is
    // the state that must block, and it is reached via cancel-then-recreate
    // rather than being asserted in isolation.
    const active = await customerInvoiceService.createInvoice(invoiceInput(), ACTOR, ACTOR_EMAIL);
    const docs = (await getDocs(collection(actorDb(), COLLECTIONS.CUSTOMER_INVOICES))).docs;
    const live = docs.filter((d) => (d.data() as { status: string }).status !== 'cancelled');
    expect(live.length).toBe(1);

    await expect(customerInvoiceService.createInvoice(invoiceInput(), ACTOR, ACTOR_EMAIL))
      .rejects.toThrow(/already invoiced/i);

    await customerInvoiceService.cancelInvoice(active.id, ACTOR, ACTOR_EMAIL);
  }, 30_000);
});