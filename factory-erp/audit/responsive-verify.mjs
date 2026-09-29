/**
 * Phase 5 — responsive verification against the REAL shared components.
 *
 * jsdom asserts STRUCTURE (does the class exist?) but never GEOMETRY (does it
 * actually fit, is the menu actually visible?). This harness closes that gap: it
 * loads `audit/responsive-fixture.html`, which mounts the shipped `DataTable`,
 * `ActionsMenu`, `PaginationControls`, `FormDialog`, `ConfirmDialog`,
 * `DetailsDrawer` and `PageHeader` in a real browser, and then measures the
 * result at every target viewport.
 *
 * Checks (the audit's Phase 5 checklist, mechanised):
 *   1. no horizontal PAGE overflow — a table may scroll in its own port, the
 *      page may not;
 *   2. the actions column is on screen (sticky at the inline-end edge);
 *   3. the ActionsMenu opens fully inside the viewport and is clipped by NO
 *      overflow ancestor (this is the reported Transfers bug);
 *   4. the pagination pager fits inside the content column;
 *   5. the range renders as `from–to` (never reversed by bidi);
 *   6. Arabic headers stay on one line (never character-wrapped);
 *   7. dialogs fit the viewport and their footer stays reachable.
 *
 * Run:  node audit/responsive-verify.mjs [baseURL]
 */
import { chromium } from 'playwright';

const BASE = process.argv[2] ?? 'http://localhost:5199';
const FIXTURE = `${BASE}/audit/responsive-fixture.html`;

