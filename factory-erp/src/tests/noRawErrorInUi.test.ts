import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, expect } from 'vitest';

/**
 * Guards the invariant the whole localisation effort rests on: **an English error
 * message must never be rendered into the Arabic UI.**
 *
 * The runtime guarantee has two layers, and this test covers the layer that unit
 * tests structurally cannot:
 *
 *   1. `ToastProvider` localises every `type: 'error'` description — covered by
 *      `components/feedback/toast/Toast.test.tsx`.
 *   2. Any error text rendered DIRECTLY in JSX, or stored in component state and
 *      rendered later, bypasses that provider entirely. This test finds those.
 *
 * A source scan is the only thing that can catch #2: there is no way to unit-test
 * "a future page renders `error.message`", and the 111 existing toast sites show
 * how easily the pattern gets copy-pasted.
 *
 * Run standalone:  node scripts/scan-raw-error-ui.mjs
 */

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(p) && !p.includes('.test.')) out.push(p);
  }
  return out;
}

interface Finding {
  file: string;
  line: number;
  text: string;
  why: string;
}

const TOAST_CALL = /toast\(\s*\{([\s\S]{0,400}?)\}\s*\)/g;

const files = walk('src').map((f) => f.replace(/\\/g, '/'));

function scan(): Finding[] {
  const findings: Finding[] = [];
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const lines = src.split(/\r?\n/);

    // Line ranges covered by an ERROR toast. The provider localises the whole
    // description of every one of these, so a raw `.message` inside them is NOT
    // a leak — this is what keeps the ~111 existing sites out of the report
    // while still catching a NON-error toast, which is left untouched.
    const errorToastLines = new Set<number>();
    for (const m of src.matchAll(TOAST_CALL)) {
      if (!/type:\s*'error'/.test(m[1])) continue;
      const start = src.slice(0, m.index).split(/\r?\n/).length;
      const end = start + m[1].split(/\r?\n/).length;
      for (let n = start; n <= end; n++) errorToastLines.add(n);
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      // Comments explain the pattern in prose; they never render.
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
      if (errorToastLines.has(i + 1)) continue;

      // --- BYPASS 1: a raw message rendered straight into JSX ---------------
      if (/\{([A-Za-z_$][\w$]*)\??\.(message)\}/.test(line)) {
        findings.push({ file, line: i + 1, text: trimmed.slice(0, 140), why: 'JSX' });
        continue;
      }

      // --- BYPASS 2: a raw message stored in state and rendered later -------
      const isSetState = /set[A-Za-z]*\w*\s*\(/.test(line) && /\.message\b/.test(line);
      if (isSetState) {
        // Translation is often applied on an adjacent line (`toUserMessage(e)`
        // passed as the argument), so look at the immediate neighbourhood.
        const nearby = lines.slice(Math.max(0, i - 2), i + 2).join('\n');
        if (!/toUserMessage\s*\(/.test(nearby)) {
          findings.push({ file, line: i + 1, text: trimmed.slice(0, 140), why: 'STATE' });
        }
      }
    }

    // --- BYPASS 3: a raw message in a NON-error toast description ----------
    for (const m of src.matchAll(TOAST_CALL)) {
      const body = m[1];
      if (!/\.message\b/.test(body)) continue;
      if (/type:\s*'error'/.test(body)) continue;
      const lineNo = src.slice(0, m.index).split(/\r?\n/).length;
      findings.push({ file, line: lineNo, text: body.replace(/\s+/g, ' ').slice(0, 140), why: 'TOAST' });
    }
  }
  return findings;
}

/**
 * Triaged false positives. Each is a `.message` that is NOT an error reaching the
 * user, with the reason it is safe. A new entry must carry its justification —
 * that is the point of the allowlist.
 *
 * When a file is genuinely fixed, DELETE its entries rather than adding more.
 */
const ALLOWLIST: Record<string, string> = {
  'src/app/components/NotificationBell.tsx':
    '`n` is a Notification; `n.message` is authored Arabic business content, not an error.',
  'src/modules/settings/pages/NotificationsPage.tsx':
    '`n` is a Notification; `n.message` is authored Arabic business content, not an error.',
  'src/components/forms/PostingGateAlert.tsx':
    '`i` is a PostingGateIssue; src/lib/postingGates.ts authors every issue.message in Arabic.',
  'src/services/DocumentNumberService.ts':
    'isContentionError() is a private boolean predicate on a Firestore error. Never rendered.',
  'src/components/ux/ContextualError.tsx':
    '`ctx` comes from normalizeError(), which routes every branch through toUserMessage.',
  'src/modules/documents/pages/DocumentsPage.tsx':
    'Both sites are inside explanatory comments describing the defect that was fixed.',
};

describe('no raw error message can reach the Arabic UI', () => {
  const findings = scan().filter((f) => !ALLOWLIST[f.file]);

  test('the scan actually inspects the source tree', () => {
    // A silently-empty scan (wrong path, regex broken) would make this suite
    // permanently green while proving nothing.
    expect(files.length).toBeGreaterThan(100);
    expect(scan().length).toBeGreaterThan(0);
  });

  test('every allowlisted file still exists and still has the documented reason', () => {
    for (const file of Object.keys(ALLOWLIST)) {
      expect(files, `${file} is allowlisted but no longer exists — delete the entry`).toContain(file);
      expect(ALLOWLIST[file]!.length).toBeGreaterThan(20);
    }
  });

  test('no un-allowlisted site renders a raw `.message`', () => {
    const report = findings
      .map((f) => `  ${f.file}:${f.line}  [${f.why}]\n    ${f.text}`)
      .join('\n');
    expect(
      findings,
      `\nRaw error messages reaching user-facing code:\n${report}\n\n` +
        'Fix by wrapping in toUserMessage(...) from src/lib/errorMessages, or — if this\n' +
        'is a false positive — add the file to ALLOWLIST in this test with a reason.\n',
    ).toEqual([]);
  });

  test('the provider still localises error toasts (the layer this scan assumes)', () => {
    // If someone ever removes the localisation from ToastProvider, the ~111 toast
    // sites this scan deliberately skips would start leaking English with nothing
    // left to catch them.
    const toastSrc = readFileSync('src/components/feedback/toast/Toast.tsx', 'utf8');
    expect(toastSrc).toContain('localizeErrorToast');
    expect(toastSrc).toContain('toUserMessage');
  });
});