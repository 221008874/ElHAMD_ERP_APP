/**
 * The Arabic-only guarantee, enforced.
 *
 * This app is Arabic. Three things used to break that silently, and none of
 * them fail a type check or a unit test:
 *
 *  1. A caught error rendered as `e.message`. The service layer throws in
 *     English by design (those strings are asserted verbatim and written to the
 *     audit log), so a toast that shows `e.message` shows raw English — and,
 *     worse, a raw internal id or a Firestore code. `toUserMessage` is the one
 *     place that turns an internal message into Arabic.
 *  2. A `description:` / `notes:` literal written into a Firestore document.
 *     Unlike an error, this never reaches a boundary that could translate it; it
 *     is rendered as-is in the ledger, the journal pages, and every accounting
 *     PDF/Excel export. (`narrationsArabic.test.ts` covers this class.)
 *  3. A number formatted with `toLocaleString('en-US')` or with no locale at
 *     all. The app renders Arabic-Indic digits everywhere else, so one Latin
 *     number in an Arabic table reads as a different document — and with no
 *     locale the digits depend on the CLERK'S browser, not on the app.
 *  4. Arabic that was decoded LOSSILY on its way into the file, so each non-ASCII
 *     character collapsed to U+FFFD and the label renders as "????". The ASCII
 *     around it stays valid, which is why this passes the type check, the build
 *     and every other test here while the screen shows replacement characters.
 *
 * The checks below are structural, not phrase lists, so they cover code written
 * tomorrow and not only what is translated today.
 */
import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');

const files: string[] = [];
(function walk(dir: string) {
  for (const entry of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git'].includes(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) { walk(full); continue; }
    if (!/\.tsx?$/.test(entry)) continue;
    if (/\.(test|spec)\.tsx?$/.test(entry)) continue;
    files.push(full);
  }
})(SRC);

