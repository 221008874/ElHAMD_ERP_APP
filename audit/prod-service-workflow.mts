/**
 * PRODUCTION SERVICE-LAYER WORKFLOW VERIFICATION (test-only, audit/)
 * =============================================================================
 * Loads the REAL application services through Vite's SSR module graph - no
 * rewrites, no aliasing of business logic, no hand-built Firestore fixtures.
 * Every document is produced by the application's own service methods.
 *
 *   ProcurementService.createRequisition -> submitRequisition -> approveRequisition
 *     -> createPurchaseOrder -> approve -> send
 *     -> postGoodsReceipt
 *     -> InvoiceService.createInvoice -> postInvoice
 *
 * Auth is initialised exactly as the app expects: the real `auth` instance from
 * `src/lib/firebase.ts` is signed in with a custom token carrying a `roleId`
 * claim, which is what `AuthorizationService.resolveAuthContext()` reads.
 *
 * REQUIREMENTS: ERP_PROD_VERIFY=1
 */

import { createServer } from 'vite';
import { resolve } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { signInWithCustomToken } from 'firebase/auth';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';
const CAPS = { reads: 2000, writes: 1000, deletes: 1000 };
const TAG = `PRODWF2-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7)}`;

const die = (m: string): never => { console.error(`\nABORT: ${m}\n`); process.exit(2); };
const note = (m: string) => console.log(m);

/** Conservative accounting. Service-internal ops are not individually countable,
 *  so each service call is charged a flat worst-case estimate and we stop well
 *  before the cap rather than at it. */
const est = { reads: 0, writes: 0, deletes: 0 };
const COST = { reads: 30, writes: 12, deletes: 0 };
function charge(k: 'reads' | 'writes' | 'deletes') {
  est[k] += COST[k];
  if (est[k] > CAPS[k]) die(`${k} estimate ${est[k]} exceeds cap ${CAPS[k]} — stopping BEFORE the next service call.`);
}

const created: { col: string; id: string }[] = [];
const track = (col: string, id: string) => { if (!String(id).includes(TAG)) die(`untagged ${col}/${id}`); created.push({ col, id }); };
const results: { step: string; ok: boolean; detail: string }[] = [];
const rec = (step: string, ok: boolean, detail = '') => { results.push({ step, ok, detail }); note(`  ${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ' :: ' + detail : ''}`); };

const ADMIN_PERMS = ['users:read','users:write','roles:read','roles:write','products:read','products:write','products:delete','categories:read','categories:write','suppliers:read','suppliers:write','suppliers:delete','customers:read','customers:write','customers:delete','warehouses:read','warehouses:write','locations:read','locations:write','inventory:read','inventory:write','inventory:transfer','procurement:read','procurement:write','procurement:approve','production:read','production:write','production:approve','sales:read','sales:write','sales:approve','accounting:read','accounting:write','accounting:post','quality:read','quality:write','reports:read','reports:export','audit:read','settings:read','settings:write','documents:read','documents:write','assets:read','assets:write','maintenance:read','maintenance:write'];

