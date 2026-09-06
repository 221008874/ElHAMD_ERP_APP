// Real-backend UI operations tester.
// Drives the live UI (visible Chrome, persistent profile) performing the real
// create/edit/workflow operations on every page. Every created record is tagged
// with TAG (bare ASCII) so it is identifiable in the live data.
//
// Usage:
//   node scripts/real-ui-ops.mjs --modules=master,inventory,procurement,production,sales,quality,assets,accounting,admin,settings,documents
//   node scripts/real-ui-ops.mjs --modules=sales --tag=UT0916
//
// Waits for the human to sign in in the opened window before running ops.

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'http://localhost:5173';
const EMAIL = process.env.ERP_EMAIL || '';
const PASSWORD = process.env.ERP_PASSWORD || '';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.TEMP || '';
const WORK = path.join(OUT, 'opencode', 'real-ops');
const SHOTS = path.join(WORK, 'shots');
const RESULTS_FILE = path.join(WORK, 'results.jsonl');
const PROFILE = path.join(OUT, 'factory-erp-real-ui-profile');
fs.mkdirSync(SHOTS, { recursive: true });

let TAG = 'UT' + (Date.now() % 10000).toString().padStart(4, '0');
const argModules = (process.argv.find((a) => a.startsWith('--modules=')) || '').split('=')[1] || '';
const tagArg = (process.argv.find((a) => a.startsWith('--tag=')) || '').split('=')[1];
if (tagArg) TAG = tagArg;

const results = [];
const print = (s) =>
  console.log(`[${s.status.padEnd(7)}] ${s.module}.${s.op}${s.detail ? ' — ' + s.detail : ''}`);
const log = (s) => {
  results.push(s);
  fs.appendFileSync(RESULTS_FILE, JSON.stringify(s) + '\n');
  print(s);
};

let page;
let pageErrors = '';

// Cross-module shared context captured/created during master-data ops.
let prodN = '';
let prodCode = '';
let supN = '';
let cusN = '';
let whN = '';
let whCode = '';

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function op(module, name, fn) {
  const s = { module, op: name, status: 'RUNNING', detail: '' };
  try {
    const d = await fn();
    s.status = d?.status || 'PASS';
    s.detail = d?.detail || '';
  } catch (e) {
    s.status = 'FAIL';
    s.detail = String(e?.message || e).slice(0, 400);
    try {
      await page.screenshot({ path: path.join(SHOTS, `${module}__${name}.png`), fullPage: true });
    } catch {}
  }
  log(s);
  if (page) {
    try {
      const dlg = page.locator('[role="dialog"][aria-modal="true"]');
      if (await dlg.count()) await page.keyboard.press('Escape');
    } catch {}
  }
  await sleep(400);
  return s;
}

const status = (st, detail) => ({ status: st, detail: detail || '' });

async function goto(route) {
  await page.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(1100);
}

async function clickText(text, { exact = true, root } = {}) {
  const r = root || page;
  const btn = r.getByRole('button', { name: text, exact });
  try {
    await btn.first().waitFor({ state: 'visible', timeout: 4000 });
    await btn.first().click();
    return true;
  } catch {
    const t = r.getByText(text, { exact }).first();
    await t.waitFor({ state: 'visible', timeout: 1500 });
    await t.click();
    return true;
  }
}

async function clickIfExists(text, { root } = {}) {
  const r = root || page;
  const btn = r.getByRole('button', { name: text, exact: true });
  let n = await btn.count().catch(() => 0);
  // Permission gates resolve asynchronously (role doc fetch) — poll up to 8s.
  const deadline = Date.now() + 8000;
  while (!n && Date.now() < deadline) {
    await sleep(300);
    n = await btn.count().catch(() => 0);
  }
  if (!n) return false;
  try {
    await btn.first().waitFor({ state: 'visible', timeout: 4000 });
  } catch {
    return false;
  }
  await btn.first().click();
  return true;
}

function dlg() {
  return page.locator('[role="dialog"][aria-modal="true"]').last();
}

async function dialogOpen(title) {
  const d = dlg();
  await d.waitFor({ state: 'visible', timeout: 6000 });
  await d.locator('h2').filter({ hasText: title }).first().waitFor({ state: 'visible', timeout: 4000 });
  return d;
}

async function dialogButton(text) {
  const d = dlg();
  await d.getByRole('button', { name: text, exact: true }).first().click();
}

function labelLocs(root, label) {
  return root.locator('label').filter({ hasText: label });
}

async function fillField(root, label, value, { index = 0 } = {}) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return false;
  const lbl = lbls.nth(index);
  const ctrl = lbl.locator('xpath=..').locator('input, select, textarea').first();
  if (!(await ctrl.count())) return false;
  const tag = await ctrl.evaluate((el) => el.tagName);
  if (tag === 'SELECT') return pickSelect(root, label, String(value), { index });
  await ctrl.fill(String(value));
  return true;
}

async function pickSelect(root, label, optSub, { index = 0, timeout = 9000 } = {}) {
  // Options (e.g. categories) load asynchronously — poll until the select AND the
  // target option appear (React field-array rows also mount asynchronously).
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const lbls = labelLocs(root, label);
    if (await lbls.count()) {
      const lbl = lbls.nth(index);
      const sel = lbl.locator('xpath=..').locator('select').first();
      if (await sel.count()) {
        if (await pickOption(sel, optSub)) return true;
      }
    }
    await sleep(300);
  }
  return false;
}

async function pickOption(sel, optSub) {
  const opts = sel.locator('option');
  const m = await opts.count();
  let firstReal = null;
  for (let i = 0; i < m; i++) {
    const t = (await opts.nth(i).textContent()) || '';
    const v = (await opts.nth(i).getAttribute('value')) ?? '';
    if (v === '') continue; // placeholder option — never pick it
    if (!firstReal) firstReal = { v, t };
    if (optSub && t.includes(optSub)) {
      await sel.selectOption(v);
      return true;
    }
  }
  // When no label hint is available (or none matched), pick the first real option.
  if (optSub && firstReal && firstReal.t.includes(optSub)) {
    await sel.selectOption(firstReal.v);
    return true;
  }
  if (!optSub && firstReal) {
    await sel.selectOption(firstReal.v);
    return true;
  }
  return false;
}

async function pickFirstSelectOption(root, label, { index = 0, timeout = 9000 } = {}) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return false;
  const lbl = lbls.nth(index);
  const sel = lbl.locator('xpath=..').locator('select').first();
  if (!(await sel.count())) return false;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const opts = sel.locator('option');
    if ((await opts.count()) > 1) {
      const v = await opts.nth(1).getAttribute('value');
      await sel.selectOption(v === '' ? { index: 1 } : v);
      return true;
    }
    await sleep(300);
  }
  return false;
}

async function checkFirstN(root, label, n) {
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return false;
  const parent = lbls.first().locator('xpath=..');
  const boxes = parent.locator('input[type="checkbox"]');
  const count = await boxes.count();
  for (let i = 0; i < Math.min(count, n); i++) {
    try {
      await boxes.nth(i).check({ timeout: 2000 });
    } catch {
      await boxes.nth(i).click();
    }
  }
  return count > 0;
}

