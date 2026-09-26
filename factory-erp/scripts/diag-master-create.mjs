// TEMPORARY diagnostic: why do the master-data create forms and reference
// pickers fail against the LIVE Firestore project?
//
// Captures, verbatim, for each failing op:
//   - every console message and page error
//   - every failed / non-2xx Firestore REST request (URL + status + body)
//   - the exact inline validation text (role=alert) after clicking save
//   - the live react-hook-form + zod state via the DOM
//
// Usage: node scripts/diag-master-create.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'http://localhost:5173';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.TEMP;
const WORK = path.join(OUT, 'opencode', 'diag');
const SHOTS = path.join(WORK, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const PROFILE = path.join(OUT, 'factory-erp-real-ui-profile');
const TAG = 'DIAG' + (Date.now() % 10000).toString().padStart(4, '0');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

let consoleMsgs = [];
let pageErrs = [];
let netFails = [];
let netOk = [];

function attach(pg, label) {
  pg.on('console', (m) => {
    consoleMsgs.push(`[${label}][${m.type()}] ${m.text()}`);
  });
  pg.on('pageerror', (e) => {
    pageErrs.push(`[${label}] ${e?.message || e}`);
  });
  pg.on('requestfailed', (r) => {
    const u = r.url();
    if (u.includes('firestore.googleapis.com')) {
      netFails.push(`[${label}] REQFAILED ${u.split('databases/(default)/')[1]} :: ${r.failure()?.errorText}`);
    }
  });
  pg.on('response', async (resp) => {
    const u = resp.url();
    if (!u.includes('firestore.googleapis.com')) return;
    const rel = u.split('databases/(default)/')[1] || u;
    if (resp.status() >= 400) {
      let body = '';
      try { body = (await resp.text()).slice(0, 500); } catch { body = '<unreadable>'; }
      netFails.push(`[${label}] HTTP ${resp.status()} ${resp.request().method()} ${rel}\n      BODY: ${body}`);
    } else {
      netOk.push(`[${label}] HTTP ${resp.status()} ${resp.request().method()} ${rel.slice(0, 220)}`);
    }
  });
}

function resetDiag() {
  consoleMsgs = [];
  pageErrs = [];
  netFails = [];
  netOk = [];
}

function dumpDiag(title) {
  log(`\n--- DIAG for ${title} ---`);
  log(`  console (${consoleMsgs.length}):`);
  for (const c of consoleMsgs) log('    ' + c.slice(0, 400));
  log(`  pageerrors (${pageErrs.length}):`);
  for (const c of pageErrs) log('    ' + c.slice(0, 400));
  log(`  net FAIL (${netFails.length}):`);
  for (const c of netFails) log('    ' + c);
  log(`  net OK (${netOk.length}) — firestore reads:`);
  for (const c of netOk.slice(-25)) log('    ' + c);
}

const dlg = (pg) => pg.locator('[role="dialog"][aria-modal="true"]').last();
const labelLocs = (root, label) => root.locator('label').filter({ hasText: label });

async function alertTexts(pg) {
  return pg.evaluate(() => {
    const d = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    const last = d[d.length - 1];
    if (!last) return { open: false, alerts: [] };
    const alerts = [...last.querySelectorAll('[role="alert"], .text-destructive, .text-red-500, [class*="text-red"]')]
      .filter((n) => n.tagName !== 'BUTTON' && n.tagName !== 'A')
      .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return { open: true, alerts };
  });
}

// Full read-back of the form: every labelled control, its value, and its
// inline error, so a "save blocked" can be attributed to a specific field.
async function formDump(pg) {
  return pg.evaluate(() => {
    const d = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    const root = d[d.length - 1];
    if (!root) return null;
    const rows = [];
    for (const wrap of root.querySelectorAll('div.space-y-1')) {
      const label = wrap.querySelector('label');
      if (!label) continue;
      const input = wrap.querySelector('input, select, textarea');
      const button = wrap.querySelector('button[aria-haspopup="listbox"]');
      const hidden = wrap.querySelector('select');
      const err = wrap.querySelector('[role="alert"]');
      const options = hidden ? [...hidden.options].map((o) => o.value + '|' + (o.textContent || '').trim()) : null;
      rows.push({
        label: (label.textContent || '').trim(),
        inputValue: input ? input.value : null,
        inputDisabled: input ? input.disabled : null,
        pickerText: button ? (button.textContent || '').replace(/\s+/g, ' ').trim() : null,
        hiddenOptions: options,
        error: err ? (err.textContent || '').replace(/\s+/g, ' ').trim() : null,
      });
    }
    return rows;
  });
}

async function goto(pg, route) {
  await pg.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500);
}