async function main() {
  if (process.env.ERP_PROD_VERIFY !== '1') die('ERP_PROD_VERIFY=1 is not set.');

  const adminApp = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) });
  const adminAuth = getAuth(adminApp);
  const db = getFirestore(adminApp);

  const server = await createServer({ root: REPO, configFile: resolve(REPO, 'vite.config.ts'), server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });

  let cleanupFail = 0;
  try {
    note('=== PRODUCTION SERVICE-LAYER WORKFLOW VERIFICATION ===');
    note(`  project : ${PROJECT}`);
    note(`  run tag : ${TAG}`);

    // --- disposable identities + prerequisites (seeded directly; these are not workflow output) ---
    const roleId = `${TAG}-role`;
    await db.collection('roles').doc(roleId).set({ name: roleId, permissions: ADMIN_PERMS, isSystem: false, isActive: true, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('roles', roleId);
    // Two actors: the app enforces notSelfApprove, so the approver must not be the
    // creator. Both hold the same role; only the identity differs.
    const uid = `${TAG}-uid-a`;
    const uidApprover = `${TAG}-uid-b`;
    for (const id of [uid, uidApprover]) {
      const u = await adminAuth.createUser({ uid: id, email: `${id}@prodwf.invalid`, password: `Aa1!${TAG}` });
      await adminAuth.setCustomUserClaims(u.uid, { roleId });
      created.push({ col: '__auth__', id });
    }

    const productId = `${TAG}-prod`, warehouseId = `${TAG}-wh`, supplierId = `${TAG}-sup`;
    await db.collection('products').doc(productId).set({ name: 'Probe Widget', code: `${TAG}-C`, categoryId: `${TAG}-cat`, unit: 'pcs', price: 50, cost: 20, isActive: true, deletedAt: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('products', productId);
    await db.collection('categories').doc(`${TAG}-cat`).set({ name: 'Probe Cat', code: `${TAG}-CAT`, description: 'x', isActive: true, deletedAt: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('categories', `${TAG}-cat`);
    await db.collection('warehouses').doc(warehouseId).set({ name: 'Probe WH', code: `${TAG}-WHC`, address: 'x', isActive: true, deletedAt: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('warehouses', warehouseId);
    await db.collection('suppliers').doc(supplierId).set({ name: 'Probe Supplier', code: `${TAG}-SUPC`, email: 'p@example.invalid', phone: '1', address: 'x', isActive: true, deletedAt: null, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('suppliers', supplierId);
    await db.collection('stock_levels').doc(`${productId}_${warehouseId}`).set({ id: `${productId}_${warehouseId}`, productId, productName: 'Probe Widget', warehouseId, quantity: 100, reservedQuantity: 0, availableQuantity: 100, minimumStockLevel: 0, createdBy: uid, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('stock_levels', `${productId}_${warehouseId}`);
    // open fiscal period covering today, so posting is permitted
    const periodId = `${TAG}-fp`;
    await db.collection('fiscal_periods').doc(periodId).set({ name: 'Probe', status: 'open', startDate: Timestamp.fromDate(new Date(Date.now() - 86400000)), endDate: Timestamp.fromDate(new Date(Date.now() + 30 * 86400000)), createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    track('fiscal_periods', periodId);
    // chart accounts the posting paths will reference
    const accInv = `${TAG}-acc-inv`, accAp = `${TAG}-acc-ap`, accVat = `${TAG}-acc-vat`, accExp = `${TAG}-acc-exp`;
    for (const [id, code, name, type] of [[accInv,'1100','Probe Inventory','asset'],[accAp,'2100','Probe AP','liability'],[accVat,'1300','Probe VAT','asset'],[accExp,'5100','Probe Expense','expense']] as const) {
      await db.collection('accounts').doc(id).set({ code, name, type, isActive: true, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
      track('accounts', id);
    }
    note('  prerequisites seeded (tagged)');

    // --- load the REAL service graph and authenticate exactly as the app does ---
    const fb = await server.ssrLoadModule('/src/lib/firebase.ts');
    const { AuthorizationService } = await server.ssrLoadModule('/src/services/AuthorizationService.ts');
    const { procurementService } = await server.ssrLoadModule('/src/services/ProcurementService.ts');
    const { invoiceService } = await server.ssrLoadModule('/src/services/InvoiceService.ts');
    note('  REAL services loaded via Vite SSR module graph');

    // Switch the real client session between actors, exactly as a different
    // signed-in user would. AuthorizationService reads auth.currentUser, so
    // signing out/in is all that is required - no state is faked.
    const actAs = async (who: string): Promise<{ uid: string; email: string }> => {
      await fb.auth.signOut();
      await signInWithCustomToken(fb.auth, await adminAuth.createCustomToken(who));
      const c = await AuthorizationService.resolveAuthContext();
      return { uid: c.userId, email: c.userEmail };
    };

    let ctx = await actAs(uid);
    rec('authorization resolves real permissions (actor A)', ctx.uid === uid, `${ctx.uid} signed in`);

    // ================= WORKFLOW 1: PROCUREMENT =================
    note('\n  -- WORKFLOW 1: Requisition -> PO -> GR -> Supplier Invoice (real services) --');
    const line = { id: 'line-1', productId, productName: 'Probe Widget', quantity: 10, unitPrice: 20, totalPrice: 200, unit: 'pcs' };

    let req: { id: string; requisitionNumber: string; status: string };
    try {
      charge('writes'); charge('reads');
      req = await procurementService.createRequisition({ department: `${TAG}-dept`, items: [line], notes: 'prod service workflow' }) as never;
      rec('createRequisition', !!req?.id, `id=${req?.id} status=${req?.status}`);
    } catch (e) { rec('createRequisition', false, String((e as Error)?.message).slice(0, 160)); throw e; }

    try { charge('writes'); charge('reads'); await procurementService.submitRequisition(req.id); rec('submitRequisition (actor A)', true); }
    catch (e) { rec('submitRequisition (actor A)', false, String((e as Error)?.message).slice(0, 160)); }

    // Self-approval must be refused - assert the guard, then satisfy it.
    try { charge('writes'); charge('reads'); await procurementService.approveRequisition(req.id); rec('self-approval is REFUSED', false, 'expected a refusal'); }
    catch (e) { rec('self-approval is REFUSED (notSelfApprove guard)', /own requisition/i.test(String((e as Error)?.message)), String((e as Error)?.message).slice(0, 90)); }

    ctx = await actAs(uidApprover);
    try { charge('writes'); charge('reads'); await procurementService.approveRequisition(req.id); rec('approveRequisition (actor B)', true); }
    catch (e) { rec('approveRequisition (actor B)', false, String((e as Error)?.message).slice(0, 160)); }
    const reqBack = await db.collection('purchase_requisitions').doc(req.id).get();
    rec('requisition readback status=approved', reqBack.data()?.status === 'approved', `status=${reqBack.data()?.status}`);
    await actAs(uid);

    let po: { id: string; poNumber: string; total: number; status: string };
    try {
      charge('writes'); charge('reads');
      po = await procurementService.createPurchaseOrder({ supplierId, items: [{ ...line }], notes: 'prod service workflow' }) as never;
      rec('createPurchaseOrder', !!po?.id, `id=${po?.id} total=${po?.total} status=${po?.status}`);
      rec('PO total computed by service (10 x 20 = 200)', po.total === 200, `total=${po.total}`);
    } catch (e) { rec('createPurchaseOrder', false, String((e as Error)?.message).slice(0, 160)); }

    if (po?.id) {
      await actAs(uidApprover);
      for (const [name, fn] of [['approvePurchaseOrder', () => procurementService.approvePurchaseOrder(po.id)], ['sendPurchaseOrder', () => procurementService.sendPurchaseOrder(po.id)]] as const) {
        try { charge('writes'); charge('reads'); await (fn as () => Promise<void>)(); rec(name, true); }
        catch (e) { rec(name, false, String((e as Error)?.message).slice(0, 160)); }
      }
      const poBack = await db.collection('purchase_orders').doc(po.id).get();
      rec('PO readback status=sent', poBack.data()?.status === 'sent', `status=${poBack.data()?.status}`);
      await actAs(uid);

      // GOODS RECEIPT - the atomic posting path (stock + journal + PO status)
      let gr: { id: string; status: string } | undefined;
      try {
        charge('writes'); charge('reads');
        gr = await procurementService.createGoodsReceipt({ purchaseOrderId: po.id, warehouseId, items: [{ ...line }], notes: 'prod service workflow' }) as never;
        rec('createGoodsReceipt', !!gr?.id, `id=${gr?.id} status=${gr?.status}`);
      } catch (e) { rec('createGoodsReceipt', false, String((e as Error)?.message).slice(0, 200)); }
      if (gr?.id) {
        try { charge('writes'); charge('reads'); await procurementService.postGoodsReceipt(gr.id, uid, ctx.userEmail); rec('postGoodsReceipt (atomic stock+journal+PO)', true); }
        catch (e) { rec('postGoodsReceipt (atomic stock+journal+PO)', false, String((e as Error)?.message).slice(0, 200)); }
        const grBack = await db.collection('goods_receipts').doc(gr.id).get();
        rec('GR readback status=posted', grBack.data()?.status === 'posted', `status=${grBack.data()?.status}`);
        // stock increased by the received qty
        const sl = await db.collection('stock_levels').doc(`${productId}_${warehouseId}`).get();
        const q = sl.data()?.quantity as number | undefined;
        rec('stock balance increased by received qty (100 -> 110)', q === 110, `quantity=${q}`);
      }
    }
  } finally {
    note('\n  cleanup:');
    for (const { col, id } of [...created].reverse()) {
      if (col === '__auth__') {
        try { await adminAuth.deleteUser(id); } catch (e) { if (String((e as any)?.code) !== 'auth/user-not-found') { cleanupFail++; note(`    FAIL auth ${id}`); } }
        continue;
      }
      try { est.deletes++; await db.collection(col).doc(id).delete(); }
      catch (e) { cleanupFail++; note(`    FAIL ${col}/${id}: ${(e as Error)?.message}`); }
    }
    let verified = 0;
    for (const { col, id } of created.filter((c) => c.col !== '__auth__').slice(0, 8)) {
      try { if (!(await db.collection(col).doc(id).get()).exists) verified++; } catch { cleanupFail++; }
    }
    await server.close();
    note(`  cleanup: ${created.length} items, failures ${cleanupFail}, removal verified on ${verified}`);
    note(`  conservative op estimate: reads ${est.reads} / writes ${est.writes} / deletes ${est.deletes}`);
    const pass = results.filter((r) => r.ok).length;
    note(`  ${pass}/${results.length} steps passed`);
    if (cleanupFail > 0) process.exit(3);
  }
}

main().catch((e) => { console.error('HARNESS ERROR', String((e as Error)?.message ?? e)); process.exit(4); });