const rel = (f: string) => relative(ROOT, f).replace(/\\/g, '/');
/** Reads a file listed in `files` (absolute path). */
const readAbs = (f: string) => readFileSync(f, 'utf8');
/** Reads a file named relative to `src/`, e.g. `readSrc('lib/arLocale.ts')`. */
const readSrc = (p: string) => readFileSync(join(SRC, p), 'utf8');
const parseAbs = (f: string, src = readAbs(f)) =>
  ts.createSourceFile(rel(f), src, ts.ScriptTarget.Latest, true,
    f.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const parseSrc = (p: string, src = readSrc(p)) =>
  ts.createSourceFile(p, src, ts.ScriptTarget.Latest, true,
    p.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const ARABIC_RE = /[\u0600-\u06FF]/;

describe('1. no user-facing surface renders a raw error message', () => {
  /** Object keys whose value ends up on screen. */
  const SINK_KEYS = new Set([
    'description', 'message', 'detail', 'details', 'body', 'text', 'error',
    'errorMessage', 'helperText', 'hint', 'reason', 'label', 'title', 'note',
  ]);
  const SINK_FNS = new Set([
    'toast', 'toastError', 'toastSuccess', 'toastInfo', 'notify', 'showToast',
    'surfaceError', 'setError', 'setMessage', 'setBanner', 'alert', 'window.alert',
  ]);

  const offenders: string[] = [];

  /** Identifiers that hold a caught or unhandled error. */
  const ERROR_BASES =
    /^(e|err|error|ex|exc|cause|causeError|effectiveError|liveError|mutationError|queryError|saveError|submitError)$/i;

  /**
   * `formState.errors.x?.message` (Zod, already Arabic in src/schemas) and
   * `gate.issues[i].message` (already Arabic from src/lib/postingGates.ts).
   */
  const usedAsFormError = (text: string) =>
    /formState\.errors|\berrors\.|\.issues|issues\[/.test(text);

  /**
   * Direct `.message` reads are only a UI problem where UI is rendered. The
   * service layer deliberately keeps its English text: it is asserted verbatim in
   * unit tests and written into audit records and the console for support — that
   * is data, not screen copy, and `narrationsArabic.test.ts` governs what a
   * reader actually sees there.
   */
  const isRenderingFile = (r: string) =>
    r.startsWith('src/app/') ||
    r.startsWith('src/components/') ||
    r.startsWith('src/modules/') ||
    r.startsWith('src/hooks/');

  for (const file of files) {
    // The translation module itself, and the internal classification helper that
    // legitimately needs the untranslated text, are the only exceptions.
    const r = rel(file);
    if (r === 'src/lib/errorMessages.ts') continue;

    const sf = parseAbs(file);
    const rendering = isRenderingFile(r);

    const touchesMessage = (node: ts.Node) => {
      let raw = false;
      let viaSafe = false;
      (function w(n) {
        if (ts.isPropertyAccessExpression(n) && n.name.text === 'message') raw = true;
        if (ts.isCallExpression(n) && n.expression.getText(sf) === 'toUserMessage') viaSafe = true;
        ts.forEachChild(n, w);
      })(node);
      return { raw, viaSafe };
    };

    /** True when this sink value is a pre-localised source, not an error. */
    const preLocalised = (node: ts.Node) =>
      usedAsFormError(node.getText(sf)) || !rendering;

    (function visit(node: ts.Node) {
      if (ts.isPropertyAssignment(node)) {
        const key = node.name.getText(sf).replace(/['"]/g, '');
        if (SINK_KEYS.has(key)) {
          const { raw, viaSafe } = touchesMessage(node.initializer);
          if (raw && !viaSafe && !preLocalised(node.initializer)) {
            const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            offenders.push(`${r}:${lc.line + 1}  [${key}]`);
          }
        }
      }
      if (ts.isCallExpression(node)) {
        const fn = node.expression.getText(sf);
        const base = fn.split('.').pop();
        if (SINK_FNS.has(fn) || SINK_FNS.has(base)) {
          for (const a of node.arguments) {
            const { raw, viaSafe } = touchesMessage(a);
            if (raw && !viaSafe && !preLocalised(a)) {
              const lc = sf.getLineAndCharacterOfPosition(a.getStart(sf));
              offenders.push(`${r}:${lc.line + 1}  [${fn}()]`);
            }
          }
        }
      }
      // A bare `x.message` rendered as JSX or returned. Restricted to an
      // error-shaped base so it does not fire on unrelated objects:
      //   - react-hook-form validation (`formState.errors.x?.message`) comes from
      //     src/schemas/*Schema.ts, whose messages are already Arabic, and never
      //     passes through this boundary;
      //   - `gate.issues[i].message` comes from src/lib/postingGates.ts, also
      //     already Arabic.
      if (isRenderingFile(r) && (ts.isPropertyAccessExpression(node) || ts.isPropertyAccessChain?.(node))) {
        const base = ts.isIdentifier(node.expression) ? node.expression.text : null;
        // Already inside the boundary: `toUserMessage(error.message, …)`.
        const insideBoundary = (() => {
          let p: ts.Node | undefined = node.parent;
          while (p) {
            if (ts.isCallExpression(p)) {
              const callee = p.expression.getText(sf);
              if (callee === 'toUserMessage' || callee.startsWith('console.')) return true;
              return false;
            }
            if (ts.isPropertyAssignment(p) || ts.isJsxAttribute(p)) return false;
            p = p.parent;
          }
          return false;
        })();
        if (
          node.name.text === 'message' &&
          base &&
          ERROR_BASES.test(base) &&
          !insideBoundary &&
          !usedAsFormError(node.getText(sf))
        ) {
          const parent = node.parent;
          const inSink =
            ts.isJsxExpression(parent) ||
            (ts.isPropertyAssignment(parent) && SINK_KEYS.has(parent.name.getText(sf).replace(/['"]/g, ''))) ||
            (ts.isReturnStatement(parent) && parent.expression === node) ||
            (ts.isJsxAttribute(parent.parent) === false && ts.isCallExpression(parent));
          if (inSink) {
            const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            offenders.push(`${r}:${lc.line + 1}  [\`.${base}.message\`]`);
          }
        }
      }
      ts.forEachChild(node, visit);
    })(sf);
  }

  test('every toast / banner / error state goes through toUserMessage', () => {
    expect(
      offenders,
      `these surfaces render a raw \`error.message\`. The service layer throws in `
        + `English on purpose (those strings are asserted verbatim and stored in the `
        + `audit log), so an untranslated \`e.message\` puts English text and internal `
        + `identifiers into an Arabic-only UI. Wrap it in toUserMessage(e, { fallback }):\n  `
        + offenders.join('\n  '),
    ).toEqual([]);
  });
});

describe('2. the error boundary itself is reachable and Arabic', () => {
  test('toUserMessage is exported and degrades to Arabic for an unknown error', async () => {
    const { toUserMessage, translateError } = await import('../lib/errorMessages');
    expect(translateError('a message nobody has ever mapped')).toBeNull();
    const out = toUserMessage(new Error('a message nobody has ever mapped'));
    expect(out).toMatch(/[\u0600-\u06FF]/);
    expect(out).not.toMatch(/[A-Za-z]{3,}/);
  });

  test('an Arabic message passes through verbatim, punctuation included', async () => {
    const { translateError } = await import('../lib/errorMessages');
    const msg = 'الحساب غير نشط. أعد تسجيل الدخول.';
    expect(translateError(msg)).toBe(msg);
  });

  test('the shared locale is exported so ad-hoc formatters have something to reach for', () => {
    // A private constant is what let `toLocaleDateString()` (browser locale)
    // creep back in; `AR_EG` is the exported handle that prevents it.
    expect(readSrc('lib/arLocale.ts')).toMatch(/export const AR_EG/);
  });
});

describe('3. no ad-hoc Latin-digit number or date formatting', () => {
  /**
   * `'en-US'`, an explicit non-Arabic locale, or NO locale argument at all —
   * the last being the worst, because the numerals then follow the clerk's
   * browser rather than the app.
   */
  const BAD_NUMBER = /\.toLocaleString\(\s*(?!\s*['"]ar)/;
  const BAD_DATE = /\.toLocaleDateString\(\s*\)/;
  const BAD_TIME = /\.toLocaleTimeString\(\s*\)/;

  const offenders: string[] = [];

  for (const file of files) {
    // arLocale.ts is where the locale is DEFINED; every other module must reach
    // for it rather than spell a locale of its own.
    if (rel(file) === 'src/lib/arLocale.ts') continue;
    const src = readAbs(file);
    const sf = parseAbs(file, src);
    (function visit(node: ts.Node) {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].includes(
          node.expression.name.text,
        )
      ) {
        const first = node.arguments[0];
        const locale =
          first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
            ? first.text
            : first
              ? 'EXPR'
              : null;
        const isAr = typeof locale === 'string' && /^ar(-|$)/.test(locale);
        const bare = locale === null;
        const method = node.expression.name.text;
        const bad =
          (method === 'toLocaleString' && (BAD_NUMBER.test(node.getText(sf)) || isAr === false && locale !== null)) ||
          (method === 'toLocaleDateString' && (BAD_DATE.test(node.getText(sf)) || bare)) ||
          (method === 'toLocaleTimeString' && bare);
        if (bad && !isAr) {
          const lc = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          offenders.push(`${rel(file)}:${lc.line + 1}  ${node.getText(sf).slice(0, 90)}`);
        }
      }
      ts.forEachChild(node, visit);
    })(sf);
  }

  test('formatting goes through arLocale (ar-EG → Arabic-Indic digits)', () => {
    expect(
      offenders,
      `these format a number or date WITHOUT the app locale. Everything else renders `
        + `Arabic-Indic digits, so one of these reads as a different document — and with `
        + `no locale argument the numerals depend on the clerk's browser. Use fmtNum / `
        + `fmtCurrency / toLocaleDateString / AR_EG from src/lib/arLocale.ts:\n  `
        + offenders.join('\n  '),
    ).toEqual([]);
  });
});

describe('4. no mis-decoded Arabic anywhere in src/', () => {
  /**
   * UTF-8 Arabic re-decoded as a Latin codepage lands in the Arabic
   * Presentation Forms blocks. Real source never uses those. Box-drawing
   * characters (U+2500–U+259F) are excluded on purpose — this repo uses them as
   * comment rules — as is U+FEFF, a byte-order mark some files legitimately carry.
   */
  const PRES_FORMS = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;

  test('no mojibake in any source file', () => {
    const offenders: string[] = [];
    for (const file of files) {
      readAbs(file)
        .split(/\r?\n/)
        .forEach((l, i) => {
          if (PRES_FORMS.test(l.replace(/^\uFEFF/, ''))) {
            offenders.push(`${rel(file)}:${i + 1}`);
          }
        });
    }
    expect(
      offenders,
      `these lines contain mis-decoded Arabic (a shell pipeline re-decoded UTF-8 with a `
        + `Latin codepage):\n  ${offenders.join('\n  ')}`,
    ).toEqual([]);
  });

  /**
   * The second, quieter corruption mode: a LOSSY decode. Here the non-ASCII
   * codepoints are not re-encoded into Presentation Forms, they are destroyed and
   * each one collapses to a single U+FFFD REPLACEMENT CHARACTER. Because the
   * surrounding ASCII stays valid, the file still parses and still type-checks —
   * only the rendered string is gone. That is how five Arabic labels in
   * ChartOfAccountsPage shipped as `label="????? ????? ????? ???????????"` while
   * every other check stayed green.
   *
   * U+FFFD is never legitimate in source, so this is an unconditional ban rather
   * than a heuristic. It covers test files too (the `files` list excludes them):
   * a lossy decode inside an assertion or an Arabic fixture silently changes what
   * the suite verifies, which is worse than a visible failure.
   */
  test('no replacement characters (U+FFFD) from a lossy decode', () => {
    const REPLACEMENT = '\uFFFD';
    const offenders: string[] = [];

    (function walk(dir: string) {
      for (const entry of readdirSync(dir)) {
        if (['node_modules', 'dist', '.git'].includes(entry)) continue;
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(ts|tsx|css|json|md|html)$/.test(entry)) continue;

        readFileSync(full, 'utf8')
          .split(/\r?\n/)
          .forEach((l, i) => {
            const n = l.split(REPLACEMENT).length - 1;
            if (n > 0) offenders.push(`${rel(full)}:${i + 1}  (${n})`);
          });
      }
    })(SRC);

    expect(
      offenders,
      `these lines contain U+FFFD, meaning the file was decoded lossily and the `
        + `original text is unrecoverable from it. Every non-ASCII character in the `
        + `line was replaced, so the string renders as "???". Rewrite the literal `
        + `in a UTF-8-aware editor (or a Node script using fs.writeFileSync) rather `
        + `than round-tripping it through a shell:\n  ${offenders.join('\n  ')}`,
    ).toEqual([]);
  });
});

describe('5. the Arabic dictionary is not a dead letter', () => {
  test('every value in ar.ts is Arabic, or a deliberate token', () => {
    const src = readSrc('i18n/ar.ts');
    const sf = parseSrc('i18n/ar.ts', src);

    /** Tokens that are legitimately Latin in an Arabic UI. */
    const ALLOWED = /^(ELHAMD ERP|B|KB|MB|XLSX|PNG|JPG|JPEG|PDF|DOCX|CSV|name@example\.com|[A-Z]{3})$/;

    const offenders: string[] = [];
    (function visit(node: ts.Node) {
      if (ts.isPropertyAssignment(node)) {
        const key = node.name.getText(sf).replace(/['"]/g, '');
        const init = node.initializer;
        if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
          const v = init.text.trim();
          // An interpolation-only template has no visible text of its own.
          if (v && !v.includes('${') && !ARABIC_RE.test(v) && !ALLOWED.test(v)) {
            const lc = sf.getLineAndCharacterOfPosition(init.getStart(sf));
            offenders.push(`  ${key} = "${v}"  (ar.ts:${lc.line + 1})`);
          }
        }
      }
      ts.forEachChild(node, visit);
    })(sf);

    expect(
      offenders,
      `untranslated values in the Arabic dictionary:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });
});