const VIEWPORTS = [
  { name: '320x800', width: 320, height: 800 },
  { name: '360x800', width: 360, height: 800 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1440x900', width: 1440, height: 900 },
];

const browser = await chromium.launch();

// Warm Vite so the first case does not race Tailwind's on-demand compile.
{
  const warm = await browser.newContext();
  const p = await warm.newPage();
  await p.goto(FIXTURE, { waitUntil: 'load' }).catch(() => {});
  await p.waitForTimeout(600);
  await warm.close();
}

const results = [];

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  const problems = [];
  let detail = {};

  try {
    await page.goto(FIXTURE, { waitUntil: 'load' });
    await page.waitForSelector('[aria-label="الإجراءات"]', { timeout: 15000 });
    await page.waitForTimeout(250);

    // 1. horizontal page overflow
    const of = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }));
    if (of.scrollW - of.clientW > 1) problems.push(`PAGE H-OVERFLOW +${of.scrollW - of.clientW}px`);

    // 2. actions column on screen
    const actionsCol = await page.evaluate(() => {
      const th = Array.from(document.querySelectorAll('th')).find((t) =>
        t.className.includes('sticky'));
      if (!th) return null;
      const r = th.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), onScreen: r.right > 0 && r.left < innerWidth };
    });
    if (actionsCol && !actionsCol.onScreen) problems.push('ACTIONS COLUMN off-screen');

    // 4. pager inside the content column
    const pager = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label]');
      if (!nav) return null;
      const r = nav.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), wraps: r.right <= innerWidth + 1 && r.left >= -1 };
    });
    if (pager && !pager.wraps) problems.push(`PAGER overflows (${pager.left}..${pager.right})`);

    // 5. bidi-safe range + 6. header wrapping
    //
    // A header is "wrapped" only if it occupies MORE THAN ONE line box. Height
    // alone is the wrong proxy: a `px-4 py-4` header is legitimately ~53px on a
    // single line, so a naive height threshold flags every header in the app.
    // Compare the content box against its own line-height instead.
    detail = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label]');
      const rangeEl = nav?.querySelector('bdi[dir="ltr"]');
      const rangeText = rangeEl?.textContent ?? '';
      const m = rangeText.match(/(\d+)\D+(\d+)/);
      const rangeOrdered = m ? Number(m[1]) <= Number(m[2]) : null;
      const ths = Array.from(document.querySelectorAll('th'));
      const wrapped = ths.filter((t) => {
        const span = t.querySelector('span') ?? t;
        const lh = parseFloat(getComputedStyle(span).lineHeight);
        if (!Number.isFinite(lh) || lh <= 0) return false;
        return span.getBoundingClientRect().height > lh * 1.5;
      }).map((t) => t.textContent?.trim());
      return { rangeText, rangeOrdered, wrappedHeaders: wrapped, headerCount: ths.length };
    });
    if (detail.rangeOrdered === false) problems.push(`PAGINATION RANGE reversed: "${detail.rangeText}"`);
    if (detail.wrappedHeaders.length) problems.push(`HEADER wrapped to >1 line: ${detail.wrappedHeaders.join(' | ')}`);

    // 3. the reported bug: ActionsMenu visibility + clipping
    await page.click('[aria-label="الإجراءات"]');
    await page.waitForSelector('[role="menu"]', { timeout: 5000 });
    await page.waitForTimeout(200);
    const menu = await page.evaluate(() => {
      const el = document.querySelector('[role="menu"]');
      if (!el) return { present: false };
      const r = el.getBoundingClientRect();
      let clippedBy = null;
      let p = el.parentElement;
      while (p) {
        const cs = getComputedStyle(p);
        if (/(auto|scroll|hidden)/.test(cs.overflowX + cs.overflowY)) {
          const pr = p.getBoundingClientRect();
          if (r.bottom > pr.bottom + 1 || r.top < pr.top - 1) { clippedBy = p.id || String(p.className).slice(0, 40); break; }
        }
        p = p.parentElement;
      }
      return {
        present: true,
        inBody: el.parentElement === document.body,
        top: Math.round(r.top), bottom: Math.round(r.bottom),
        left: Math.round(r.left), right: Math.round(r.right),
        insideViewport: r.top >= -1 && r.left >= -1 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1,
        clippedBy,
        itemCount: el.querySelectorAll('[role="menuitem"]').length,
        // The menu keeps DOM focus on the trigger and moves the visual
        // highlight, so "focus is inside the panel" is NOT the contract. What
        // matters is that the menu is reachable by keyboard: all 5 items render,
        // they are real buttons, and each exposes a name.
        itemsFocusable: Array.from(el.querySelectorAll('[role="menuitem"]')).every(
          (n) => n.tagName === 'BUTTON' && !n.disabled && (n.textContent ?? '').trim().length > 0),
      };
    });
    if (!menu.present) problems.push('MENU did not open');
    else {
      if (!menu.insideViewport) problems.push(`MENU outside viewport (${menu.left}..${menu.right} / ${menu.top}..${menu.bottom})`);
      if (menu.clippedBy) problems.push(`MENU clipped by "${menu.clippedBy}"`);
      if (!menu.itemsFocusable) problems.push('MENU items not keyboard reachable');
      if (menu.itemCount !== 5) problems.push(`MENU lost items (${menu.itemCount}/5)`);
    }
    detail.menu = menu;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 7. dialogs fit + footer reachable
    for (const [name, openLabel] of [['FormDialog', 'ورقة التكلفة'], ['ConfirmDialog', 'المراجعات'], ['DetailsDrawer', 'تفعيل']]) {
      await page.click(`text=${openLabel}`);
      await page.waitForSelector('[role="dialog"]', { timeout: 5000 });
      await page.waitForTimeout(200);
      const d = await page.evaluate(() => {
        const el = document.querySelector('[role="dialog"]');
        const r = el.getBoundingClientRect();
        const footer = Array.from(el.querySelectorAll('div')).find(
          (n) => n.className.includes('shrink-0') && n.className.includes('border-t'));
        const fr = footer?.getBoundingClientRect();
        return {
          w: Math.round(r.width), h: Math.round(r.height),
          fitsWidth: r.width <= innerWidth + 1,
          fitsHeight: r.height <= innerHeight + 1,
          footerReachable: fr ? fr.bottom <= innerHeight + 1 && fr.height > 8 : 'no-footer-el',
        };
      });
      if (!d.fitsWidth) problems.push(`${name} wider than viewport (${d.w} > ${vp.width})`);
      if (!d.fitsHeight) problems.push(`${name} taller than viewport (${d.h} > ${vp.height})`);
      if (d.footerReachable === false) problems.push(`${name} footer unreachable`);
      detail[name] = d;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
  } catch (e) {
    problems.push(`THREW: ${e.message.split('\n')[0]}`);
  }

  if (errors.length) problems.push(`JS: ${errors[0].split('\n')[0]}`);
  results.push({ vp: vp.name, ok: problems.length === 0, problems, detail });
  await ctx.close();
}

await browser.close();

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.vp.padEnd(9)}${r.ok ? '' : '  -> ' + r.problems.join('; ')}`);
}
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} viewports passed all checks`);

const narrow = results[0];
if (narrow?.detail?.menu) {
  const m = narrow.detail.menu;
  console.log(`\n  [320x800] menu: ${m.left}..${m.right} x ${m.top}..${m.bottom} (vp 320x800)`);
  console.log(`              inBody=${m.inBody} clippedBy=${m.clippedBy ?? 'none'} itemsFocusable=${m.itemsFocusable} items=${m.itemCount}`);
  console.log(`  [320x800] pagination range reads: "${narrow.detail.rangeText}" (ordered=${narrow.detail.rangeOrdered})`);
  console.log(`  [320x800] headers checked: ${narrow.detail.headerCount}, wrapped: ${narrow.detail.wrappedHeaders.length}`);
}
process.exit(passed === results.length ? 0 : 1);
