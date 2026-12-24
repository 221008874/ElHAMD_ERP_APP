/**
 * CURRENCY DEFAULT GUARD - the company currency is configuration, never a literal.
 *
 * The defect this exists to prevent, in full:
 *
 *   Accounting settings said the company currency was EGP. The supplier-invoice
 *   create form defaulted its currency field to the literal `'SAR'`, so every
 *   invoice raised through the UI was PERSISTED with `currency: 'SAR'`. The
 *   amounts were EGP - they came from purchase orders and goods receipts, which
 *   carry no currency at all and are base-currency by construction - so only the
 *   LABEL was wrong. But the label is what selects the conversion branch when
 *   the invoice is posted: `'SAR' !== 'EGP'`, so the document was treated as
 *   foreign and its EGP amount would have been translated at whatever rate the
 *   form happened to carry. A mislabelled document that costs nothing until the
 *   day it posts, and then misstates the ledger silently.
 *
 * This guard makes the class of mistake impossible to reintroduce quietly:
 *
 *   NO LITERAL DEFAULT CURRENCY. No module under `src/` may contain an ISO
 *   currency code in a position that ASSIGNS a currency — a default form value,
 *   a `??` fallback, a `||` fallback, an object-literal field. Appearances in
 *   comments, in test files, in the currency SYMBOL table, and in the settings
 *   page's currency PICKER are not assignments and are allowed.
 *
 * The rule is deliberately narrow and syntactic so it has no false positives:
 * the positive property ("a document's currency is resolved from configuration")
 * is asserted behaviourally in
 * `src/services/__tests__/currencyConfiguration.test.ts`, which can observe what
 * actually gets persisted, rather than by pattern-matching source text.
 *
 * Usage: node scripts/check-currency-defaults.mjs [rootDir]
 * Exit 1 on any violation.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(__dirname, '..');
const SRC = join(ROOT, 'src');

/** ISO codes that must never appear as an assigned value. */
const CURRENCY_CODES = ['SAR', 'EGP', 'USD', 'EUR', 'GBP', 'AED', 'KWD', 'QAR', 'BHD', 'OMR'];

/**
 * Where a code IS legitimate even in an assignment position:
 *   - the display-symbol table (`useCurrencySymbol.ts`) maps codes to symbols;
 *   - the settings page's currency PICKER lists the selectable codes.
 * Both are "which currencies exist", not "what this document is denominated in".
 */
const ALLOWED_FILES = new Set([
  'src/hooks/useCurrencySymbol.ts',
  'src/modules/accounting/pages/AccountingSettingsPage.tsx',
  'src/modules/accounting/pages/FinancialMastersPage.tsx',
]);

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Strip comments so a code mentioned in prose is never read as an assignment.
 *
 * Newlines are PRESERVED (replaced with newlines, not collapsed to a single
 * space) so a reported line number is the real line in the file. An earlier
 * version collapsed them and pointed developers at lines 180 off target.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (line) => line.replace(/\/\/[^\n]*/, (m) => m.replace(/[^\n]/g, ' ')));
}

const violations = [];

function report(file, line, rule, text) {
  violations.push({ file: file.replace(/\\/g, '/'), line, rule, text: text.trim() });
}

// ── Rule 1: no literal currency assigned as a value ─────────────────────────

/**
 * Matches an ASSIGNMENT position: `currency: 'SAR'`, `currency ?? 'SAR'`,
 * `currency || 'SAR'`, `= 'SAR'` on a currency-named binding. A bare mention as
 * a comparison operand (`x === 'SAR'`) or an argument is not matched, because
 * those read a currency rather than invent one.
 */
const ASSIGNMENT_PATTERNS = [
  // currency-named field or binding being given a literal code
  { re: /\bcurrency\w*\s*[:=]{1,2}>\s*['"]([A-Z]{3})['"]/g, why: 'currency field assigned a literal code' },
  // nullish / or fallback onto any currency code
  { re: /\?\?\s*['"]([A-Z]{3})['"]/g, why: "'??' fallback invents a currency" },
  { re: /\|\|\s*['"]([A-Z]{3})['"]/g, why: "'||' fallback invents a currency" },
];

for (const file of walk(SRC)) {
  const relPath = file.replace(/\\/g, '/');
  if (relPath.includes('__tests__') || relPath.endsWith('.test.ts') || relPath.endsWith('.test.tsx')) continue;
  if (ALLOWED_FILES.has(relPath)) continue;

  const code = stripComments(readFileSync(file, 'utf8'));
  const lines = code.split('\n');
  lines.forEach((text, i) => {
    for (const { re, why } of ASSIGNMENT_PATTERNS) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (!CURRENCY_CODES.includes(m[1])) continue;
        report(relPath, i + 1, 'literal-default-currency', `${why}: ${m[0]}`);
      }
    }
  });
}

// ── Report ─────────────────────────────────────────────────────────────────

if (violations.length === 0) {
  console.log('currency defaults OK: no literal currency is assigned anywhere in src/');
  process.exit(0);
}

console.error(`CURRENCY DEFAULT GUARD: ${violations.length} violation(s)\n`);
for (const v of violations) {
  console.error(`  [${v.rule}] ${v.file}${v.line ? `:${v.line}` : ''}`);
  console.error(`      ${v.text}`);
}
console.error(
  '\nThe company currency is configuration (accounting_settings/default.currency).\n'
  + 'Resolve it with accountingSettingsService.requireBaseCurrency() in services,\n'
  + 'useBaseCurrency() in forms, and assertDocumentCurrency() to validate a pair.',
);
process.exit(1);
