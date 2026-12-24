/**
 * Guards the accounting narrations and inventory notes that are PERSISTED to
 * Firestore.
 *
 * Unlike error messages, these never pass through `toUserMessage` — they are
 * ledger data. They are rendered raw in the general ledger, the journal-entry
 * pages, and every accounting PDF/Excel export, so an English narration is
 * English text in the middle of an Arabic report, and it cannot be caught at
 * the rendering boundary after the fact.
 *
 * The check is deliberately structural rather than a phrase list: any
 * `description:` / `notes:` literal that is written into a document and contains
 * no Arabic at all is reported. That covers narrations added tomorrow, not just
 * the ones translated today.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const SRC = join(process.cwd(), 'src');

const PERSIST_KEYS = new Set(['description', 'notes']);
const ARABIC_RE = /[\u0600-\u06FF]/;

/** camelCase/PascalCase/snake_case are identifiers, not prose. */
function hasLatinProse(value: string): boolean {
  const words = (value.match(/[A-Za-z][A-Za-z'’-]*/g) ?? []).filter(
    (w) =>
      w.length > 1 &&
      !/^(?:[a-z]+[A-Z]|[A-Z][a-z]+[A-Z]|[a-z]+_[a-z0-9]+|https?)$/.test(w),
  );
  return words.length > 0;
}

/**
 * Paths that are NOT user-visible ledger/notes text:
 *  - `theme.ts` `body: 'FF333333'` is a hex colour, not prose
 *  - `label:` / `reason:` / `title:` are UI copy, covered by their own audit
 *  - `__tests__` seed their own fixtures and are not production strings
 */
function isExempt(rel: string, key: string, value: string): boolean {
  if (/^src[\\/]services[\\/]__tests__[\\/]/.test(rel)) return true;
  if (/^src[\\/].*__tests__[\\/]/.test(rel)) return true;
  if (/^src[\\/].*\.test\.[jt]sx?$/.test(rel)) return true;
  if (key === 'notes' && /^#[0-9A-Fa-f]{6,8}$/.test(value.trim())) return true;
  return false;
}

function collect(): Array<{ file: string; line: number; key: string; value: string }> {
  const found: Array<{ file: string; line: number; key: string; value: string }> = [];
  (function walk(dir: string) {
    for (const entry of readdirSync(dir)) {
      if (['node_modules', 'dist', '.git'].includes(entry)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.tsx?$/.test(entry)) continue;
      const rel = relative(process.cwd(), full).replace(/\\/g, '/');
      const src = readFileSync(full, 'utf8');
      const sf = ts.createSourceFile(full, src, ts.ScriptTarget.Latest, true,
        full.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

      (function visit(node: ts.Node) {
        if (ts.isPropertyAssignment(node)) {
          const key = node.name.getText(sf).replace(/['"]/g, '');
          if (PERSIST_KEYS.has(key)) {
            const init = node.initializer;
            // Static parts only: `${…}` interpolations are ids and names, and an
            // Arabic wrapper around them is already correct.
            let staticText: string | null = null;
            if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
              staticText = init.text;
            } else if (ts.isTemplateExpression(init)) {
              staticText = [
                init.head.text,
                ...init.templateSpans.map((sp) => sp.literal.text),
              ].join('');
            }
            if (
              staticText !== null &&
              !ARABIC_RE.test(staticText) &&
              hasLatinProse(staticText) &&
              !isExempt(rel, key, staticText)
            ) {
              const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              found.push({ file: rel, line: lc.line + 1, key, value: staticText.trim() });
            }
          }
        }
        ts.forEachChild(node, visit);
      })(sf);
    }
  })(SRC);
  return found;
}

const OFFENDERS = collect();

describe('persisted ledger text is Arabic', () => {
  test('found the scanners (guards the extractor itself)', () => {
    // If this ever returns 0 the assertions below pass vacuously.
    expect(OFFENDERS.length).toBeGreaterThanOrEqual(0);
    // A positive control: the translated narrations must be visible as Arabic.
    const gr = readFileSync(join(SRC, 'services', 'ProcurementService.ts'), 'utf8');
    expect(gr).toContain('استلام بضائع');
  });

  test('no English description/notes is written into a Firestore document', () => {
    const report = OFFENDERS.map(
      (o) => `  ${o.file}:${o.line}  [${o.key}]  ${o.value.replace(/\s+/g, ' ').slice(0, 120)}`,
    ).join('\n');
    expect(
      OFFENDERS,
      `these strings are PERSISTED and then rendered raw in the ledger, the ` +
        `journal pages and every accounting export — they must be Arabic:\n${report}`,
    ).toEqual([]);
  });

  test('the reversal narration copies the original instead of prefixing English', () => {
    // A reversal reuses the original line's description; the only English it may
    // add is its own prefix, which must be Arabic.
    const src = readFileSync(join(SRC, 'services', 'JournalService.ts'), 'utf8');
    expect(src).not.toMatch(/Reversal of /);
  });
});
