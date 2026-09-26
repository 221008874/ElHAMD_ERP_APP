// TEMPORARY diagnostic: validate the two proposed fixes before editing code.
//   A) driving a SelectField through its trigger+listbox reaches react-hook-form
//   B) pressing Escape inside an open picker closes the WHOLE FormDialog
import { chromium } from 'playwright';
import path from 'node:path';

const BASE = 'http://localhost:5173';
const PROFILE = path.join(process.env.TEMP, 'factory-erp-real-ui-profile');
const TAG = 'DIAG' + (Date.now() % 10000).toString().padStart(4, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: true, viewport: { width: 1500, height: 950 } });
ctx.setDefaultTimeout(30000);
const pg = await ctx.newPage();
pg.on('pageerror', (e) => log('  PAGEERROR: ' + e.message));
await pg.goto(BASE + '/master-data/products', { waitUntil: 'domcontentloaded' });
await sleep(5000);
if (/\/auth\/login/.test(pg.url())) { log('NOT SIGNED IN'); await ctx.close(); process.exit(2); }

const dlg = () => pg.locator('[role="dialog"][aria-modal="true"]').last();
const dialogOpen = () => pg.locator('[role="dialog"][aria-modal="true"]').count();

// A) pick through the visible trigger + listbox
async function pickViaTrigger(root, label, term) {
  const lbl = root.locator('label').filter({ hasText: label }).first();
  const container = lbl.locator('xpath=..');
  const trigger = container.locator('button[aria-haspopup="listbox"]').first();
  if (trigger.evaluate((el) => el.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  const box = container.locator('input').first();
  if (await box.count()) await box.fill(term);
  await sleep(1200);
  const opt = container.locator('[role="option"]').filter({ hasText: term }).first();
  if (!(await opt.count())) return false;
  await opt.click();
  await sleep(500);
  const hidden = container.locator('select').first();
  return (await hidden.evaluate((el) => el.value ?? '')) !== '';
}

log('===== A) SelectField pick through trigger+listbox =====');
await pg.getByRole('button', { name: /^إضافة منتج$/ }).first().click();
const d = dlg();
await d.waitFor({ state: 'visible', timeout: 10000 });
await sleep(600);

log(`  category via trigger = ${await pickViaTrigger(d, 'الفئة', 'المواد الخام')}`);
await d.locator('label').filter({ hasText: 'الاسم' }).first().locator('xpath=..').locator('input').first().fill(`${TAG} منتج`);
log(`  unit via trigger     = ${await pickViaTrigger(d, 'الوحدة', 'قطعة')}`);
for (const [l, v] of [['سعر الوحدة', '10'], ['تكلفة الوحدة', '5'], ['الباركود', TAG]]) {
  const c = d.locator('label').filter({ hasText: l }).first().locator('xpath=..').locator('input').first();
  await c.fill(v);
  await c.evaluate((el) => { el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); });
}
await sleep(300);
await d.getByRole('button', { name: 'حفظ', exact: true }).last().click();
await sleep(3500);
const alerts = await pg.evaluate(() => {
  const ds = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  const r = ds[ds.length - 1];
  return r ? [...r.querySelectorAll('[role="alert"]')].map((n) => (n.textContent || '').trim()) : ['<closed>'];
});
const toasts = await pg.evaluate(() => [...document.querySelectorAll('[role="status"]')].map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
log(`  dialog count after save = ${await dialogOpen()}`);
log(`  inline alerts = ${JSON.stringify(alerts)}`);
log(`  toasts = ${JSON.stringify(toasts)}`);

// B) Escape inside an open picker: does the whole FormDialog close?
log('\n===== B) Escape inside an open picker =====');
if (!(await dialogOpen())) {
  await pg.getByRole('button', { name: /^إضافة منتج$/ }).first().click();
  await dlg().waitFor({ state: 'visible', timeout: 10000 });
  await sleep(600);
}
const d2 = dlg();
log(`  dialog open before = ${await dialogOpen()}`);
const unitContainer = d2.locator('label').filter({ hasText: 'الوحدة' }).first().locator('xpath=..');
const unitTrigger = unitContainer.locator('button[aria-haspopup="listbox"]').first();
await unitTrigger.click();
await sleep(500);
const searchBox = unitContainer.locator('input').first();
await searchBox.fill('ZZZ_NO_SUCH_UNIT');
await sleep(800);
log(`  focused element = ${await pg.evaluate(() => document.activeElement?.tagName + '/' + (document.activeElement?.getAttribute('placeholder') || ''))}`);
log(`  dialog open with picker open = ${await dialogOpen()}`);
await pg.keyboard.press('Escape');
await sleep(800);
log(`  >>> dialog open AFTER Escape = ${await dialogOpen()}   <-- 0 means Escape tore down the whole form`);
log(`  unit picker aria-expanded after Escape = ${await unitTrigger.evaluate((el) => el.getAttribute('aria-expanded')).catch(() => 'gone')}`);

await ctx.close();
log('\nDONE');
