// Assemble the illustrated handbook into one printable document and render it
// to PDF with headless Chromium.
//
//   node scripts/build-book-pdf.mjs            (English)
//   node scripts/build-book-pdf.mjs --lang=ar  (Arabic, right-to-left)
//
// Output: book/ELHAMD-ERP-Handbook.pdf (English) or
//         book/ELHAMD-ERP-Handbook-AR.pdf (Arabic),
// plus the rendered HTML as a by-product (book/book.html or book/book-ar.html).
// The Arabic chapters live in book/ar/ but images still resolve from book/
// because the document's <base> is always the book/ folder.
// No Markdown library is installed, so the small converter below handles the
// subset of Markdown the handbook actually uses (headings, paragraphs, lists,
// tables, images, blockquotes, fenced code and inline bold/code/links).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = resolve('.');
const BOOK = resolve('book');
const LANG = process.argv.includes('--lang=ar') ? 'ar' : 'en';
const IS_AR = LANG === 'ar';
const SRC = IS_AR ? resolve(BOOK, 'ar') : BOOK;
const OUT_PDF = IS_AR ? 'ELHAMD-ERP-Handbook-AR.pdf' : 'ELHAMD-ERP-Handbook.pdf';
const OUT_HTML = IS_AR ? 'book-ar.html' : 'book.html';
const CHAPTERS = [
  'README.md',
  '01-platform-overview.md',
  '02-master-data-and-inventory.md',
  '03-procurement-and-production.md',
  '04-sales-quality-assets.md',
  '05-accounting-and-reports.md',
  '06-hr-admin-documents.md',
  '07-operations-cookbook.md',
  '08-reference.md',
];

const escapeHtml = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(text) {
  let s = escapeHtml(text);
  // Images first (they may appear inline), then links, bold, code.
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2" />');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) =>
    /^https?:/.test(href)
      ? `<a href="${href}">${label}</a>`
      : `<span class="xref">${label}</span>`,
  );
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  return s;
}

function tableToHtml(rows) {
  const cells = (row) =>
    row
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
  const head = cells(rows[0]);
  const body = rows.slice(2).map(cells);
  return `<table class="md-table"><thead><tr>${head
    .map((h) => `<th>${inline(h)}</th>`)
    .join('')}</tr></thead><tbody>${body
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

function mdToHtml(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  let i = 0;
  let para = [];
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${inline(para.join(' '))}</p>`);
      para = [];
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*$/.test(line)) {
      flushPara();
      i++;
      continue;
    }

    if (line.startsWith('```')) {
      flushPara();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++;
      out.push(`<pre class="md-code"><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushPara();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (line.startsWith('|')) {
      flushPara();
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      if (rows.length >= 2) out.push(tableToHtml(rows));
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushPara();
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${mdToHtml(buf.join('\n'))}</blockquote>`);
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      flushPara();
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^[-*]\s+/, ''));
      out.push(`<ul>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</ul>`);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      flushPara();
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\d+\.\s+/, ''));
      out.push(`<ol>${items.map((it) => `<li>${inline(it)}</li>`).join('')}</ol>`);
      continue;
    }

    if (line.startsWith('---')) {
      flushPara();
      out.push('<hr />');
      i++;
      continue;
    }

    para.push(line.trim());
    i++;
  }
  flushPara();
  return out.join('\n');
}

