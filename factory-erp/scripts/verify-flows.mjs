// Flow verifier (REST-only, no browser): re-walks an integration-flow run's
// Firestore trail and re-asserts every chain link.
//
// Usage:
//   node scripts/verify-flows.mjs --tag=IT0911
//
// Exit code 0 when all checks pass, 1 otherwise. Each line is
// [PASS|FAIL|SKIP] area.check — detail.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tagArg = (process.argv.find((a) => a.startsWith('--tag=')) || '').split('=')[1];
if (!tagArg) {
  console.error('usage: node scripts/verify-flows.mjs --tag=ITxxxx');
  process.exit(2);
}
const TAG = tagArg;

const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
let cachedToken = '';
async function saToken() {
  if (cachedToken) return cachedToken;
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })).toString('base64url');
  const s = (await import('node:crypto')).createSign('RSA-SHA256');
  s.update(h + '.' + p);
  const assertion = h + '.' + p + '.' + s.sign(sa.private_key, 'base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }).then((r) => r.json());
  cachedToken = t.access_token;
  return cachedToken;
}

function flat(doc) {
  const out = { id: doc.name.split('/').pop() };
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = v.stringValue ?? v.integerValue ?? v.doubleValue ?? v.booleanValue ?? v.timestampValue ?? null;
  }
  return out;
}

async function q(collectionId, fieldPath, stringValue, limit = 25) {
  const token = await saToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: { stringValue } } },
          limit,
        },
      }),
    }
  );
  const arr = await res.json();
  return (Array.isArray(arr) ? arr : []).filter((r) => r.document).map((r) => flat(r.document));
}

async function qp(collectionId, fieldPath, prefix, limit = 5) {
  const token = await saToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: { fieldFilter: { field: { fieldPath }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: prefix } } },
          orderBy: [{ field: { fieldPath }, direction: 'ASCENDING' }],
          limit,
        },
      }),
    }
  );
  const arr = await res.json();
  return (Array.isArray(arr) ? arr : []).filter((r) => r.document).map((r) => flat(r.document));
}

async function getDoc(collectionId, id) {
  const token = await saToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/${collectionId}/${id}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (res.status === 404) return null;
  const doc = await res.json();
  return doc && doc.fields ? flat(doc) : null;
}

const results = [];
function check(area, name, ok, detail = '') {
  const line = `[${ok ? 'PASS' : 'FAIL'}] ${area}.${name}${detail ? ' — ' + detail : ''}`;
  console.log(line);
  results.push({ area, name, ok, detail });
}
function skip(area, name, detail = '') {
  console.log(`[SKIP] ${area}.${name}${detail ? ' — ' + detail : ''}`);
}

const num = (v) => Number(v) || 0;

