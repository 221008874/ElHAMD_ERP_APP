#!/usr/bin/env node
/**
 * Source-text integrity guard.
 *
 * ZERO Firestore I/O. A pure read of the tracked source tree.
 *
 * This exists because the two defects it catches are invisible to every other
 * gate in this repo — `tsc` type-checks codepoints happily, and the ESLint
 * config carries no stylistic rules, so nothing else fails on them:
 *
 *   1. U+FFFD REPLACEMENT CHARACTER. A byte sequence that was not valid UTF-8
 *      got decoded lossily at some point (wrong codepage, truncated paste, a
 *      merge across encodings). The original text is GONE — it is not a
 *      display or font problem, so it cannot be "fixed" by changing a font or
 *      by re-saving the file. It only reads back as boxes to the user.
 *      Real instance: all five `warehouseFormSchema` validation messages in
 *      `src/schemas/warehouseSchema.ts` were 49 replacement characters, so a
 *      clerk who left the warehouse code blank was shown five rows of boxes
 *      instead of "كود المستودع مطلوب".
 *
 *   2. CJK / stray non-Arabic script inside an Arabic string. Typing an IME in
 *      the wrong mode inserts a Han character into Arabic prose, and because
 *      the file is still valid UTF-8 and still type-correct, it ships. Real
 *      instances: `低于` in the seeded chart of accounts description
 *      (`src/services/AccountingService.ts`, account 5900) and `本次` in a
 *      depreciation table header
 *      (`src/modules/assets/pages/DepreciationSchedulePage.tsx`).
 *
 * Both are user-facing text corruption, so both are release blockers.
 *
 *   node audit/static/text-encoding-guard.mjs
 *
 * Exit 0 = clean. Exit 1 = at least one offence (each is printed with
 * file:line and the offending line so it can be fixed directly).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

/** Only application source is checked. Tests and audits are excluded on purpose. */
const SCAN_ROOTS = ['src', 'api'];
const SCAN_EXT = /\.(ts|tsx|js|jsx)$/;
const SKIP_DIR = new Set(['node_modules', 'dist', 'coverage', '__snapshots__']);

/** U+FFFD — the Unicode replacement character. */
const REPLACEMENT = /\uFFFD/;

/**
 * Han (CJK unified ideographs) plus the CJK punctuation and kana blocks, i.e.
 * the ranges a Chinese/Japanese IME can realistically insert. Deliberately
 * excludes Arabic, Latin and Hebrew, which the app legitimately uses.
 */
const CJK = /[\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIR.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && SCAN_EXT.test(entry.name)) yield full;
  }
}

const offences = [];
let scanned = 0;

for (const relRoot of SCAN_ROOTS) {
  const absRoot = join(ROOT, relRoot);
  let stats;
  try {
    stats = statSync(absRoot);
  } catch {
    continue;
  }
  if (!stats.isDirectory()) continue;

  for (const file of walk(absRoot)) {
    scanned++;
    const text = readFileSync(file, 'utf8');
    const rel = relative(ROOT, file);
    const lines = text.split(/\r?\n/);

    lines.forEach((line, i) => {
      if (REPLACEMENT.test(line)) {
        const count = (line.match(/\uFFFD/g) ?? []).length;
        offences.push({
          file: rel,
          line: i + 1,
          kind: 'U+FFFD',
          detail: `${count} replacement character${count === 1 ? '' : 's'} — source text is irrecoverably destroyed`,
          text: line.trim(),
        });
      }
      if (CJK.test(line)) {
        const chars = [...new Set([...line].filter((c) => CJK.test(c)))].join('');
        offences.push({
          file: rel,
          line: i + 1,
          kind: 'CJK',
          detail: `stray CJK character(s) ${JSON.stringify(chars)} inside Arabic prose`,
          text: line.trim(),
        });
      }
    });
  }
}

if (offences.length === 0) {
  console.log(`text-encoding-guard: clean — ${scanned} source files, 0 U+FFFD, 0 stray CJK`);
  process.exit(0);
}

console.error(`text-encoding-guard: ${offences.length} offence(s) — user-facing text corruption\n`);
for (const o of offences) {
  console.error(`  ${o.file}:${o.line}  [${o.kind}]  ${o.detail}`);
  console.error(`      ${o.text}`);
}
console.error(
  '\nU+FFFD means the original characters are GONE (lossy decode), so the string must be\n' +
    'retyped from intent. Do not attempt to repair it by changing fonts or re-saving the\n' +
    'file — that cannot restore deleted bytes.',
);
process.exit(1);
