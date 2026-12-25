/**
 * Right-to-left text preparation for the PDF renderer.
 *
 * ## The problem
 *
 * pdfkit (behind pdfmake) shapes Arabic correctly through fontkit, but it does
 * NOT run the Unicode Bidirectional Algorithm's reordering step (UAX #9, L2).
 * A pure Arabic line happens to read correctly, because the shaper reverses the
 * whole right-to-left run and an Arabic reader reverses it again while reading.
 * A line that MIXES directions does not: the runs keep their logical order, so
 *
 *     صفحة 1 من 2
 *
 * is painted as [صفحة][1][من][2] and an Arabic reader, starting from the right,
 * reads "2 من 1 صفحة". The same defect moves a trailing colon to the wrong side
 * of a label ("السجل الضريبي: 3001234567" paints the colon left of the number)
 * and reverses a grouped amount's digit groups when a separator splits it into
 * several runs ("12,500.00" -> "00.500,12").
 *
 * The HTML print sheet is unaffected: it is rendered by the browser, which
 * implements the full algorithm. Only the PDF needs this.
 *
 * ## The approach
 *
 * Reorder the RUNS exactly as UAX #9 L2 would, but keep the text inside each
 * run in logical order. The shaper still reverses each right-to-left run
 * itself, so leaving the run logical is what makes its own reversal land on
 * the correct visual order. The result is fed to pdfmake as a plain string.
 *
 * Levels follow the part of UAX #9 that matters for this data:
 *  - Arabic-script letters are level 1 (right-to-left),
 *  - Latin letters and digits are level 2 (left-to-right; in a right-to-left
 *    paragraph European numbers get level 2, which is also why a grouped
 *    number stays one unit),
 *  - a neutral run takes its neighbours' level when both agree (N1), and the
 *    paragraph direction (right-to-left) otherwise (N2).
 *
 * ## One rendering quirk this compensates for
 *
 * The shaper resolves bidi WITHIN a glued token. If an LTR run touches an RTL
 * run with no space between them, the two land in the wrong relative order
 * ("...1صفحة" reads as "1 صفحة"). A space is therefore guaranteed at every
 * direction boundary.
 *
 * ## Known limitation
 *
 * The shaper also swallows a space at the far end of an RTL run, so in a
 * right-aligned all-Arabic line the leftmost two words can print tight. This
 * module deliberately does not paper over it with an extra trailing space:
 * that would alter every Arabic string (and every exact-match consumer) to
 * compensate for one tight gap. The order defect - words and numbers read in
 * the wrong sequence - is the one that changes meaning, and it is fixed.
 */

/** Strong direction of a character, for the purposes of this module. */
type Strong = 'R' | 'L' | 'EN';

const ARABIC_INDIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;

function strongType(ch: string): Strong | null {
  if (ARABIC_INDIC_DIGITS.test(ch)) return 'EN';
  const code = ch.codePointAt(0) ?? 0;
  if (
    (code >= 0x0590 && code <= 0x08ff) // Arabic, Hebrew, Syriac, Thaana…
    || (code >= 0xfb50 && code <= 0xfdff) // Arabic presentation forms A
    || (code >= 0xfe70 && code <= 0xfeff) // Arabic presentation forms B
  ) {
    return 'R';
  }
  if (/[A-Za-z]/.test(ch)) return 'L';
  if (/[0-9]/.test(ch)) return 'EN';
  return null;
}

/** True when the text contains at least one Arabic-script letter. */
export function hasArabic(text: string): boolean {
  return [...text].some((ch) => strongType(ch) === 'R');
}

/**
 * Reorder runs for a right-to-left paragraph, keeping every run's text in
 * logical order (see the module comment for why that is the correct output for
 * a shaper that reverses RTL runs itself).
 *
 * Pure and synchronous. An all-LTR string is returned unchanged: every
 * character is level 2, i.e. a single run, and reordering one run is identity.
 */
export function reorderRtlRuns(text: string): string {
  if (!text) return '';
  const chars = [...text];
  const levels: Array<0 | 1 | 2> = chars.map((ch) => {
    const strong = strongType(ch);
    return strong === 'R' ? 1 : strong ? 2 : 0;
  });

  // N1/N2: a neutral run adopts its neighbours' level when both agree,
  // otherwise the paragraph direction (1 = RTL).
  for (let i = 0; i < levels.length; i += 1) {
    if (levels[i] !== 0) continue;
    let end = i;
    while (end < levels.length && levels[end] === 0) end += 1;
    const before = levels[i - 1];
    const after = levels[end];
    const resolved: 1 | 2 = before !== undefined && before === after ? (before as 1 | 2) : 1;
    for (let k = i; k < end; k += 1) levels[k] = resolved;
    i = end - 1;
  }

  // Maximal runs of one level.
  const runs: Array<{ level: 1 | 2; text: string }> = [];
  for (let i = 0; i < chars.length; i += 1) {
    const level = levels[i] as 1 | 2;
    const last = runs[runs.length - 1];
    if (last && last.level === level) last.text += chars[i];
    else runs.push({ level, text: chars[i]! });
  }

  // L2, applied to RUNS: reverse level-2 sequences, then the whole line.
  for (let i = 0; i < runs.length;) {
    if (runs[i]!.level < 2) {
      i += 1;
      continue;
    }
    let end = i;
    while (end < runs.length && runs[end]!.level >= 2) end += 1;
    runs.splice(i, end - i, ...runs.slice(i, end).reverse());
    i = end;
  }
  runs.reverse();

  // Guarantee a space at each direction boundary (quirk 1).
  let out = '';
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i]!;
    const previous = runs[i - 1];
    const prevChar = out[out.length - 1];
    const nextChar = run.text[0];
    if (
      previous && previous.level !== run.level
      && prevChar !== undefined && nextChar !== undefined
      && !/\s/.test(prevChar) && !/\s/.test(nextChar)
    ) {
      out += ' ';
    }
    out += run.text;
  }
  return out;
}

/**
 * The string that should be handed to pdfmake for a piece of user/business
 * text. Non-Arabic text is returned untouched; a single-run Arabic string is
 * also returned unchanged (reordering one run is identity), so the common case
 * costs nothing and changes nothing.
 */
export function prepareRtlText(text: string): string {
  if (!text || !hasArabic(text)) return text;
  return reorderRtlRuns(text);
}

/**
 * Apply `prepareRtlText` to every `text` value in a pdfmake content tree,
 * in place of hand-wrapping each node at the call site (a new node would
 * otherwise silently skip the treatment).
 *
 * Only `text` is touched: `qr`, styles, widths, colours and document metadata
 * are not display text. A `text` array (pdfmake's span form) is transformed
 * element by element.
 */
export function prepareContentText<T>(node: T): T {
  if (typeof node === 'string') return node as T;
  if (Array.isArray(node)) return node.map((item) => prepareContentText(item)) as T;
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(record)) {
      if (key === 'text') {
        if (typeof value === 'string') record[key] = prepareRtlText(value);
        else record[key] = prepareContentText(value);
      } else if (key !== 'qr' && value && typeof value === 'object') {
        record[key] = prepareContentText(value);
      }
    }
  }
  return node;
}
