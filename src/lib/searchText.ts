/**
 * Arabic-aware text normalisation for client-side search.
 *
 * A clerk types what they see on screen, and what they see is not what is
 * stored: the same word may be written with or without diacritics, with an
 * alef variant (أ إ آ ا), with a ta marbuta (ة) or a ha (ه), with a tatweel,
 * or with Arabic-Indic digits (٠١٢) instead of Latin ones (012). A plain
 * `toLowerCase().includes()` misses all of those, which reads as "the search
 * is broken" when the item is right there in the list.
 *
 * This module is the single normalisation used by every in-app filter (the
 * sidebar filter and the command palette), so the two can never disagree
 * about what "matches".
 */

/** Harakat, tanwin, shadda, sukun, superscript alef and the Quranic marks. */
const ARABIC_DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;
/** ٠-٩ (Arabic-Indic) and ۰-۹ (Extended Arabic-Indic, Persian/Urdu). */
const ARABIC_INDIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;

function latinDigit(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
  return String(code - 0x06f0);
}

/**
 * Normalises a string for search: case-folded, diacritic-free, with the
 * common Arabic letter variants unified and Arabic-Indic digits converted to
 * Latin ones. Whitespace is collapsed so `"  أمر   شراء "` and `"أمر شراء"`
 * compare equal.
 */
export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, '')
    .replace(TATWEEL, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه')
    .replace(ARABIC_INDIC_DIGITS, latinDigit)
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when every whitespace-separated token of `query` appears somewhere in
 * one of the `haystacks`. Token-wise (not phrase-wise) so word order does not
 * matter, and all tokens must match so a longer query narrows rather than
 * broadens the result set.
 *
 * An empty/blank query matches everything, which is what an untouched filter
 * should do.
 */
export function matchesSearch(query: string, ...haystacks: Array<string | undefined | null>): boolean {
  const tokens = normalizeSearchText(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchText(haystacks.filter((h): h is string => !!h).join(' '));
  return tokens.every((token) => haystack.includes(token));
}
