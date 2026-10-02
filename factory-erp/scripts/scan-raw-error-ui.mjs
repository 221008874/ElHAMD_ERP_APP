import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Source-level scan for raw error messages reaching UI-facing code.
 *
 * The ToastProvider localises `type: 'error'` descriptions, so a raw
 * `e.message` passed to `toast()` is safe. Everything else is NOT automatically
 * safe: inline banners, `title` fields (titles are Arabic-authored, a raw
 * message in a title renders verbatim), and any JSX that renders
 * `{error.message}` directly.
 *
 * Categories:
 *   PASSED_TO_TOAST   raw message goes through the provider → localised
 *   LOGGED_ONLY       console / dev-only → fine
 *   BANNER_TRANSLATED setState(...) was wrapped in toUserMessage → fine
 *   USER_FACING_RAW   renders a raw error string to the user → DEFECT
 */

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(p) && !p.includes('.test.')) out.push(p);
  }
  return out;
}

const files = walk('src');

// Any `.message` read off an error-ish identifier.
const MESSAGE_READ =
  /(?<recv>[A-Za-z_$][\w$]*)\??\.(message)\b/g;
// `toast({ ... description: <expr> })` — capture the description expression.
const TOAST_CALL = /toast\(\s*\{([\s\S]{0,400}?)\}\s*\)/g;

const findings = [];

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;

    // --- JSX rendering a raw message: {something.message} -------------------
    const jsx = /\{([A-Za-z_$][\w$]*)\??\.(message)\}/.exec(line);
    if (jsx) {
      findings.push({
        file,
        line: i + 1,
        kind: 'JSX_RENDER',
        category: 'USER_FACING_RAW',
        text: trimmed.slice(0, 150),
      });
      continue;
    }

    const reads = [...line.matchAll(MESSAGE_READ)];
    if (reads.length === 0) continue;

    for (const m of reads) {
      const recv = m[1];
      const inConsole = /console\.(error|warn|log|info|debug)/.test(line);

      // toUserMessage(...) — the translator swallowed it.
      const inTranslator = /toUserMessage\s*\(/.test(line);

      // setState assigned straight from `.message` → inline banner.
      const setStateTarget = /set[A-Za-z]*\w*\s*\(\s*`?[^)]*\.message/.test(line);
      // …and whether that call was already wrapped by an earlier edit.
      const wrappedNearby =
        setStateTarget &&
        (line.includes('toUserMessage') ||
          /toUserMessage\s*\(/.test(src.split(/\r?\n/).slice(Math.max(0, i - 2), i).join('\n')));

      let category;
      if (inConsole) category = 'LOGGED_ONLY';
      else if (inTranslator || wrappedNearby) category = 'BANNER_TRANSLATED';
      else if (setStateTarget) category = 'USER_FACING_RAW';
      else category = 'REVIEW';

      findings.push({ file, line: i + 1, kind: 'MESSAGE_READ', category, text: trimmed.slice(0, 150) });
    }
  }

  // --- toast() description / title expressions -----------------------------
  for (const m of src.matchAll(TOAST_CALL)) {
    const body = m[1];
    const lineNo = src.slice(0, m.index).split(/\r?\n/).length;
    if (!/\.message\b/.test(body)) continue;

    // The provider localises EVERY `type: 'error'` description, however it was
    // built. So a raw `.message` in an ERROR toast is safe. A raw `.message` in
    // a NON-error toast is NOT: the provider deliberately leaves success / info
    // copy untouched, so English there reaches the screen verbatim.
    const isErrorToast = /type:\s*'error'/.test(body);
    const viaTranslator = /toUserMessage\s*\(/.test(body);

    findings.push({
      file,
      line: lineNo,
      kind: 'TOAST',
      category: isErrorToast ? 'PASSED_TO_TOAST_PROVIDER' : 'USER_FACING_RAW',
      text: body.replace(/\s+/g, ' ').slice(0, 150),
    });
    void viaTranslator;
  }
}

const byCat = findings.reduce((acc, f) => {
  (acc[f.category] ??= []).push(f);
  return acc;
}, {});

console.log(`scanned ${files.length} source files\n`);
for (const cat of Object.keys(byCat).sort()) {
  console.log(`${cat}: ${byCat[cat].length}`);
}

for (const cat of ['USER_FACING_RAW', 'REVIEW']) {
  if (!byCat[cat]?.length) continue;
  console.log(`\n=== ${cat} (${byCat[cat].length}) ===`);
  for (const f of byCat[cat]) {
    console.log(`${f.file}:${f.line}  [${f.kind}]\n    ${f.text}`);
  }
}