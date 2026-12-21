// Capture every Stitch mockup in screens/ as a PNG for the illustrated book.
// The mockups are self-contained HTML (Tailwind CDN + embedded config), so they
// only need a headless browser - no dev server, emulators or auth.
import { chromium } from '@playwright/test';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = 'screens';
const OUT = 'book/screenshots';
mkdirSync(OUT, { recursive: true });

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.html') ? [p] : [];
  });
}

const slugFor = (file) =>
  relative(ROOT, file)
    .replace(/\\/g, '/')
    .replace(/\.html$/i, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

const files = walk(ROOT).sort();
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ar-EG' });

let ok = 0;
for (const file of files) {
  const slug = slugFor(file);
  const url = pathToFileURL(file).href;
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 }).catch(async () => {
      await page.goto(url, { waitUntil: 'load', timeout: 45_000 });
    });
    // The Tailwind CDN compiles the utility classes in the browser; give it a
    // moment before measuring the full page.
    await page.waitForTimeout(1800);
    await page.screenshot({ path: join(OUT, `${slug}.png`), fullPage: true });
    ok += 1;
    console.log(`captured ${slug}`);
  } catch (err) {
    console.error(`FAILED ${file}: ${err.message}`);
  }
}

await browser.close();
console.log(`done: ${ok}/${files.length}`);