// The self-hosted warm fonts: rewrite /fonts/... to file:// so the PDF can load
// them from disk.
const warmCss = readFileSync(resolve('public/fonts/warm.css'), 'utf8').replace(
  /url\('\/fonts\//g,
  `url('${pathToFileURL(resolve('public/fonts')).href}/`,
);

const body = CHAPTERS.map((name) => {
  const md = readFileSync(resolve(SRC, name), 'utf8');
  const id = name.replace(/\.md$/, '');
  return `<section class="chapter" id="${id}">${mdToHtml(md)}</section>`;
}).join('\n');

const html = `<!doctype html>
<html lang="${LANG}" dir="${IS_AR ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8" />
<title>${IS_AR ? 'ELHAMD ERP — الدليل المصوَّر' : 'ELHAMD ERP — Illustrated Handbook'}</title>
<base href="${pathToFileURL(BOOK).href}/" />
<style>
${warmCss}
@page { size: A4; margin: 18mm 16mm 20mm 16mm; }
* { box-sizing: border-box; }
html { font-size: 10.5pt; }
body {
  margin: 0;
  font-family: 'Noto Sans Arabic', system-ui, sans-serif;
  color: #1f1b17;
  line-height: 1.55;
  background: #fff;
}
.cover {
  height: 253mm;
  display: flex; flex-direction: column; justify-content: center; gap: 10mm;
  text-align: center; break-after: page;
}
.cover .mark {
  width: 26mm; height: 26mm; margin: 0 auto; border-radius: 4mm;
  background: #903f00; color: #fff; font-size: 30pt; font-weight: 700;
  display: flex; align-items: center; justify-content: center;
  font-family: 'Alexandria', sans-serif;
}
.cover h1 { font-family: 'Alexandria', sans-serif; font-size: 28pt; margin: 0; color: #903f00; }
.cover h2 { font-family: 'Alexandria', sans-serif; font-size: 15pt; margin: 0; color: #564338; font-weight: 600; }
.cover p { color: #564338; margin: 0; }
.cover .meta { font-family: 'JetBrains Mono', monospace; font-size: 9pt; color: #897267; }
.chapter { break-before: page; }
.chapter:first-of-type { break-before: auto; }
h1 { font-family: 'Alexandria', sans-serif; font-size: 20pt; color: #903f00; margin: 0 0 6mm; line-height: 1.25; }
h2 { font-family: 'Alexandria', sans-serif; font-size: 14pt; color: #1f1b17; margin: 8mm 0 3mm; border-bottom: 1px solid #ddc1b3; padding-bottom: 1.5mm; break-after: avoid; }
h3 { font-family: 'Alexandria', sans-serif; font-size: 11.5pt; color: #903f00; margin: 6mm 0 2mm; break-after: avoid; }
h4 { font-size: 10.5pt; margin: 4mm 0 1.5mm; break-after: avoid; }
p { margin: 0 0 2.5mm; }
ul, ol { margin: 0 0 3mm; padding-inline-start: 5mm; }
li { margin-bottom: 1mm; }
a { color: #903f00; text-decoration: none; }
.xref { color: #903f00; font-weight: 600; }
code { font-family: 'JetBrains Mono', monospace; font-size: 8.5pt; background: #f6ece6; padding: 0.3mm 1mm; border-radius: 1mm; }
pre.md-code { background: #f6ece6; border: 1px solid #eae1da; border-radius: 1.5mm; padding: 3mm; font-size: 7.8pt; white-space: pre-wrap; word-break: break-word; break-inside: avoid; }
pre.md-code code { background: none; padding: 0; font-size: inherit; }
blockquote { margin: 0 0 3mm; padding: 2mm 4mm; border-inline-start: 3px solid #b45309; background: #fcf2eb; color: #564338; }
blockquote p:last-child { margin-bottom: 0; }
hr { border: 0; border-top: 1px solid #ddc1b3; margin: 6mm 0; }
img { display: block; max-width: 100%; max-height: 215mm; width: auto; height: auto; margin: 0 auto; border: 1px solid #ddc1b3; border-radius: 1.5mm; }
figure { margin: 0 0 3mm; break-inside: avoid; }
table.md-table { width: 100%; border-collapse: collapse; margin: 0 0 4mm; font-size: 8.6pt; break-inside: auto; }
table.md-table th { background: #f6ece6; text-align: start; font-weight: 700; color: #1f1b17; }
table.md-table th, table.md-table td { border: 1px solid #ddc1b3; padding: 1.4mm 2mm; vertical-align: top; }
table.md-table tr { break-inside: avoid; }
${IS_AR ? `/* Arabic edition: let each code line pick its own direction so the ASCII
   flow diagrams are not reordered, and avoid breaking Latin tokens. */
pre.md-code { unicode-bidi: plaintext; text-align: start; }
pre.md-code code { unicode-bidi: plaintext; }
code { unicode-bidi: isolate; direction: ltr; }
/* A cell whose content is Latin (a key name, a code) should read left-to-right
   even inside the right-to-left page. */
table.md-table td, table.md-table th, .cover .meta { unicode-bidi: plaintext; }
img { max-height: 200mm; }` : ''}
</style>
</head>
<body>
<div class="cover">
  <div class="mark">ح</div>
  <h1>ELHAMD ERP</h1>
  <h2>${IS_AR ? 'الدليل المصوَّر — دليل الشاشات والعمليات الكامل' : 'Illustrated Handbook — The Complete Screen &amp; Operations Guide'}</h2>
  <p>${IS_AR ? 'كل وحدة وشاشة وعنصر ووسم وعملية في نظام تخطيط موارد المصنع.' : 'Every module, screen, label and operation of the factory ERP.'}</p>
  <p class="meta">ELHAMD ERP · ${new Date().toISOString().slice(0, 10)} · ${IS_AR ? '79 شاشة تصميم · ' : '79 design screens · '}${CHAPTERS.length} ${IS_AR ? 'فصول' : 'chapters'}</p>
</div>
${body}
</body>
</html>`;

writeFileSync(resolve(BOOK, OUT_HTML), html, 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(pathToFileURL(resolve(BOOK, OUT_HTML)).href, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1500);
await page.pdf({
  path: resolve(BOOK, OUT_PDF),
  format: 'A4',
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate:
    `<div style="width:100%; text-align:center; font-size:8px; color:#897267; font-family: sans-serif;">${IS_AR ? 'الدليل المصوَّر لنظام ELHAMD ERP' : 'ELHAMD ERP Illustrated Handbook'} &nbsp;·&nbsp; <span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
  margin: { top: '18mm', bottom: '20mm', left: '16mm', right: '16mm' },
});
await browser.close();
console.log(`wrote book/${OUT_PDF}`);