async function openCreate(pg, label, title) {
  const btn = pg.getByRole('button', { name: new RegExp(`^\\+?\\s*${label}$`) }).first();
  await btn.waitFor({ state: 'visible', timeout: 15000 });
  await btn.click();
  const d = dlg(pg);
  await d.waitFor({ state: 'visible', timeout: 10000 });
  await d.locator('h2').filter({ hasText: title }).first().waitFor({ state: 'visible', timeout: 10000 });
  return d;
}

// Structure dump: every <label> in the dialog and the control it wraps.
async function labelDump(pg) {
  return pg.evaluate(() => {
    const d = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    const root = d[d.length - 1];
    if (!root) return null;
    return [...root.querySelectorAll('label')].map((l) => {
      const wrap = l.parentElement;
      const ctrl = wrap ? wrap.querySelector('input, select, textarea, button[aria-haspopup="listbox"]') : null;
      return {
        label: (l.textContent || '').replace(/\s+/g, ' ').trim(),
        htmlFor: l.getAttribute('for'),
        control: ctrl ? ctrl.tagName + (ctrl.getAttribute('aria-haspopup') ? '[picker]' : '') : 'NONE',
        controlId: ctrl ? ctrl.id : '',
      };
    });
  });
}

async function fillField(pg, root, label, value, index = 0) {
  const lbl = labelLocs(root, label).nth(index);
  const ctrl = lbl.locator('xpath=..').locator('input, select, textarea').first();
  try {
    await ctrl.fill(String(value), { timeout: 8000 });
    await ctrl.evaluate((el) => {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    });
    await sleep(150);
    const v = await ctrl.evaluate((el) => el.value ?? '').catch(() => null);
    if (String(v).trim() !== String(value).trim()) {
      log(`    !! fillField("${label}") value did not stick: got ${JSON.stringify(v)}`);
      return false;
    }
    return true;
  } catch (e) {
    log(`    !! fillField("${label}") FAILED: ${String(e.message).split('\n')[0].slice(0, 160)}`);
    return false;
  }
}

// Mirror of the runner's pickSelect, instrumented step by step.
async function pickSelectTraced(pg, root, label, optSub, { index = 0, timeout = 9000 } = {}) {
  const trace = [];
  const deadline = Date.now() + timeout;
  let searched = false;
  while (Date.now() < deadline) {
    const lbls = labelLocs(root, label);
    trace.push(`labels matching "${label}" = ${await lbls.count()}`);
    if (await lbls.count()) {
      const lbl = lbls.nth(index);
      trace.push(`nth(${index}) label text = ${JSON.stringify((await lbl.textContent().catch(() => '')) || '')}`);
      const sel = lbl.locator('xpath=..').locator('select').first();
      if (await sel.count()) {
        const opts = await sel.locator('option').allTextContents();
        trace.push(`hidden select options = ${JSON.stringify(opts.slice(0, 30))}`);
        let m = null;
        for (let i = 0; i < opts.length; i++) {
          const v = await sel.locator('option').nth(i).getAttribute('value');
          if (v === '') continue;
          if (optSub && opts[i].includes(optSub)) { m = v; break; }
        }
        trace.push(`pickOption match value = ${JSON.stringify(m)}`);
        if (m != null) {
          await sel.selectOption(m);
          await sel.evaluate((el) => {
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            el.blur();
          }).catch(() => {});
          await sleep(400);
          const v = await sel.evaluate((el) => el.value ?? '');
          trace.push(`after selectOption, hidden select value = ${JSON.stringify(v)}`);
          if (v !== '') return { ok: true, how: 'native-select', trace };
        } else if (!searched && optSub) {
          searched = true;
          const r = await pickViaSearchTraced(pg, root, label, optSub, { index });
          trace.push(...r.trace);
          if (r.ok) return { ok: true, how: 'search-dropdown', trace };
        }
      } else {
        trace.push('no <select> in the label container');
      }
    }
    await sleep(300);
  }
  return { ok: false, how: 'exhausted', trace };
}