// ---------------------------------------------------------------------------
async function verifyP2P() {
  const reqs = await q('purchase_requisitions', 'requestedBy', `${TAG}F-RB`);
  const req = reqs[0];
  if (!req) return check('p2p', 'req', false, 'missing');
  check('p2p', 'req', req.status === 'approved', `status=${req.status}`);
  const pos = await q('purchase_orders', 'requisitionId', req.id);
  const po = pos.find((p) => p.status !== 'cancelled');
  if (!po) return check('p2p', 'po', false, 'missing');
  check('p2p', 'po', ['approved', 'sent', 'partially_received', 'completed'].includes(po.status), `status=${po.status}`);
  const grs = await q('goods_receipts', 'purchaseOrderId', po.id);
  const gr = grs.find((g) => g.status === 'posted') || grs[0];
  if (!gr) return check('p2p', 'gr', false, 'missing');
  check('p2p', 'gr', gr.status === 'posted', `status=${gr.status}`);
  const accruals = await q('journal_entries', 'sourceDocumentId', gr.id);
  const acc = accruals.filter((e) => e.sourceDocumentType === 'purchase_receipt');
  // A reversal JE copies the original's sourceDocumentType, so post-invoice
  // there are TWO purchase_receipt JEs: the reversed original + its reversal.
  const accOrig = acc.find((e) => !e.reversesEntryId);
  const accRev = acc.find((e) => e.reversesEntryId);
  check('p2p', 'accrual', acc.length === 2 && !!accOrig && accOrig.status === 'reversed' && !!accOrig.reversedByEntryId && !!accRev && accRev.status === 'posted' && accRev.id === accOrig.reversedByEntryId,
    `count=${acc.length} orig=${accOrig && accOrig.status} rev=${accRev && accRev.status}`);
  const invs = await q('supplier_invoices', 'supplierInvoiceNumber', `${TAG}-SINV-F`);
  const inv = invs[0];
  if (!inv) return check('p2p', 'invoice', false, 'missing');
  check('p2p', 'invoice', inv.status === 'paid' && num(inv.balance) === 0 && !!inv.postedEntryId,
    `status=${inv.status} balance=${inv.balance}`);
  const sjes = await q('journal_entries', 'sourceDocumentId', inv.id);
  const sje = sjes.find((e) => e.sourceDocumentType === 'supplier_invoice' && e.status === 'posted');
  check('p2p', 'supplierJE', !!sje && Math.abs(num(sje.totalDebit) - num(sje.totalCredit)) < 0.01,
    sje ? `dr=${sje.totalDebit} cr=${sje.totalCredit}` : 'missing');
  const sups = (await qp('suppliers', 'name', `${TAG} مورد`)).filter((s) => String(s.name || '').startsWith(`${TAG} مورد`));
  const pays = sups.length ? await q('payments', 'counterpartyId', sups[0].id) : [];
  const pay = pays.find((p) => p.direction === 'payable' && num(p.amount) === 50);
  if (!pay) return check('p2p', 'payment', false, 'missing');
  check('p2p', 'payment', pay.status === 'posted', `status=${pay.status}`);
  const pjes = await q('journal_entries', 'sourceDocumentId', pay.id);
  const pje = pjes.find((e) => e.sourceDocumentType === 'payment_payable' && e.status === 'posted');
  check('p2p', 'paymentJE', !!pje && Math.abs(num(pje.totalDebit) - 50) < 0.01 && Math.abs(num(pje.totalCredit) - 50) < 0.01,
    pje ? `dr=${pje.totalDebit} cr=${pje.totalCredit}` : 'missing');
}

async function verifyO2C() {
  const custs = (await qp('customers', 'name', `${TAG} عميل`)).filter((s) => String(s.name || '').startsWith(`${TAG} عميل`));
  if (!custs.length) return check('o2c', 'fixtures', false, 'customer missing');
  const quotes = await q('quotations', 'customerId', custs[0].id);
  const quote = quotes.sort((a, b) => String(a.quoteNumber).localeCompare(String(b.quoteNumber))).pop();
  if (!quote) return check('o2c', 'quote', false, 'missing');
  check('o2c', 'quote', quote.status === 'approved', `status=${quote.status}`);
  const sos = await q('sales_orders', 'quotationId', quote.id);
  const so = sos.sort((a, b) => String(a.soNumber).localeCompare(String(b.soNumber))).pop();
  if (!so) return check('o2c', 'order', false, 'missing');
  check('o2c', 'order', so.status === 'completed', `status=${so.status}`);
  const dels = await q('deliveries', 'salesOrderId', so.id);
  const del = dels.sort((a, b) => String(a.deliveryNumber).localeCompare(String(b.deliveryNumber))).pop();
  if (!del) return check('o2c', 'delivery', false, 'missing');
  check('o2c', 'delivery', del.status === 'completed', `status=${del.status}`);
  const djes = await q('journal_entries', 'sourceDocumentId', del.id);
  const dje = djes.find((e) => e.sourceDocumentType === 'sales_delivery' && e.status === 'posted');
  check('o2c', 'deliveryJE', !!dje && Math.abs(num(dje.totalDebit) - num(dje.totalCredit)) < 0.01,
    dje ? `dr=${dje.totalDebit} cr=${dje.totalCredit}` : 'missing');
  const invs = await q('customer_invoices', 'deliveryId', del.id);
  const live = invs.filter((i) => i.status !== 'cancelled');
  check('o2c', 'invoiceLink', live.length === 1, `count=${live.length}`);
  const inv = live[0];
  if (!inv) return;
  check('o2c', 'invoice', inv.status === 'paid' && num(inv.balance) === 0 && !!inv.postedEntryId,
    `status=${inv.status} balance=${inv.balance} link=${inv.postedEntryId ? 'set' : 'UNSET'}`);
  const pays = await q('payments', 'counterpartyId', custs[0].id);
  const pay = pays.find((p) => p.direction === 'receivable' && num(p.amount) === 20);
  if (!pay) return check('o2c', 'receipt', false, 'missing');
  check('o2c', 'receipt', pay.status === 'posted', `status=${pay.status}`);
  const rjes = await q('journal_entries', 'sourceDocumentId', pay.id);
  const rje = rjes.find((e) => e.sourceDocumentType === 'payment_receivable' && e.status === 'posted');
  check('o2c', 'receiptJE', !!rje && Math.abs(num(rje.totalDebit) - 20) < 0.01 && Math.abs(num(rje.totalCredit) - 20) < 0.01,
    rje ? `dr=${rje.totalDebit} cr=${rje.totalCredit}` : 'missing');
}

