#!/usr/bin/env node
/**
 * Self-hosted font guard. ZERO network, ZERO Firestore I/O.
 *
 * The app's Arabic typeface used to be pulled from
 * `fonts.googleapis.com` / `fonts.gstatic.com` via three <link> tags. That was
 * invisible to the build, invisible to `tsc`, and invisible to every unit
 * test — and it only surfaced once the Content-Security-Policy was deployed in
 * report-only mode, as CSP console violations. A factory floor with poor
 * connectivity could not render the app's own font at all, and the policy had to
 * allowlist two third-party hosts.
 *
 * The files now live in public/fonts/. This guard keeps that true:
 *   - index.html must not reference any external font host;
 *   - every woff2 the stylesheet names must exist;
 *   - no vendored file may be unreferenced (a stale duplicate that would ship
 *     for nothing);
 *   - both the arabic and latin subsets must be present, because the app is
 *     dir="rtl" but also renders account codes and Latin identifiers, and a
 *     missing latin subset silently falls back to system-ui.
 *
 *   node audit/static/font-hosting-guard.mjs
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

const FONT_DIR = join(ROOT, 'public', 'fonts');
const HTML = join(ROOT, 'index.html');
/**
 * EVERY stylesheet in public/fonts, not just index.css. The warm design system
 * ships its own faces in warm.css (Alexandria, Noto Sans Arabic, JetBrains
 * Mono) and index.html loads both files, so a guard that read only index.css
 * reported fourteen genuinely-used fonts as orphaned.
 */
const CSS_FILES = existsSync(FONT_DIR)
  ? readdirSync(FONT_DIR).filter((f) => f.endsWith('.css')).map((f) => join(FONT_DIR, f))
  : [];

const problems = [];
const pass = [];

/** Hosts that would reintroduce the external dependency. */
const EXTERNAL_FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

if (!existsSync(FONT_DIR) || CSS_FILES.length === 0) {
  console.error('font-hosting-guard: public/fonts/ or its stylesheet(s) are missing.');
  console.error('Regenerate with: node audit/vendor-font.mjs');
  process.exit(1);
}

// 1. index.html must not reference an external font host. Comments are stripped
// first: the explanatory comment above the <link> names those hosts, and
// counting it would fail the build for documenting the very thing it prevents.
const html = readFileSync(HTML, 'utf8');
const liveHtml = html.replace(/<!--[\s\S]*?-->/g, '');
for (const host of EXTERNAL_FONT_HOSTS) {
  if (liveHtml.includes(host)) {
    problems.push(`index.html still references ${host} in live markup. Fonts must be self-hosted.`);
  }
}
if (!problems.length) pass.push('index.html has no external font-host reference');

// 2. Every referenced file exists, and nothing is orphaned.
const css = CSS_FILES.map((f) => readFileSync(f, 'utf8')).join('\n');
const referenced = [...css.matchAll(/url\(['"]\/fonts\/([^'"]+)['"]\)/g)].map((m) => m[1]);
const faces = (css.match(/@font-face/g) ?? []).length;
const onDisk = readdirSync(FONT_DIR).filter((f) => f.endsWith('.woff2'));

if (referenced.length === 0) problems.push('the stylesheet declares no @font-face src.');
if (faces !== referenced.length) {
  problems.push(`${faces} @font-face block(s) but ${referenced.length} src reference(s) — they must match.`);
}
for (const f of referenced) {
  if (!existsSync(join(FONT_DIR, f))) problems.push(`referenced font is missing: public/fonts/${f}`);
}
for (const f of onDisk) {
  if (!referenced.includes(f)) problems.push(`vendored font is never referenced: public/fonts/${f}`);
}

// 3. Both subsets, because the app renders Arabic AND Latin.
for (const subset of ['arabic', 'latin']) {
  if (!referenced.some((f) => f.includes(`-${subset}-`))) {
    problems.push(`the ${subset} subset is not vendored. Arabic text and Latin identifiers (account codes) need both.`);
  }
}

// 4. font-display:swap, so text is never invisible while the face loads.
if (!/font-display:\s*swap/.test(css)) {
  problems.push('no font-display: swap — text would be invisible until the font arrives.');
} else {
  pass.push('font-display: swap is set');
}

// 5. woff2 magic number, so an HTML error page saved as .woff2 is caught.
for (const f of onDisk) {
  const buf = readFileSync(join(FONT_DIR, f));
  if (buf.length < 4 || buf.toString('ascii', 0, 4) !== 'wOF2') {
    problems.push(`not a woff2 payload (bad signature): public/fonts/${f}`);
  }
}
if (!problems.length) pass.push(`all ${onDisk.length} vendored files carry a valid woff2 signature`);

if (problems.length) {
  console.error(`font-hosting-guard: ${problems.length} problem(s)\n`);
  for (const p of problems) console.error(`  FAIL  ${p}`);
  for (const p of pass) console.error(`  PASS  ${p}`);
  process.exit(1);
}

for (const p of pass) console.log(`PASS  ${p}`);
console.log(`\nfont-hosting-guard clean — ${onDisk.length} face(s), self-hosted, no external host referenced.`);