async function pickViaSearchTraced(pg, root, label, term, { index = 0, timeout = 6000 } = {}) {
  const trace = [];
  const lbls = labelLocs(root, label);
  if (!(await lbls.count())) return { ok: false, trace };
  const container = lbls.nth(index).locator('xpath=..');
  const trigger = container.locator('button[aria-haspopup="listbox"]').first();
  if (!(await trigger.count())) return { ok: false, trace };
  const expanded = await trigger.evaluate((el) => el.getAttribute('aria-expanded'));
  trace.push(`picker aria-expanded before = ${expanded}`);
  if (expanded !== 'true') {
    const clicked = await trigger.click({ timeout: 3000 }).then(() => true).catch((e) => { trace.push('trigger click failed: ' + e.message.slice(0, 120)); return false; });
    if (!clicked) return { ok: false, trace };
    await sleep(400);
  }
  const box = container.locator('input').first();
  if (!(await box.count())) {
    trace.push('no search input inside container');
    await pg.keyboard.press('Escape').catch(() => {});
    return { ok: false, trace };
  }
  await box.fill(term, { timeout: 3000 }).catch((e) => trace.push('search fill failed: ' + e.message.slice(0, 120)));
  await sleep(1200);
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const optTexts = await container.locator('[role="option"]').allTextContents();
    const opt = container.locator('[role="option"]').filter({ hasText: term }).first();
    if (await opt.count()) {
      trace.push(`option list = ${JSON.stringify(optTexts.map((t) => t.replace(/\s+/g, ' ').trim()).slice(0, 30))}`);
      const clicked = await opt.click({ timeout: 3000 }).then(() => true).catch((e) => { trace.push('option click failed: ' + e.message.slice(0, 200)); return false; });
      trace.push('option click ok=' + clicked);
      if (clicked) {
        await sleep(400);
        const hidden = container.locator('select').first();
        const v = hidden.count() ? await hidden.evaluate((el) => el.value ?? '').catch(() => '') : '<no select>';
        const btnTxt = await trigger.evaluate((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()).catch(() => '');
        trace.push(`after option click: hidden select value = ${JSON.stringify(v)} trigger text = ${JSON.stringify(btnTxt)}`);
        if (v && v !== '') return { ok: true, trace };
      }
    } else {
      trace.push(`no option matching "${term}"; options = ${JSON.stringify(optTexts.map((t) => t.replace(/\s+/g, ' ').trim()).slice(0, 30))}`);
    }
    await sleep(400);
  }
  await pg.keyboard.press('Escape').catch(() => {});
  return { ok: false, trace };
}

