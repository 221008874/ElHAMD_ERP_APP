/**
 * Bidi isolation for strings that mix machine tokens with Arabic prose.
 *
 * ## The problem
 *
 * An option's secondary line is built by joining parts with ` · `:
 *
 *     goodsReceiptOption -> `PO-000002 · 10 أصناف · 2026-11-02`
 *
 * The app is RTL. `PO-000002` is an LTR run, `10 أصناف` contains a number that
 * takes the paragraph direction, and ` · ` is **bidi-neutral**. A neutral
 * separator between two differently-directed runs resolves to the paragraph
 * direction, which lets the LTR run be reordered across it — so the line
 * rendered as:
 *
 *     GR-000014 · 10 PO-000002 · أصناف
 *
 * instead of `GR-000014` then `PO-000002 · 10 أصناف`. Same information, wrong
 * order, and the counts end up attached to the wrong token.
 *
 * ## Why the string itself is left alone
 *
 * The obvious fix is to wrap each part in U+2066/U+2069 when `join()` builds it.
 * That is rejected deliberately: `secondary` is a plain string that ~20 tests
 * assert on, is fed to `title` attributes, and doubles as the search haystack.
 * Packing invisible formatting characters into it would corrupt the search text
 * and break every one of those assertions for a purely visual problem. So the
 * data stays pristine and the isolation is applied where the RTL context lives —
 * see `BidiText` for rendered output and `bidiIsolated` for attributes.
 *
 * The repo already uses this convention (`DocumentChain.tsx` wraps a camelCase
 * field name in `<bdi>`); this generalises it to every option line.
 */

/**
 * A run of machine text: ASCII letters/digits plus the punctuation that binds
 * them into one token (`PO-000012`, `2026-09-01`, `ahmed@example.com`, `CC-01`).
 *
 * Deliberately excludes whitespace and ` · `, which are the neutral separators
 * that cause the reordering in the first place, and excludes Arabic — an
 * Arabic-script run must stay in the RTL flow. Arabic-Indic digits are excluded
 * too: they are Arabic numbers and already sit correctly in RTL.
 */
const MACHINE_RUN = /[A-Za-z0-9][A-Za-z0-9._/:#@+-]*/g;

export type BidiRun = { text: string; machine: boolean };

/** Splits `text` into alternating machine / non-machine runs. */
export function splitBidiRuns(text: string): BidiRun[] {
  const runs: BidiRun[] = [];
  let at = 0;
  MACHINE_RUN.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MACHINE_RUN.exec(text)) !== null) {
    if (m.index > at) runs.push({ text: text.slice(at, m.index), machine: false });
    runs.push({ text: m[0], machine: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), machine: false });
  return runs;
}

/**
 * The same isolation as a PLAIN STRING, for `title=` and other attributes where
 * React elements are not allowed. U+2066 (LEFT-TO-RIGHT ISOLATE) / U+2069 (POP
 * DIRECTIONAL ISOLATE) are the character equivalents of `<bdi dir="ltr">`; an
 * engine that does not support them ignores them, which is no worse than today.
 */
export function bidiIsolated(text: string): string {
  return splitBidiRuns(text)
    .map((r) => (r.machine ? `⁦${r.text}⁩` : r.text))
    .join('');
}
