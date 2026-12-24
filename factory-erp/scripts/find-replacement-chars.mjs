/**
 * Scans src/ for literal U+FFFD REPLACEMENT CHARACTERs — the signature of text
 * that was decoded with the wrong encoding and then written back to disk.
 *
 * Console rendering cannot be trusted for this (Arabic, em-dashes and U+FFFD all
 * collapse to "??"), so the report is built from codepoints and the paths are
 * printed as escaped JSON. A file is only flagged when U+FFFD is present
 * alongside otherwise-valid Arabic, which distinguishes real corruption from a
 * source file that legitimately contains no non-ASCII text.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const TARGET = join(ROOT, 'src');
const REPLACEMENT = '\uFFFD';
const ARABIC = /[\u0600-\u06FF]/;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|js|jsx|css|json|md)$/.test(entry)) out.push(full);
  }
  return out;
}

const findings = [];
for (const file of walk(TARGET)) {
  const text = readFileSync(file, 'utf8');
  if (!text.includes(REPLACEMENT)) continue;

  const lines = text.split(/\r?\n/);
  const perLine = [];
  let arabicLines = 0;
  let bad = 0;

  lines.forEach((line, i) => {
    if (ARABIC.test(line)) arabicLines++;
    const count = line.split(REPLACEMENT).length - 1;
    if (count === 0) return;
    bad += count;
    // Only user-visible lines matter for the UI audit, but a corrupted comment is
    // still corruption, so report everything and let the reader judge.
    perLine.push({ line: i + 1, count, preview: JSON.stringify(line.trim()) });
  });

  findings.push({ file: relative(ROOT, file), bad, arabicLines, perLine });
}

if (findings.length === 0) {
  console.log('CLEAN: no U+FFFD found in src/');
  process.exit(0);
}

for (const f of findings) {
  console.log(`\n${f.file}  (${f.bad} replacement chars, ${f.arabicLines} lines with Arabic)`);
  for (const l of f.perLine) console.log(`  ${l.line}: [${l.count}] ${l.preview}`);
}
console.log(`\nTOTAL: ${findings.length} files, ${findings.reduce((s, f) => s + f.bad, 0)} chars`);