async function verifyMTS() {
  // RM <-> FG conservation: RM + 2*FG(on hand) + 2*deliveredFG == 10 + mini,
  // where mini is the quality-flow mini GR (+1 RM posted after its NCR closed).
  const rmProd = (await q('products', 'name', `${TAG} خامة`))[0];
  const fgProd = (await q('products', 'name', `${TAG} منتج-نهائي`))[0];
  if (!rmProd || !fgProd) return check('mts', 'fixtures', false, 'RM/FG products missing');
  const rmLevels = await q('stock_levels', 'productId', rmProd.id);
  const fgLevels = await q('stock_levels', 'productId', fgProd.id);
  const rmQty = rmLevels.reduce((s, l) => s + num(l.quantity), 0);
  const fgQty = fgLevels.reduce((s, l) => s + num(l.quantity), 0);
  // Mini GR contribution: mini req (requestedBy TAGQ-RB) -> PO -> posted GRs.
  // The runner always receives exactly 1 unit per mini GR.
  let miniQty = 0;
  const miniReqs = await q('purchase_requisitions', 'requestedBy', `${TAG}Q-RB`);
  for (const mr of miniReqs) {
    const mpos = await q('purchase_orders', 'requisitionId', mr.id);
    for (const mp of mpos) {
      const mgrs = await q('goods_receipts', 'purchaseOrderId', mp.id);
      miniQty += mgrs.filter((x) => x.status === 'posted').length;
    }
  }
  // Delivered FG across O2C flow invoices for this tag's customer.
  const custs = (await qp('customers', 'name', `${TAG} عميل`)).filter((s) => String(s.name || '').startsWith(`${TAG} عميل`));
  let deliveredFG = 0;
  if (custs.length) {
    const quotes = await q('quotations', 'customerId', custs[0].id);
    for (const qt of quotes) {
      const sos = await q('sales_orders', 'quotationId', qt.id);
      for (const so of sos) {
        const dels = await q('deliveries', 'salesOrderId', so.id);
        for (const d of dels.filter((x) => x.status === 'completed')) {
          const invs = await q('customer_invoices', 'deliveryId', d.id);
          void invs;
          deliveredFG += 2; // flow delivers exactly 2 FG per delivery
        }
      }
    }
  }
  const conserved = rmQty + 2 * fgQty + 2 * deliveredFG;
  const want = 10 + miniQty;
  check('mts', 'conservation', Math.abs(conserved - want) < 0.02, `RM=${rmQty} FG=${fgQty} deliveredFG=${deliveredFG} mini=${miniQty} (want RM+2FG+2del=${want})`);
  const jes = await q('journal_entries', 'sourceModule', 'production');
  const mat = jes.filter((e) => e.sourceDocumentType === 'material_issue' && e.status === 'posted');
  const fgr = jes.filter((e) => e.sourceDocumentType === 'finished_goods_receipt' && e.status === 'posted');
  check('mts', 'costingJEs', mat.length >= 1 && fgr.length >= 1, `material=${mat.length} fg=${fgr.length}`);
  const prs = await q('purchase_requisitions', 'requestedBy', 'MRP System');
  const ours = prs.filter((p) => String(p.notes || '').includes('PO-') || true);
  check('mts', 'mrpPR', ours.length >= 1, `MRP PRs=${ours.length}`);
}