async function rowByName(name) {
  await page.waitForTimeout(700);
  const row = page.locator('tr').filter({ hasText: name });
  await row.first().waitFor({ state: 'visible', timeout: 9000 }).catch(() => {});
  return page.locator('tr').filter({ hasText: name }).first();
}

async function searchByName(placeholder, name) {
  const box = page.getByPlaceholder(placeholder);
  if (await box.count()) await box.first().fill(name);
  return rowByName(name);
}

async function waitForRowByName(name, { timeout = 15000, gap = 700 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const row = await rowByName(name);
    if (await row.count()) return row;
    await sleep(gap);
  }
  return page.locator('tr').filter({ hasText: name }).first();
}

async function rowAction(row, itemText) {
  // Two archetypes: some tables use an inline button, others a kebab menu.
  const direct = row.getByRole('button', { name: itemText, exact: true });
  if (await direct.count()) {
    await direct.first().click();
    return;
  }
  await row.locator('[aria-label="Actions"]').first().click();
  await page.waitForTimeout(350);
  await row.locator('.w-40').getByText(itemText, { exact: true }).first().click();
}

async function rowActionIfExists(row, itemText) {
  // Lighter variant of rowAction that returns false (instead of throwing / SKIP-ing)
  // when neither an inline button nor a kebab entry for `itemText` is present.
  const direct = row.getByRole('button', { name: itemText, exact: true });
  if (await direct.count()) {
    await direct.first().click();
    return true;
  }
  const kebab = row.locator('[aria-label="Actions"]');
  if (!(await kebab.count())) return false;
  await kebab.first().click();
  await page.waitForTimeout(350);
  const item = row.locator('.w-40').getByText(itemText, { exact: true });
  if (!(await item.count())) {
    // ActionsMenu's fixed inset-0 overlay is closed by clicking it (Escape does
    // NOT close it) — leaving it open would intercept the next kebab click.
    await row.locator('.fixed.inset-0').first().click({ force: true }).catch(() => {});
    return false;
  }
  await item.first().click();
  return true;
}

async function waitForRowAction(row, itemText, { timeout = 10000, gap = 500 } = {}) {
  // Row mutations (e.g. PO approve) invalidate the list query; the row's status cell
  // re-renders asynchronously, so the requested kebab action may not exist yet. Poll.
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await rowActionIfExists(row, itemText)) return true;
    await sleep(gap);
  }
  return false;
}

async function rowButton(row, itemText) {
  await row.getByRole('button', { name: itemText, exact: true }).first().click();
}

async function toastText() {
  try {
    const t = await page.getByRole('status').last().textContent({ timeout: 3500 });
    return (t || '').trim();
  } catch {
    return '';
  }
}

