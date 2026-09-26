// TEMPORARY diagnostic: reproduce the master-data create failure the way the
// runner does (open the dialog immediately after navigation) and capture the
// error toast INSIDE its 4s lifetime.
import { chromium } from 'playwright';
import path from 'node:path';

const BASE = 'http://localhost:5173';
const PROFILE = path.join(process.env.TEMP, 'factory-erp-real-ui-profile');
const TAG = 'DIAG' + (Date.now() % 10000).toString().padStart(4, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

const toasts = (pg) =>
  pg.evaluate(() =>
    [...document.querySelectorAll('[role="status"]')]
      .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean),
  );

async function scenario(pg, { route, createLabel, title, settleMs, name }) {
  log(`\n########## ${name}: route=${route} settleBeforeOpen=${settleMs}ms ##########`);
  await pg.goto(BASE + route, { waitUntil: 'domcontentloaded', timeout: 60000 });
  if (settleMs) await sleep(settleMs);
  const rows = await pg.locator('tbody tr').count();
  log(`  list rows visible before opening dialog = ${rows}`);
  const btn = pg.getByRole('button', { name: new RegExp(`^\\+?\\s*${createLabel}$`) }).first();
  await btn.waitFor({ state: 'visible', timeout: 15000 });
  await btn.click();
  const d = pg.locator('[role="dialog"][aria-modal="true"]').last();
  await d.waitFor({ state: 'visible', timeout: 10000 });
  await sleep(400);
  const codeVal = await d.evaluate((root) => {
    const i = root.querySelector('input[disabled]');
    return i ? i.value : null;
  });
  log(`  >>> AUTO-GENERATED CODE = ${JSON.stringify(codeVal)}`);
  // fill the minimal required set
  for (const [l, v] of Object.entries(FILLS[name] || {})) {
    const lbl = d.locator('label').filter({ hasText: l }).first();
    const ctrl = lbl.locator('xpath=..').locator('input, select, textarea').first();
    await ctrl.fill(v, { timeout: 6000 }).catch((e) => log(`  fill ${l} failed: ${e.message.split('\n')[0]}`));
    await ctrl.evaluate((el) => {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    }).catch(() => {});
    await sleep(100);
  }
  const save = d.getByRole('button', { name: 'حفظ', exact: true }).last();
  await save.click();
  // poll for a toast every 400ms for 8s: the toast lives only 4s
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    for (const t of await toasts(pg)) {
      if (/الصفحة|مقاسمة|صفحة/.test(t)) continue;
      if (!seen.has(t)) { seen.add(t); log(`  >>> TOAST: ${t}`); }
    }
    const stillOpen = await d.count().catch(() => 0);
    if (i === 19) log(`  dialog still open after 8s = ${stillOpen > 0}`);
    await sleep(400);
  }
  const alerts = await pg.evaluate(() => {
    const ds = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    const r = ds[ds.length - 1];
    return r ? [...r.querySelectorAll('[role="alert"]')].map((n) => (n.textContent || '').trim()) : ['<no dialog>'];
  });
  log(`  inline alerts = ${JSON.stringify(alerts)}`);
}

const FILLS = {
  warehouse: { 'الاسم': `${TAG} مخزن`, 'العنوان سطر 1': 'شارع المخزن', 'المدينة': 'الاقصر', 'الدولة': 'مصر' },
  supplier: {
    'الاسم': `${TAG} مورد`, 'جهة الاتصال': `${TAG} جهة`, 'البريد الإلكتروني': `${TAG}@uitest.local`,
    'الهاتف': '0500000000', 'العنوان سطر 1': 'شارع الاختبار', 'المدينة': 'الاقصر', 'الدولة': 'مصر',
  },
  customer: {
    'الاسم': `${TAG} عميل`, 'جهة الاتصال': `${TAG} جهة`, 'البريد الإلكتروني': `${TAG}c@uitest.local`,
    'الهاتف': '0500000001', 'العنوان سطر 1': 'شارع الاختبار', 'المدينة': 'الاقصر', 'الدولة': 'مصر',
    'حد الائتمان': '5000',
  },
};

const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1500, height: 950 } });
ctx.setDefaultTimeout(30000);
const pg = await ctx.newPage();
pg.on('pageerror', (e) => log('  PAGEERROR: ' + e.message));
await pg.goto(BASE + '/master-data/warehouses', { waitUntil: 'domcontentloaded' });
await sleep(4000);
if (/\/auth\/login/.test(pg.url())) { log('NOT SIGNED IN'); await ctx.close(); process.exit(2); }

// The runner navigates and clicks "create" with no settle: the list query is
// still in flight, so the auto code is derived from an empty page.
await scenario(pg, { route: '/master-data/warehouses', createLabel: 'إضافة مستودع', title: 'إضافة مستودع', settleMs: 0, name: 'warehouse' });
await scenario(pg, { route: '/master-data/warehouses', createLabel: 'إضافة مستودع', title: 'إضافة مستودع', settleMs: 3000, name: 'warehouse' });
await scenario(pg, { route: '/master-data/suppliers', createLabel: 'إضافة مورد', title: 'إضافة مورد', settleMs: 0, name: 'supplier' });
await scenario(pg, { route: '/master-data/customers', createLabel: 'إضافة عميل', title: 'إضافة عميل', settleMs: 0, name: 'customer' });

await ctx.close();
log('\nDONE');