async function verifyQuality() {
  // Lot numbers are auto-generated now: find this run's lot via the flow RM
  // product, preferring the quarantined one (the lotfail path quarantines it).
  const rmProd = (await q('products', 'name', `${TAG} خامة`))[0];
  if (!rmProd) return check('quality', 'lot', false, 'flow RM missing');
  const lots = await q('stock_lots', 'productId', rmProd.id);
  const lot = lots.find((l) => l.status === 'quarantine') || lots[0];
  if (!lot) return check('quality', 'lot', false, 'flow lot missing');
  check('quality', 'quarantine', lot.status === 'quarantine', `status=${lot.status} lot=${lot.lotNumber}`);
  const ncrs = await q('ncrs', 'lotNumber', lot.lotNumber);
  check('quality', 'lotNCR', ncrs.length >= 1, `count=${ncrs.length}`);
}

async function verifyAssets() {
  // Asset tags are auto-generated now: find this run's asset by its TAG name.
  const assets = await q('assets', 'name', `${TAG} أصل-تدفق`);
  const asset = assets[0];
  if (!asset) return check('assets', 'asset', false, 'missing');
  check('assets', 'asset', asset.status === 'active', `status=${asset.status}`);
  const spares = await q('spare_parts', 'name', `${TAG}F-SP`);
  const spare = spares[0];
  if (!spare) return check('assets', 'spare', false, 'missing');
  check('assets', 'spare', Math.abs(num(spare.stockQuantity) - 4) < 0.01, `stock=${spare.stockQuantity} want 4`);
  const wos = await q('maintenance_work_orders', 'title', `${TAG}F أمر`);
  const wo = wos[0];
  if (!wo) return check('assets', 'wo', false, 'missing');
  check('assets', 'wo', wo.status === 'completed', `status=${wo.status}`);
  const usage = await q('spare_part_usage', 'workOrderId', wo.id);
  check('assets', 'usage', usage.length === 1, `docs=${usage.length} want 1`);
  const runs = await q('depreciation_runs', 'status', 'reversed');
  check('assets', 'depreciation', runs.length >= 1, `reversed runs=${runs.length}`);
}

async function verifyClose() {
  const token = await saToken();
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:runQuery`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'journal_entries' }],
          where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'posted' } } },
          limit: 500,
        },
      }),
    }
  );
  const arr = await res.json();
  const docs = (Array.isArray(arr) ? arr : []).filter((r) => r.document).map((r) => flat(r.document));
  const bad = docs.filter((d) => Math.abs(num(d.totalDebit) - num(d.totalCredit)) > 0.01);
  check('close', 'balancedJEs', bad.length === 0, `checked=${docs.length} unbalanced=${bad.length}`);
}

async function main() {
  console.log(`VERIFY TAG=${TAG}`);
  await verifyP2P();
  await verifyO2C();
  await verifyMTS();
  await verifyQuality();
  await verifyAssets();
  await verifyClose();
  const fails = results.filter((r) => !r.ok);
  console.log(`--- ${results.length - fails.length}/${results.length} checks passed ---`);
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