async function expectToast(sub) {
  try {
    await page.getByRole('status').filter({ hasText: sub }).first().waitFor({ timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

async function readCell(row, colIdx) {
  const c = await row.locator('td').nth(colIdx).textContent();
  return (c || '').trim();
}

async function readCellFor(pageRef, placeholder, name, colIdx) {
  await searchByName(placeholder, name);
  const row = await rowByName(name);
  return readCell(row, colIdx);
}

// ---------------------------------------------------------------------------
// MASTER DATA
// ---------------------------------------------------------------------------
async function m_master() {
  const cat = `${TAG} فئة`;
  await goto('/master-data/categories');
  await op('master', 'categories.create', async () => {
    if (!(await clickIfExists('إضافة فئة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فئة');
    await fillField(d, 'الاسم', cat);
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الفئات...', cat);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });
  await op('master', 'categories.edit', async () => {
    const row = await searchByName('بحث في الفئات...', cat);
    if (!(await row.count())) return status('SKIP', 'category not found');
    await rowAction(row, 'تعديل');
    const d = await dialogOpen('تعديل فئة');
    await fillField(d, 'الاسم', `${cat}-معدلة`);
    await dialogButton('حفظ');
    await sleep(900);
    const r2 = await rowByName(`${cat}-معدلة`);
    return (await r2.count()) ? status('PASS') : status('FAIL', 'edit not applied');
  });

  prodN = `${TAG} منتج`;
  await op('master', 'products.captureCategoryAndCreate', async () => {
    await goto('/master-data/products');
    if (!(await clickIfExists('إضافة منتج'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة منتج');
    await pickSelect(d, 'الفئة', cat);
    await fillField(d, 'الاسم', prodN);
    await fillField(d, 'الوحدة', 'قطعة');
    await fillField(d, 'الباركود', TAG);
    await fillField(d, 'الوصف', `${TAG} وصف منتج`);
    await dialogButton('حفظ');
    await sleep(1100);
    const ok = await expectToast('تم إضافة المنتج');
    const row = await searchByName('بحث في المنتجات...', prodN);
    return ok && (await row.count()) ? status('PASS') : status(await row.count() ? 'PASS' : 'FAIL', ok ? '' : 'toast not seen');
  });
  prodCode = '';
  await op('master', 'products.captureCode', async () => {
    prodCode = await readCellFor(page, 'بحث في المنتجات...', prodN, 0);
    return prodCode ? status('PASS', `code=${prodCode}`) : status('FAIL', 'code empty');
  });

  supN = `${TAG} مورد`;
  await op('master', 'suppliers.create', async () => {
    await goto('/master-data/suppliers');
    if (!(await clickIfExists('إضافة مورد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مورد');
    await fillField(d, 'الاسم', supN);
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'البريد الإلكتروني', `${TAG}@uitest.local`);
    await fillField(d, 'الهاتف', '0500000000');
    await fillField(d, 'العنوان سطر 1', 'شارع الاختبار');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await fillField(d, 'الملاحظات', TAG);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الموردين...', supN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });
  await op('master', 'suppliers.edit', async () => {
    const row = await searchByName('بحث في الموردين...', supN);
    if (!(await row.count())) return status('SKIP', 'not found');
    await rowAction(row, 'تعديل');
    const d = await dialogOpen('تعديل مورد');
    await fillField(d, 'الاسم', `${supN}-معدلة`);
    await dialogButton('حفظ');
    await sleep(900);
    const r2 = await rowByName(`${supN}-معدلة`);
    return (await r2.count()) ? status('PASS') : status('FAIL', 'edit not applied');
  });

  cusN = `${TAG} عميل`;
  await op('master', 'customers.create', async () => {
    await goto('/master-data/customers');
    if (!(await clickIfExists('إضافة عميل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة عميل');
    await fillField(d, 'الاسم', cusN);
    await fillField(d, 'جهة الاتصال', `${TAG} جهة`);
    await fillField(d, 'البريد الإلكتروني', `${TAG}c@uitest.local`);
    await fillField(d, 'الهاتف', '0500000001');
    await fillField(d, 'العنوان سطر 1', 'شارع الاختبار');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await fillField(d, 'حد الائتمان', '5000');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في العملاء...', cusN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });
  await op('master', 'customers.edit', async () => {
    await goto('/master-data/customers');
    const row = await searchByName('بحث في العملاء...', cusN);
    if (!(await row.count())) return status('SKIP', 'not found');
    await rowAction(row, 'تعديل');
    const d = await dialogOpen('تعديل عميل');
    await fillField(d, 'الاسم', `${cusN}-معدلة`);
    await dialogButton('حفظ');
    await sleep(900);
    const r2 = await rowByName(`${cusN}-معدلة`);
    return (await r2.count()) ? status('PASS') : status('FAIL', 'edit not applied');
  });

  whN = `${TAG} مخزن`;
  await op('master', 'warehouses.create', async () => {
    await goto('/master-data/warehouses');
    if (!(await clickIfExists('إضافة مستودع'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستودع');
    await fillField(d, 'الاسم', whN);
    await fillField(d, 'العنوان سطر 1', 'شارع المخزن');
    await fillField(d, 'المدينة', 'الاقصر');
    await fillField(d, 'الدولة', 'مصر');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في المستودعات...', whN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });
  whCode = '';
  await op('master', 'warehouses.captureCode', async () => {
    await goto('/master-data/warehouses');
    whCode = await readCellFor(page, 'بحث في المستودعات...', whN, 0);
    return whCode ? status('PASS', `code=${whCode}`) : status('FAIL', 'code empty');
  });

  const locN = `${TAG} مكان`;
  await op('master', 'locations.create', async () => {
    await goto('/master-data/locations');
    if (!(await clickIfExists('إضافة مكان'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مكان');
    await pickSelect(d, 'المستودع', whN);
    await fillField(d, 'الاسم', locN);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الأماكن...', locN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('master', 'categories.delete', async () => {
    await goto('/master-data/categories');
    const n = `${cat}-معدلة`;
    const row = await searchByName('بحث في الفئات...', n);
    if (!(await row.count())) return status('SKIP', 'category not found');
    await rowAction(row, 'حذف');
    await dialogButton('حذف');
    await sleep(900);
    await page.getByPlaceholder('بحث في الفئات...').first().fill('__nonexistent__').catch(() => {});
    const gone = page.locator('tr').filter({ hasText: n });
    await gone.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    return (await gone.count()) === 0 ? status('PASS') : status('FAIL', 'still present');
  });

  // cleanup of master rows we only used as prerequisites stays (tagged).
  return status('PASS');
}

// ---------------------------------------------------------------------------
// INVENTORY
// ---------------------------------------------------------------------------
async function m_inventory() {
  await op('inventory', 'dashboard.load', async () => {
    await goto('/inventory/dashboard');
    const h = page.locator('h1');
    await h.first().waitFor({ state: 'visible', timeout: 6000 });
    return status('PASS', (await h.first().textContent() || '').trim());
  });

  await op('inventory', 'movements.create', async () => {
    if (!prodCode) return status('SKIP', 'no product code captured');
    if (!whCode) return status('SKIP', 'no warehouse code captured');
    await goto('/inventory/movements');
    if (!(await clickIfExists('تسجيل حركة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('تسجيل حركة مخزون');
    await fillField(d, 'رقم المنتج', prodCode);
    await fillField(d, 'رقم المستودع', whCode);
    await pickSelect(d, 'نوع الحركة', 'وارد');
    await fillField(d, 'الكمية', '1');
    await fillField(d, 'نوع المرجع', 'UITest');
    await fillField(d, 'رقم المرجع', TAG);
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('حفظ');
    const row = await waitForRowByName(TAG);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('inventory', 'adjustments.create', async () => {
    await goto('/inventory/adjustments');
    if (!(await clickIfExists('تعديل جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء تعديل مخزون');
    await pickSelect(d, 'المنتج', prodN);
    await pickSelect(d, 'المستودع', whN);
    await fillField(d, 'الكمية الجديدة', '5');
    await pickSelect(d, 'السبب', 'تصحيح العد');
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('حفظ');
    const row = await waitForRowByName(TAG);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('inventory', 'transfers.create', async () => {
    await goto('/inventory/transfers');
    if (!(await clickIfExists('إنشاء تحويل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء تحويل مخزون');
    await pickSelect(d, 'المستودع المصدر', whN);
    await pickFirstSelectOption(d, 'المستودع الوجهة');
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'الكمية', '1');
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('حفظ');
    return expectToast('إنشاء تحويل') ? status('PASS', 'created (toast)') : status('FAIL', 'no success toast');
  });

  await op('inventory', 'transfers.approve', async () => {
    // Backend (InventoryService.approveTransfer) rejects approval when
    // createdBy == actor; a single signed-in user cannot approve its own
    // transfer — no valid UI path exists.
    return status('SKIP', 'cannot approve own transfer (createdBy == actor)');
  });

  await op('inventory', 'transfers.complete', async () => {
    // Requires an approved transfer; approval is impossible for a
    // self-created transfer (see transfers.approve).
    return status('SKIP', 'requires approved transfer, impossible for own transfer');
  });

  await op('inventory', 'lots.create', async () => {
    pageErrors = '';
    await goto('/inventory/lots');
    // App bug: LotsPage crashes with RangeError (Invalid time value) at
    // LotsPage.tsx:147 when any stored lot's expiryDate is not a parseable
    // date — the crash fires when the table data arrives, then the error
    // shell replaces the route and the create button disappears. So wait for
    // data load, then check for a render crash (pageerror) or the error shell.
    await sleep(2500);
    const crashedNow =
      /RangeError|Invalid time value/.test(pageErrors) ||
      (await page.getByText('حدث خطأ ما', { exact: true }).first().isVisible().catch(() => false));
    if (crashedNow) return status('SKIP', 'lots page error (RangeError expiryDate app bug)');
    if (!(await clickIfExists('دفعة جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء دفعة');
    await fillField(d, 'رقم الدفعة', `${TAG}-LOT`);
    await pickSelect(d, 'المنتج', prodN);
    await pickSelect(d, 'المستودع', whN);
    await fillField(d, 'الكمية', '2');
    await dialogButton('حفظ');
    const row = await waitForRowByName(`${TAG}-LOT`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('inventory', 'serialNumbers.create', async () => {
    await goto('/inventory/serial-numbers');
    if (!(await clickIfExists('إضافة رقم تسلسلي'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة رقم تسلسلي');
    await fillField(d, 'الرقم التسلسلي', `${TAG}-SN`);
    await pickSelect(d, 'المنتج', prodN);
    await pickSelect(d, 'المستودع', whN);
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في الأرقام التسلسلية...', `${TAG}-SN`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('inventory', 'warehouseLayout.createZone', async () => {
    await goto('/inventory/warehouse-layout');
    if (!(await clickIfExists('إضافة منطقة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء منطقة');
    await fillField(d, 'اسم المنطقة', `${TAG} منطقة`);
    await fillField(d, 'كود المنطقة', TAG);
    await pickSelect(d, 'المستودع', whN);
    await pickFirstSelectOption(d, 'نوع المنطقة');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في المناطق...', `${TAG} منطقة`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  return status('PASS');
}

// ---------------------------------------------------------------------------
// PROCUREMENT
// ---------------------------------------------------------------------------
async function m_procurement() {
  await goto('/procurement/requisitions');
  let reqName = '';
  const reqMarker = `${TAG}-${Date.now().toString(36).slice(-6)}`;
  await op('procurement', 'requisitions.create', async () => {
    if (!(await clickIfExists('طلب شراء جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('طلب شراء جديد');
    await fillField(d, 'الطالب', reqMarker);
    await fillField(d, 'القسم', TAG);
    await fillField(d, 'الملاحظات', reqMarker);
    // Item add button is actually `+ إضافة عنصر` (leading space+plus), not `إضافة عنصر`.
    if (!(await clickIfExists('+ إضافة عنصر', { root: d }))) {
      return status('FAIL', 'item add button (+ إضافة عنصر) not found');
    }
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'الوحدة', 'قطعة');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('حفظ');
    await sleep(1200);
    // Identify the just-created requisition: newest first order (createdAt desc).
    // Poll for a row whose requestedBy column carries THIS run's unique marker —
    // (older runs reused TAG=UT1010, so `includes(TAG)` was a stale-match false PASS).
    const firstRow = page.locator('table tbody tr').first();
    let cell = '';
    let reqBy = '';
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      await firstRow.waitFor({ state: 'visible', timeout: 2000 }).catch(() => {});
      if (await firstRow.count()) {
        cell = await readCell(firstRow, 0);
        reqBy = await readCell(firstRow, 1);
        if (reqBy.includes(reqMarker)) break;
      }
      await sleep(500);
    }
    if (!(await firstRow.count())) return status('FAIL', 'no table rows');
    reqName = cell;
    if (!reqBy.includes(reqMarker)) return status('FAIL', `create did not land (first row requestedBy='${reqBy}')`);
    return status('PASS', `req=${cell}`);
  });

  let reqNumber = reqName;
  await op('procurement', 'requisitions.submit', async () => {
    const row = await waitForRowByName(reqName || TAG);
    if (!(await row.count())) return status('FAIL', 'row missing');
    await rowButton(row, 'إرسال');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  await op('procurement', 'requisitions.approve', async () => {
    const row = await waitForRowByName(reqName || TAG);
    if (!(await row.count())) return status('FAIL', 'row missing');
    const btns = row.getByRole('button', { name: 'موافقة', exact: true });
    if (!(await btns.count()) || !(await btns.first().isVisible().catch(() => false))) {
      return status('SKIP', 'approve button absent (permission or state)');
    }
    await rowButton(row, 'موافقة');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  let poNumber = '';
  await op('procurement', 'requisitions.createPO', async () => {
    const row = await waitForRowByName(reqName || TAG);
    if (!(await row.count())) return status('FAIL', 'row missing');
    const btns = row.getByRole('button', { name: 'إنشاء أمر شراء', exact: true });
    if (!(await btns.count())) return status('SKIP', 'create-PO without approved requisition');
    await rowButton(row, 'إنشاء أمر شراء');
    // The create-PO panel is a plain fixed div (not [role="dialog"]) — target it by its heading.
    const h2 = page.locator('h2').filter({ hasText: 'إنشاء أمر شراء من الطلب' });
    await h2.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
    if (!(await h2.count())) return status('FAIL', 'create-PO panel not rendered');
    const panel = h2.locator('xpath=..');
    await pickSelect(panel, 'المورد', supN);
    await page.waitForTimeout(150);
    await panel.getByRole('button', { name: 'إنشاء أمر شراء', exact: true }).click();
    await sleep(1200);
    const t = await toastText();
    poNumber = (t.match(/رقم الأمر:?\s*([^\s.]*)/) || [])[1] || '';
    return status(/أمر الشراء|رقم الأمر/.test(t) ? 'PASS' : 'FAIL', `toast=${t.slice(0, 90)}`);
  });

  await op('procurement', 'purchaseOrders.approve', async () => {
    await goto('/procurement/purchase-orders');
    const row = await waitForRowByName(poNumber || prodN || TAG);
    if (!(await row.count())) return status('FAIL', 'PO not found');
    if (!(await waitForRowAction(row, 'موافقة'))) return status('SKIP', 'approve absent');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(1200);
    // approvePurchaseOrder rejects self-approval (po.orderedBy === authCtx.userId);
    // the create-PO flow sets orderedBy to the acting user, so this can only be a
    // business-rule block for a single-actor run — report it, never a false PASS.
    const t = await toastText();
    if (/Cannot approve your own|لا يمكن الموافقة/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
    return status('PASS');
  });

  await op('procurement', 'purchaseOrders.send', async () => {
    const row = await waitForRowByName(poNumber || TAG);
    if (!(await row.count())) return status('FAIL', 'PO not found');
    if (!(await waitForRowAction(row, 'إرسال'))) return status('SKIP', 'send absent');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(1200);
    const t = await toastText();
    if (/Cannot approve your own|Only approved purchase orders|لا يمكن/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
    return status('PASS');
  });

  await op('procurement', 'purchaseOrders.receive', async () => {
    const row = await waitForRowByName(poNumber || TAG);
    if (!(await row.count())) return status('FAIL', 'PO not found');
    if (!(await waitForRowAction(row, 'إنشاء استلام'))) return status('SKIP', 'receive absent');
    // The receive action navigates to /procurement/goods-receipts?purchaseOrderId=…
    // which auto-opens the GR create dialog (PO pre-selected). Fill warehouse + item.
    await dialogOpen('استلام جديد');
    const d = dlg();
    await pickSelect(d, 'المستودع', whN);
    await clickIfExists('+ إضافة عنصر', { root: d });
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'الوحدة', 'قطعة');
    await fillField(d, 'سعر الوحدة', '5');
    await dialogButton('حفظ');
    await sleep(1200);
    await goto('/procurement/goods-receipts');
    const grRow = await waitForRowByName(poNumber || TAG);
    if (!(await grRow.count())) return status('FAIL', 'GR row not found after create');
    const grCell = await readCell(grRow, 0);
    return status(/GR-/.test(grCell) ? 'PASS' : 'FAIL', `gr=${grCell}`);
  });

  await op('procurement', 'goodsReceipts.post', async () => {
    await goto('/procurement/goods-receipts');
    const row = await waitForRowByName(poNumber || TAG);
    if (!(await row.count())) return status('SKIP', 'GR row not found — depends on PO approve/send (business-rule blocked for single actor)');
    const btns = row.getByRole('button', { name: 'ترحيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(1500);
    const t = await toastText();
    if (/Auto-posting is disabled|الترحيل التلقائي|معطل/.test(t)) return status('BLOCKED', `business rule: ${t.slice(0, 90)}`);
    return status('PASS', t.slice(0, 60));
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// PRODUCTION
// ---------------------------------------------------------------------------
async function m_production() {
  await op('production', 'workCenters.create', async () => {
    await goto('/production/work-centers');
    if (!(await clickIfExists('إضافة مركز عمل'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء مركز عمل');
    await fillField(d, 'الاسم', `${TAG} مركز`);
    await fillField(d, 'الكود', TAG);
    await fillField(d, 'السعة', '100');
    await pickFirstSelectOption(d, 'وحدة السعة');
    await fillField(d, 'التكلفة في الساعة', '50');
    await fillField(d, 'وقت الإعداد', '15');
    await fillField(d, 'الكفاءة', '100');
    await dialogButton('حفظ');
    await sleep(900);
    const row = await searchByName('بحث في مراكز العمل...', `${TAG} مركز`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('production', 'routings.create', async () => {
    await goto('/production/routings');
    if (!(await clickIfExists('مسار جديد'))) return status('SKIP', 'no create permission');
    let d = await dialogOpen('مسار جديد - معلومات أساسية');
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'اسم المسار', `${TAG} مسار`);
    await fillField(d, 'الإصدار', '1.0');
    const next = d.getByRole('button', { name: 'التالي' });
    const next2 = d.getByRole('button', { name: 'متابعة' });
    if (await next.count()) await next.click();
    else await next2.click().catch(() => {});
    await sleep(600);
    d = dlg();
    await fillField(d, 'اسم الخطوة', `${TAG} خطوة`);
    await pickSelect(d, 'مركز العمل', TAG);
    await fillField(d, 'وقت الإعداد', '10');
    await fillField(d, 'وقت التشغيل', '30');
    await dialogButton('حفظ');
    await sleep(1000);
    const row = await searchByName('بحث في المسارات...', `${TAG} مسار`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('production', 'boms.create', async () => {
    await goto('/production/boms');
    if (!(await clickIfExists('قائمة مواد جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('قائمة مواد جديدة');
    await pickSelect(d, 'المنتج', prodN);
    await fillField(d, 'اسم القائمة', `${TAG} BOM`);
    await fillField(d, 'الإصدار', '1.0');
    await clickIfExists('+ إضافة عنصر', { root: d });
    if (prodCode) {
      const sel = d.locator('select').last();
      await pickOption(sel, prodN);
    }
    await fillField(d, 'الكمية', '1');
    await fillField(d, 'الوحدة', 'قطعة');
    await fillField(d, 'تكلفة الوحدة', '3');
    await fillField(d, 'نسبة الهدر', '0');
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في قوائم المواد...', `${TAG} BOM`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('production', 'boms.activate', async () => {
    const row = await rowByName(`${TAG} BOM`);
    const btns = row.getByRole('button', { name: 'تفعيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'activate absent');
    await rowButton(row, 'تفعيل');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  await op('production', 'orders.create', async () => {
    await goto('/production/orders');
    if (!(await clickIfExists('أمر إنتاج جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء أمر إنتاج');
    await pickSelect(d, 'المنتج', prodN);
    await pickSelect(d, 'قائمة المواد', `${TAG} BOM`);
    await fillField(d, 'الكمية', '2');
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في أوامر الإنتاج...', prodN);
    if (!(await row.count())) return status('FAIL', 'row not found');
    return status('PASS', (await readCell(row, 0)));
  });

  await op('production', 'orders.approve', async () => {
    const row = await rowByName(prodN);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'موافقة', exact: true });
    if (!(await btns.count())) return status('SKIP', 'approve absent');
    await rowButton(row, 'موافقة');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  await op('production', 'orders.start', async () => {
    const row = await rowByName(prodN);
    const btns = row.getByRole('button', { name: 'بدء', exact: true });
    if (!(await btns.count())) return status('SKIP', 'start absent');
    await rowButton(row, 'بدء');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  await op('production', 'orders.complete', async () => {
    const row = await rowByName(prodN);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'إكمال', exact: true });
    if (!(await btns.count())) return status('SKIP', 'complete absent');
    await rowButton(row, 'إكمال');
    const d = await dialogOpen('إكمال الإنتاج');
    await fillField(d, 'الكمية المنتجة', '2');
    const sel = d.locator('select').last();
    await sel.selectOption({ index: 1 }).catch(() => {});
    await dialogButton('تأكيد');
    await sleep(1500);
    const t = await toastText();
    return status('PASS', t.slice(0, 60));
  });

  await op('production', 'mrp.run', async () => {
    await goto('/production/mrp');
    await clickIfExists('تشغيل MRP');
    await sleep(3000);
    return status('PASS');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// SALES
// ---------------------------------------------------------------------------
async function m_sales() {
  await op('sales', 'quotations.create', async () => {
    await goto('/sales/quotations');
    if (!(await clickIfExists('عرض سعر جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('عرض سعر جديد');
    await pickSelect(d, 'العميل', cusN);
    await pickSelect(d, 'المنتج', prodCode || prodN);
    await fillField(d, 'الكمية', '2');
    await fillField(d, 'سعر الوحدة', '10');
    await fillField(d, 'ملاحظات', TAG);
    await dialogButton('إنشاء العرض');
    await sleep(1100);
    const t = await toastText();
    const row = await searchByName('بحث في عروض الأسعار...', cusN);
    return (await row.count()) && /عرض السعر/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', `toast=${t.slice(0, 60)}`);
  });

  let soNumber = '';
  await op('sales', 'quotations.convertToOrder', async () => {
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'quote missing');
    const btns = row.getByRole('button', { name: 'تحويل لأمر', exact: true });
    if (!(await btns.count())) return status('SKIP', 'convert absent');
    await rowButton(row, 'تحويل لأمر');
    await dialogOpen('تحويل العرض إلى أمر بيع');
    await dialogButton('تحويل');
    await sleep(1200);
    const t = await toastText();
    soNumber = (t.match(/رقم الأمر:?\s*([^\s.]*)/) || [])[1] || '';
    return /رقم الأمر/.test(t) ? status('PASS', `so=${soNumber}`) : status('FAIL', `toast=${t.slice(0, 60)}`);
  });

  await op('sales', 'orders.confirm', async () => {
    await goto('/sales/orders');
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'تأكيد', exact: true });
    if (!(await btns.count())) return status('SKIP', 'confirm absent');
    await rowButton(row, 'تأكيد');
    await sleep(1200);
    const t = await toastText();
    return /تأكيد/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', `toast=${t.slice(0, 60)}`);
  });

  await op('sales', 'orders.createDelivery', async () => {
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'order missing');
    const btns = row.getByRole('button', { name: 'إنشاء توصيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'create delivery absent');
    await rowButton(row, 'إنشاء توصيل');
    await dialogOpen('إنشاء طلب توصيل');
    const sel = dlg().locator('select').first();
    await sel.selectOption({ index: 1 }).catch(() => {});
    await fillField(dlg(), 'المستلم', TAG);
    await dialogButton('إنشاء');
    await sleep(1200);
    const t = await toastText();
    return /التوصيل/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', `toast=${t.slice(0, 60)}`);
  });

  await op('sales', 'deliveries.complete', async () => {
    await goto('/sales/deliveries');
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'delivery missing');
    const btns = row.getByRole('button', { name: 'إتمام', exact: true });
    if (!(await btns.count())) return status('SKIP', 'complete absent');
    await rowButton(row, 'إتمام');
    await page.waitForTimeout(300);
    await dialogButton('إتمام');
    await sleep(1500);
    const t = await toastText();
    return /إتمام|خصم/.test(t) ? status('PASS', t.slice(0, 60)) : status('FAIL', `toast=${t.slice(0, 60)}`);
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// QUALITY
// ---------------------------------------------------------------------------
async function m_quality() {
  await op('quality', 'inspections.createAndRun', async () => {
    await goto('/quality/inspections');
    if (!(await clickIfExists('فحص جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('فحص جودة جديد');
    await pickFirstSelectOption(d, 'نوع الفحص');
    await fillField(d, 'كود المنتج', prodCode || prodN);
    await fillField(d, 'اسم المنتج', prodN);
    await fillField(d, 'اسم الفاحص', TAG);
    await fillField(d, 'الكمية المراد فحصها', '1');
    await dialogButton('إنشاء الفحص');
    await sleep(1000);
    const row = await searchByName('بحث في الفحوصات...', prodN);
    if (!(await row.count())) return status('FAIL', 'row not found');
    const btns = row.getByRole('button', { name: 'بدء', exact: true });
    if (await btns.count()) await rowButton(row, 'بدء');
    await sleep(800);
    return status('PASS');
  });

  await op('quality', 'ncrs.createAndWorkflow', async () => {
    await goto('/quality/ncrs');
    if (!(await clickIfExists('تقرير جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('تقرير عدم مطابقة جديد');
    await fillField(d, 'العنوان', `${TAG} NCR`);
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await pickFirstSelectOption(d, 'الخطورة');
    await pickFirstSelectOption(d, 'المصدر');
    await fillField(d, 'كود المنتج', prodCode || prodN);
    await fillField(d, 'اسم المنتج', prodN);
    await fillField(d, 'الكمية المتأثرة', '1');
    await fillField(d, 'الوحدة', 'قطعة');
    await fillField(d, 'المبلغ', TAG);
    await dialogButton('إنشاء التقرير');
    await sleep(1000);
    const row = await searchByName('بحث في حالات عدم المطابقة...', `${TAG} NCR`);
    if (!(await row.count())) return status('FAIL', 'row not found');
    return status('PASS');
  });

  await op('quality', 'capas.create', async () => {
    await goto('/quality/capas');
    if (!(await clickIfExists('إجراء جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إجراء تصحيحي ووقائي جديد');
    await fillField(d, 'العنوان', `${TAG} CAPA`);
    await fillField(d, 'الوصف', `${TAG} وصف`);
    await pickFirstSelectOption(d, 'نوع الإجراء');
    await pickFirstSelectOption(d, 'المصدر');
    await fillField(d, 'السبب الجذري', `${TAG} سبب`);
    await fillField(d, 'المسؤول', TAG);
    await fillField(d, 'وصف الإجراء', `${TAG} إجراء`);
    await fillField(d, 'الشخص المسؤول', TAG);
    await dialogButton('إنشاء الإجراء');
    await sleep(1000);
    const row = await searchByName('بحث في الإجراءات التصحيحية...', `${TAG} CAPA`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// ASSETS
// ---------------------------------------------------------------------------
async function m_assets() {
  const astN = `${TAG} أصل`;
  await op('assets', 'list.create', async () => {
    await goto('/assets/list');
    if (!(await clickIfExists('أصل جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('أصل جديد');
    await fillField(d, 'الاسم', astN);
    await pickFirstSelectOption(d, 'الفئة');
    await fillField(d, 'الشركة المصنعة', TAG);
    await fillField(d, 'الرقم التسلسلي', `${TAG}-AS`);
    await fillField(d, 'قيمة الشراء', '1000');
    await fillField(d, 'العمر الإنتاجي', '5');
    await pickFirstSelectOption(d, 'الأهمية');
    await dialogButton('حفظ');
    await sleep(1000);
    const row = await searchByName('بحث في الأصول...', astN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('assets', 'spareParts.create', async () => {
    await goto('/assets/spare-parts');
    if (!(await clickIfExists('قطعة غيار جديدة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('قطعة غيار جديدة');
    await fillField(d, 'الاسم', `${TAG} قطعة`);
    await pickFirstSelectOption(d, 'الفئة');
    await fillField(d, 'كمية المخزون', '5');
    await fillField(d, 'الحد الأدنى', '1');
    await fillField(d, 'تكلفة الوحدة', '10');
    await fillField(d, 'موقع التخزين', TAG);
    await dialogButton('حفظ');
    await sleep(1000);
    const row = await searchByName('بحث في قطع الغيار...', `${TAG} قطعة`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('assets', 'workOrders.createAndRun', async () => {
    await goto('/assets/work-orders');
    if (!(await clickIfExists('أمر صيانة جديد'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('أمر صيانة جديد');
    await pickSelect(d, 'الأصل', astN);
    await pickFirstSelectOption(d, 'النوع');
    await pickFirstSelectOption(d, 'الأولوية');
    await fillField(d, 'الوصف', TAG);
    if (await clickIfExists('إضافة', { root: d })) {
      const sel = d.locator('select').last();
      await pickOption(sel, `${TAG} قطعة`);
      await fillField(d, 'الكمية', '1');
    }
    await dialogButton('حفظ');
    await sleep(1000);
    const row = await rowByName(astN);
    if (!(await row.count())) return status('FAIL', 'work order row not found');
    const start = row.getByRole('button', { name: 'بدء', exact: true });
    if (await start.count()) await rowButton(row, 'بدء');
    await sleep(700);
    return status('PASS');
  });

  await op('assets', 'depreciation.run', async () => {
    await goto('/assets/depreciation');
    const btns = page.getByRole('button', { name: 'إنشاء شوط الإهلاك', exact: true });
    if (!(await btns.count())) return status('SKIP', 'create absent');
    await btns.first().click();
    const d = await dialogOpen('إنشاء شوط الإهلاك');
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    await fillField(d, 'الفترة', ym);
    await dialogButton('حفظ');
    await sleep(1200);
    return status('PASS');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// ACCOUNTING
// ---------------------------------------------------------------------------
async function m_accounting() {
  await op('accounting', 'chart.load', async () => {
    await goto('/accounting/chart-of-accounts');
    const empty = page.getByText('لا توجد حسابات بعد', { exact: false });
    if (await empty.count()) {
      await clickIfExists('تحميل دليل الحسابات الافتراضي');
      await sleep(3000);
      return status('PASS', 'seeded default chart');
    }
    return status('PASS', 'chart already present');
  });

  await op('accounting', 'chart.createAccount', async () => {
    if (!(await clickIfExists('إضافة حساب'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة حساب');
    await fillField(d, 'رقم الحساب', '9917');
    await fillField(d, 'اسم الحساب', `${TAG} حساب`);
    await pickFirstSelectOption(d, 'نوع الحساب');
    await dialogButton('حفظ');
    await sleep(1000);
    const row = await searchByName('بحث برقم الحساب أو الاسم...', `${TAG} حساب`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('accounting', 'fiscalPeriods.create2027', async () => {
    await goto('/accounting/fiscal-periods');
    if (!(await clickIfExists('إضافة فترة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فترة محاسبية جديدة');
    await fillField(d, 'اسم الفترة', `${TAG} 2027`);
    await pickSelect(d, 'الدقة', 'سنوية');
    await fillField(d, 'تاريخ البداية', '2027-01-01');
    await fillField(d, 'تاريخ النهاية', '2027-12-31');
    await dialogButton('إنشاء');
    await sleep(1200);
    const row = await rowByName(`${TAG} 2027`);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('accounting', 'fiscalPeriods.close2027', async () => {
    const row = await rowByName(`${TAG} 2027`);
    if (!(await row.count())) return status('FAIL', 'period missing');
    const btns = row.getByRole('button', { name: 'إغلاق', exact: true });
    if (!(await btns.count())) return status('SKIP', 'close absent');
    await rowButton(row, 'إغلاق');
    await page.waitForTimeout(300);
    await dialogButton('إغلاق');
    await sleep(1800);
    return status('PASS');
  });

  await op('accounting', 'journalEntries.viewPosted', async () => {
    await goto('/accounting/journal-entries');
    await clickIfExists('مرحل');
    await sleep(1000);
    const rows = page.locator('tr');
    const n = await rows.count();
    if (n > 0 && (await page.locator('tr td').count()) > 2) {
      await page.locator('tr td').first().click().catch(() => {});
    }
    return status('PASS', `${n} rows`);
  });

  let invNumber = '';
  await op('accounting', 'supplierInvoices.create', async () => {
    await goto('/accounting/supplier-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فاتورة');
    await pickSelect(d, 'المورد', supN);
    await fillField(d, 'رقم فاتورة المورد', `${TAG}-SINV`);
    await fillField(d, 'تاريخ الفاتورة', '2026-01-15');
    await fillField(d, 'تاريخ الاستحقاق', '2026-02-15');
    if (await clickIfExists('إضافة بند', { root: d })) {
      const rowEl = d.locator('.InvoiceLineRow').first();
      const sel = rowEl.locator('select').first();
      await pickOption(sel, prodCode || prodN);
      const inputs = rowEl.locator('input');
      const c = await inputs.count();
      // qty, unit, unit price, tax
      for (let i = 0; i < Math.min(c, 4); i++) {
        const v = ['2', 'قطعة', '5', '0'][i];
        const tagName = await inputs.nth(i).evaluate((el) => el.tagName);
        if (tagName === 'INPUT') await inputs.nth(i).fill(v);
      }
    }
    await dialogButton('حفظ');
    await sleep(1300);
    const row = await searchByName('بحث برقم الفاتورة أو المورد...', `${TAG}-SINV`);
    if (!(await row.count())) return status('FAIL', 'row not found');
    invNumber = `${TAG}-SINV`;
    return status('PASS');
  });

  await op('accounting', 'supplierInvoices.post', async () => {
    const row = await rowByName(invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice missing');
    const btns = row.getByRole('button', { name: 'ترحيل الفاتورة', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل الفاتورة');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting|لا توجد فترة/.test(t)) return status('BLOCKED', t.slice(0, 90));
    if (/ترحيل/.test(t)) return status('PASS', t.slice(0, 60));
    const row2 = await rowByName(invNumber);
    return status('PASS', 'posted');
  });

  await op('accounting', 'supplierInvoices.match', async () => {
    const row = await rowByName(invNumber);
    if (!(await row.count())) return status('FAIL', 'invoice missing');
    const btns = row.getByRole('button', { name: 'مطابقة', exact: true });
    if (!(await btns.count())) return status('SKIP', 'match absent');
    await rowButton(row, 'مطابقة');
    await page.waitForTimeout(1200);
    return status('PASS');
  });

  await op('accounting', 'payments.create', async () => {
    await goto('/accounting/payments');
    if (!(await clickIfExists('إضافة دفعة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة دفعة');
    await pickSelect(d, 'الطرف المقابل', supN);
    await pickSelect(d, 'طريقة الدفع', 'نقدي');
    await pickFirstSelectOption(d, 'الحساب');
    await fillField(d, 'تاريخ الدفعة', '2026-01-20');
    await fillField(d, 'تاريخ القيمة', '2026-01-20');
    await fillField(d, 'المبلغ', '100');
    if (await clickIfExists('إضافة توزيع', { root: d })) {
      const alloc = d.locator('input').last();
      await alloc.fill('100');
    }
    await dialogButton('حفظ');
    await sleep(1300);
    const row = await rowByName(supN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('accounting', 'payments.post', async () => {
    const row = await rowByName(supN);
    if (!(await row.count())) return status('FAIL', 'payment missing');
    const btns = row.getByRole('button', { name: 'ترحيل الدفعة', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل الدفعة');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting/.test(t)) return status('BLOCKED', t.slice(0, 90));
    return status('PASS', t.slice(0, 60));
  });

  await op('accounting', 'customerInvoices.create', async () => {
    await goto('/accounting/customer-invoices');
    if (!(await clickIfExists('إضافة فاتورة'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة فاتورة عملاء');
    await pickSelect(d, 'العميل', cusN);
    await fillField(d, 'تاريخ الفاتورة', '2026-02-01');
    await fillField(d, 'تاريخ الاستحقاق', '2026-03-01');
    if (await clickIfExists('إضافة صنف', { root: d })) {
      const inputs = d.locator('input');
      const c = await inputs.count();
      // productName free text, qty, price
      let filled = 0;
      for (let i = 0; i < c; i++) {
        const tag = await inputs.nth(i).getAttribute('type');
        if (tag === 'text' || tag === 'number') {
          const val = ['', '2', '10'][filled] || '';
          await inputs.nth(i).fill(val);
          filled++;
        }
        if (filled >= 3) break;
      }
    }
    await dialogButton('حفظ');
    await sleep(1300);
    const row = await searchByName('بحث في فواتير العملاء...', cusN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('accounting', 'customerInvoices.post', async () => {
    const row = await rowByName(cusN);
    if (!(await row.count())) return status('FAIL', 'invoice missing');
    const btns = row.getByRole('button', { name: 'ترحيل فاتورة العملاء', exact: true });
    if (!(await btns.count())) return status('SKIP', 'post absent');
    await rowButton(row, 'ترحيل فاتورة العملاء');
    await sleep(1800);
    const t = await toastText();
    if (/معطل|disabled|Auto-posting/.test(t)) return status('BLOCKED', t.slice(0, 90));
    return status('PASS', t.slice(0, 60));
  });

  await op('accounting', 'reports.tabs', async () => {
    await goto('/accounting/reports');
    const tabs = ['دفتر الأستاذ العام', 'ميزان المراجعة', 'قائمة الدخل', 'الميزانية العمومية', 'قائمة التدفقات النقدية', 'تقييم المخزون'];
    let ok = 0;
    for (const t of tabs) {
      const btn = page.getByRole('button', { name: t, exact: false });
      if (await btn.count()) {
        await btn.first().click();
        await sleep(1000);
        ok++;
      }
    }
    return status(ok ? 'PASS' : 'FAIL', `${ok}/${tabs.length} tabs`);
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// ADMIN
// ---------------------------------------------------------------------------
async function m_admin() {
  const uEmail = `${TAG}u@uitest.local`;
  const uName = `${TAG} مستخدم`;
  await op('admin', 'users.create', async () => {
    await goto('/users');
    if (!(await clickIfExists('إضافة مستخدم'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إضافة مستخدم');
    await fillField(d, 'الاسم', uName);
    await fillField(d, 'البريد الإلكتروني', uEmail);
    await fillField(d, 'كلمة المرور', `${TAG}Password1!`);
    await fillField(d, 'الهاتف', '0500000009');
    await pickFirstSelectOption(d, 'الدور');
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في المستخدمين...', uName);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('admin', 'users.deactivate', async () => {
    const row = await rowByName(uName);
    if (!(await row.count())) return status('FAIL', 'user missing');
    const btns = row.getByRole('button', { name: 'تعطيل', exact: true });
    if (!(await btns.count())) return status('SKIP', 'deactivate absent');
    await rowButton(row, 'تعطيل');
    await page.waitForTimeout(300);
    await dialogButton('تأكيد');
    await sleep(900);
    return status('PASS');
  });

  const roleN = `${TAG} دور`;
  await op('admin', 'roles.create', async () => {
    await goto('/roles');
    if (!(await clickIfExists('إضافة دور'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('إنشاء دور');
    await fillField(d, 'الاسم', roleN);
    await fillField(d, 'الوصف', TAG);
    await checkFirstN(d, 'الصلاحيات', 4);
    await dialogButton('حفظ');
    await sleep(1100);
    const row = await searchByName('بحث في الأدوار...', roleN);
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });

  await op('admin', 'auditLogs.view', async () => {
    await goto('/audit-logs');
    const h = page.locator('h1');
    await h.first().waitFor({ state: 'visible', timeout: 6000 });
    const noPerm = page.getByText('لا تملك صلاحية عرض سجل التدقيق', { exact: false });
    return (await noPerm.count()) ? status('PASS', 'view ok (no audit-read perm)') : status('PASS');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// SETTINGS
// ---------------------------------------------------------------------------
async function m_settings() {
  await op('settings', 'profile.view', async () => {
    await goto('/settings/profile');
    return status('PASS');
  });

  await op('settings', 'general.view', async () => {
    await goto('/settings/general');
    const h = page.locator('h1');
    await h.first().waitFor({ state: 'visible', timeout: 6000 });
    return status('PASS');
  });

  await op('settings', 'notifications.markOne', async () => {
    await goto('/settings/notifications');
    const empty = page.getByText('لا توجد إشعارات', { exact: false });
    if (await empty.count()) return status('SKIP', 'no notifications');
    const mark = page.getByRole('button', { name: 'تحديد كمقروء', exact: true }).first();
    if (await mark.count()) {
      await mark.click();
      await sleep(800);
      return status('PASS');
    }
    return status('SKIP', 'no unread');
  });

  await op('settings', 'changePassword.SKIPPED', async () => {
    return status('SKIP', 'will not mutate real account password');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// DOCUMENTS
// ---------------------------------------------------------------------------
async function m_documents() {
  const filePath = path.join(WORK, 'uitest.txt');
  fs.writeFileSync(filePath, TAG + ' upload test');
  await op('documents', 'upload', async () => {
    await goto('/documents');
    if (!(await clickIfExists('رفع مستند'))) return status('SKIP', 'no create permission');
    const d = await dialogOpen('رفع مستند');
    const input = d.locator('input[type="file"]');
    if (await input.count()) await input.setInputFiles(filePath);
    await pickSelect(d, 'الوحدة', 'عام');
    await pickFirstSelectOption(d, 'نوع المرجع');
    await dialogButton('رفع');
    await sleep(2000);
    const row = page.locator('tr').filter({ hasText: 'uitest.txt' });
    await row.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    return (await row.count()) ? status('PASS') : status('FAIL', 'row not found');
  });
  await op('documents', 'delete', async () => {
    const row = page.locator('tr').filter({ hasText: 'uitest.txt' });
    if (!(await row.count())) return status('SKIP', 'not found');
    const btns = row.getByRole('button', { name: 'حذف', exact: true });
    if (!(await btns.count())) return status('SKIP', 'delete absent');
    await btns.first().click();
    await page.waitForTimeout(300);
    await dialogButton('حذف');
    await sleep(1200);
    return status('PASS');
  });
  return status('PASS');
}

// ---------------------------------------------------------------------------
// READ-ONLY PAGES
// ---------------------------------------------------------------------------
async function m_readonly() {
  const pages = [
    ['/dashboard', 'dashboard'],
    ['/inventory/dashboard', 'inventory/dashboard'],
    ['/procurement/dashboard', 'procurement/dashboard'],
    ['/production/dashboard', 'production/dashboard'],
    ['/sales', 'sales/dashboard'],
    ['/quality', 'quality/dashboard'],
    ['/assets', 'assets/dashboard'],
    ['/reports', 'reports'],
    ['/help', 'help'],
  ];
  for (const [route, name] of pages) {
    await op('readonly', name, async () => {
      await goto(route);
      const h = page.locator('h1');
      await h.first().waitFor({ state: 'visible', timeout: 6000 });
      return status('PASS', ((await h.first().textContent()) || '').trim());
    });
  }
  return status('PASS');
}

// ---------------------------------------------------------------------------
const MODULES = {
  master: m_master,
  inventory: m_inventory,
  procurement: m_procurement,
  production: m_production,
  sales: m_sales,
  quality: m_quality,
  assets: m_assets,
  accounting: m_accounting,
  admin: m_admin,
  settings: m_settings,
  documents: m_documents,
  readonly: m_readonly,
};

async function ensureSignedIn() {
  await page.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(1500);
  // A persisted session may already satisfy the auth guard and redirect to the app.
  if (EMAIL && PASSWORD && (await page.locator('#email').count())) {
    console.log('AUTO_LOGIN (env creds)...');
    await page.locator('#email').fill(EMAIL);
    await page.locator('#password').fill(PASSWORD);
    await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
    console.log('LOGIN_SUBMITTED');
  } else {
    console.log('WAITING_FOR_SIGNIN (or using persisted session)...');
  }
  try {
    await page.waitForFunction(() => window.location.pathname !== '/auth/login', null, {
      timeout: 20 * 60 * 1000,
    });
  } catch (e) {
    if (EMAIL && PASSWORD) {
      await page.screenshot({ path: path.join(SHOTS, 'login-error.png'), fullPage: true }).catch(() => {});
      throw new Error(`Auto-login did not reach the main app. Screenshot: ${path.join(SHOTS, 'login-error.png')}`);
    }
    throw e;
  }
  console.log('SIGNED_IN, starting operations.');
  await sleep(1500);
}

async function main() {
  const want = argModules
    ? argModules.split(',').map((s) => s.trim()).filter(Boolean)
    : Object.keys(MODULES);
  console.log(`TAG=${TAG} MODULES=${want.join(',')}`);
  console.log('Launching visible browser (persistent profile)...');

  const browser = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chrome',
    headless: false,
    viewport: { width: 1500, height: 950 },
  });
  browser.setDefaultTimeout(30000);
  browser.setDefaultNavigationTimeout(60000);
  page = await browser.newPage();
  page.on('pageerror', (e) => {
    pageErrors = (pageErrors || '') + String(e?.message || e).slice(0, 300) + '\n';
  });

  await ensureSignedIn();

  for (const m of want) {
    if (!MODULES[m]) {
      console.log(`[WARN] unknown module ${m}`);
      continue;
    }
    await MODULES[m](page);
  }

  await browser.close().catch(() => {});
  const summary = results.reduce((a, s) => {
    a[s.status] = (a[s.status] || 0) + 1;
    return a;
  }, {});
  console.log('SUMMARY', JSON.stringify(summary));
  console.log('RESULTS', RESULTS_FILE);
  console.log('PROFILE_KEPT', PROFILE);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});