async function saveAndReport(pg, name) {
  const d = dlg(pg);
  const btn = d.getByRole('button', { name: 'حفظ', exact: true }).last();
  log(`  save button count = ${await d.getByRole('button', { name: 'حفظ', exact: true }).count()}`);
  await btn.click();
  await sleep(2500);
  const a = await alertTexts(pg);
  log(`  [${name}] dialog open after save = ${a.open}`);
  log(`  [${name}] inline alerts = ${JSON.stringify(a.alerts)}`);
  const fd = await formDump(pg);
  if (fd) {
    for (const r of fd) {
      if (r.error) log(`  [${name}] FIELD ERROR  label=${JSON.stringify(r.label)} error=${JSON.stringify(r.error)} value=${JSON.stringify(r.inputValue)}`);
    }
  }
  // toasts
  const toasts = await pg.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"][aria-live]')].map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
  log(`  [${name}] toasts = ${JSON.stringify(toasts)}`);
  return a;
}

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chrome',
    headless: true,
    viewport: { width: 1500, height: 950 },
  });
  ctx.setDefaultTimeout(30000);
  const pg = await ctx.newPage();
  attach(pg, 'main');

  // ---- session probe -----------------------------------------------------
  resetDiag();
  await pg.goto(BASE + '/master-data/categories', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(4000);
  log('URL after goto = ' + pg.url());
  if (/\/auth\/login/.test(pg.url())) {
    log('!! NOT SIGNED IN — persisted session is gone');
    dumpDiag('signin');
    await ctx.close();
    process.exit(2);
  }
  log('signed in OK. title=' + (await pg.title()));
  // who am I / what role
  const who = await pg.evaluate(async () => {
    try {
      const m = await import('/src/lib/firebase.ts');
      const u = m.auth?.currentUser;
      return u ? { uid: u.uid, email: u.email } : 'no currentUser';
    } catch (e) { return 'import failed: ' + e.message; }
  });
  log('currentUser = ' + JSON.stringify(who));

  // ---- 1. reference picker reads (do the list queries even work?) ---------
  resetDiag();
  log('\n================ PICKER READ PROBE ================');
  for (const [route, name] of [
    ['/master-data/categories', 'categories'],
    ['/master-data/suppliers', 'suppliers'],
    ['/master-data/customers', 'customers'],
    ['/master-data/warehouses', 'warehouses'],
    ['/master-data/locations', 'locations'],
    ['/master-data/products', 'products'],
  ]) {
    resetDiag();
    await goto(pg, route);
    const rows = await pg.locator('tbody tr').count();
    const rowTexts = (await pg.locator('tbody tr').allTextContents()).slice(0, 5).map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 80));
    log(`\n[${name}] ${route} rows=${rows}`);
    rowTexts.forEach((t) => log('    row: ' + t));
    log(`  console errors: ${consoleMsgs.filter((c) => c.includes('[error]')).length}`);
    consoleMsgs.filter((c) => c.includes('[error]')).slice(0, 6).forEach((c) => log('    ' + c.slice(0, 300)));
    log(`  net FAIL: ${netFails.length}`);
    netFails.slice(0, 6).forEach((c) => log('    ' + c.slice(0, 500)));
    log('  reads:');
    netOk.slice(-6).forEach((c) => log('    ' + c.slice(0, 260)));
  }

  // ---- 2. products: why "unit not picked" -------------------------------
  log('\n================ PRODUCTS: unit pick ================');
  resetDiag();
  await goto(pg, '/master-data/products');
  const prodName = `${TAG} منتج`;
  const d = await openCreate(pg, 'إضافة منتج', 'إضافة منتج');
  // create a category on the fly so the category pick has a target
  resetDiag();
  const catRes = await pickSelectTraced(pg, d, 'الفئة', '');
  log('category pick (first option): ' + catRes.ok + ' via ' + catRes.how);
  catRes.trace.forEach((t) => log('    ' + t));
  await fillField(pg, d, 'الاسم', prodName);
  const unitRes = await pickSelectTraced(pg, d, 'الوحدة', 'قطعة');
  log('\nUNIT PICK RESULT ok=' + unitRes.ok + ' via=' + unitRes.how);
  unitRes.trace.forEach((t) => log('    ' + t));
  log('\nform dump (product dialog):');
  const pfd = await formDump(pg);
  pfd?.forEach((r) => log('    ' + JSON.stringify({ label: r.label, value: r.inputValue, picker: r.pickerText, error: r.error, nOpts: r.hiddenOptions ? r.hiddenOptions.length : null })));
  await pg.screenshot({ path: path.join(SHOTS, 'product-dialog.png'), fullPage: true });
  await saveAndReport(pg, 'product');
  dumpDiag('product');
  await pg.keyboard.press('Escape').catch(() => {});
  await sleep(500);

  // ---- 3. supplier: why save blocked -------------------------------------
  log('\n================ SUPPLIER create ================');
  resetDiag();
  await goto(pg, '/master-data/suppliers');
  const sd = await openCreate(pg, 'إضافة مورد', 'إضافة مورد');
  log('supplier dialog label/control structure:');
  (await labelDump(pg))?.forEach((r) => log('    ' + JSON.stringify(r)));
  const supName = `${TAG} مورد`;
  for (const [l, v] of [['الاسم', supName], ['جهة الاتصال', `${TAG} جهة`], ['البريد الإلكتروني', `${TAG}@uitest.local`], ['الهاتف', '0500000000'], ['العنوان سطر 1', 'شارع الاختبار'], ['المدينة', 'الاقصر'], ['الدولة', 'مصر'], ['الملاحظات', TAG]]) {
    await fillField(pg, sd, l, v);
  }
  log('supplier form before save:');
  (await formDump(pg))?.forEach((r) => log('    ' + JSON.stringify({ label: r.label, value: r.inputValue, disabled: r.inputDisabled, error: r.error })));
  await pg.screenshot({ path: path.join(SHOTS, 'supplier-before-save.png'), fullPage: true });
  await saveAndReport(pg, 'supplier');
  log('supplier form after save:');
  (await formDump(pg))?.forEach((r) => log('    ' + JSON.stringify({ label: r.label, value: r.inputValue, error: r.error })));
  await pg.screenshot({ path: path.join(SHOTS, 'supplier-after-save.png'), fullPage: true });
  dumpDiag('supplier');
  await pg.keyboard.press('Escape').catch(() => {});
  await sleep(500);

  // ---- 4. warehouse ------------------------------------------------------
  log('\n================ WAREHOUSE create ================');
  resetDiag();
  await goto(pg, '/master-data/warehouses');
  const wd = await openCreate(pg, 'إضافة مستودع', 'إضافة مستودع');
  log('warehouse dialog label/control structure:');
  (await labelDump(pg))?.forEach((r) => log('    ' + JSON.stringify(r)));
  const whName = `${TAG} مخزن`;
  for (const [l, v] of [['الاسم', whName], ['العنوان سطر 1', 'شارع المخزن'], ['المدينة', 'الاقصر'], ['الدولة', 'مصر']]) {
    await fillField(pg, wd, l, v);
  }
  await saveAndReport(pg, 'warehouse');
  dumpDiag('warehouse');
  await pg.keyboard.press('Escape').catch(() => {});
  await sleep(500);

  // ---- 5. locations: warehouse picker + save button -----------------------
  log('\n================ LOCATION create ================');
  resetDiag();
  await goto(pg, '/master-data/locations');
  const ld = await openCreate(pg, 'إضافة مكان', 'إضافة مكان');
  log('location dialog label/control structure:');
  (await labelDump(pg))?.forEach((r) => log('    ' + JSON.stringify(r)));
  const whRes = await pickSelectTraced(pg, ld, 'المستودع', whName);
  log('warehouse pick in location dialog: ok=' + whRes.ok + ' via=' + whRes.how);
  whRes.trace.forEach((t) => log('    ' + t));
  await fillField(pg, ld, 'الاسم', `${TAG} مكان`);
  log('location form before save:');
  (await formDump(pg))?.forEach((r) => log('    ' + JSON.stringify({ label: r.label, value: r.inputValue, picker: r.pickerText, error: r.error })));
  const saveBtns = ld.getByRole('button', { name: 'حفظ', exact: true });
  log('save button count = ' + await saveBtns.count());
  log('all dialog buttons = ' + JSON.stringify(await ld.locator('button').allTextContents()));
  log('dialog h2 = ' + JSON.stringify(await ld.locator('h2').allTextContents()));
  await pg.screenshot({ path: path.join(SHOTS, 'location-dialog.png'), fullPage: true });
  await saveAndReport(pg, 'location');
  dumpDiag('location');

  await ctx.close();
  log('\nDIAG DONE. shots in ' + SHOTS);
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
