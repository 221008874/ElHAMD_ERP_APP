/**
 * تفقيط — an amount written out in Arabic words.
 *
 * A printed financial document states its total twice: as digits and as words.
 * The words are what survives a smudged photocopy, a bad scan or a hand-written
 * correction, which is why the unified print template carries a
 * "تفقيط الإجمالي" line and why a factory document without it is considered
 * incomplete.
 *
 * Grammar is deliberately CONVENTIONAL rather than classical: this follows the
 * common Egyptian commercial usage ("مائة وثمانية وأربعون ألفاً وخمسمائة"),
 * which is what the template's own example shows. Number-to-words in Arabic has
 * several defensible variants; the point of a shared helper is that the whole
 * application says the same thing, not that it wins a grammar argument.
 *
 * Pure: no imports, no locale, no clock. Same input, same words, everywhere.
 */

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = [
  'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر',
  'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر',
];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = [
  '', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة',
  'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة',
];

/** 0-999 in words, without a leading conjunction. */
function underThousand(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;

  if (hundreds > 0) parts.push(HUNDREDS[hundreds]!);

  if (rest > 0) {
    if (rest < 10) parts.push(ONES[rest]!);
    else if (rest < 20) parts.push(TEENS[rest - 10]!);
    else {
      const unit = rest % 10;
      const ten = Math.floor(rest / 10);
      parts.push(unit > 0 ? `${ONES[unit]} و${TENS[ten]}` : TENS[ten]!);
    }
  }

  return parts.join(' و');
}

/**
 * The noun that follows a scale group (ألف / مليون / مليار).
 *
 * The four forms are singular, dual, plural (3-10) and the accusative singular
 * used after 11-99, which is what produces "ألفاً" in the template's example
 * (148 -> "مائة وثمانية وأربعون ألفاً") while 3 gives "ثلاثة آلاف" and 100
 * gives "مائة ألف".
 */
function scaleWord(group: number, singular: string, dual: string, plural: string, accusative: string): string {
  if (group === 1) return singular;
  if (group === 2) return dual;
  const lastTwo = group % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return plural;
  if (lastTwo >= 11) return accusative;
  return singular;
}

const SCALES: Array<{ size: number; forms: [string, string, string, string] }> = [
  { size: 1_000_000_000, forms: ['مليار', 'ملياران', 'مليارات', 'ملياراً'] },
  { size: 1_000_000, forms: ['مليون', 'مليونان', 'ملايين', 'مليوناً'] },
  { size: 1_000, forms: ['ألف', 'ألفان', 'آلاف', 'ألفاً'] },
];

/**
 * Non-negative integer in Arabic words. `0` is "صفر".
 *
 * Values at or above one trillion are refused rather than silently mis-scaled:
 * no document in this system can carry one, and a wrong word on a total is
 * worse than an error.
 */
export function numberToArabicWords(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`numberToArabicWords expects a non-negative finite number, received ${value}`);
  }
  let n = Math.floor(value);
  if (n === 0) return 'صفر';
  if (n >= 1_000_000_000_000) {
    throw new Error('numberToArabicWords supports values below one trillion');
  }

  const parts: string[] = [];
  for (const { size, forms } of SCALES) {
    const group = Math.floor(n / size);
    if (group > 0) {
      const words = group === 1
        ? forms[0]
        : group === 2
          ? forms[1]
          : `${underThousand(group)} ${scaleWord(group, forms[0], forms[1], forms[2], forms[3])}`;
      parts.push(words);
      n -= group * size;
    }
  }
  if (n > 0) parts.push(underThousand(n));

  return parts.join(' و');
}

export interface TafqeetOptions {
  /** Currency name as it should read in the sentence, e.g. "جنيه مصري". */
  currencyName?: string;
  /** Name of the minor unit, used for the fractional part. Defaults to "قرش". */
  subunitName?: string;
}

/**
 * The full line: "فقط مائة وثمانية وأربعون ألفاً وخمسمائة جنيه مصري لا غير."
 *
 * The amount is rounded to two decimals (the minor unit) before being spoken,
 * so the words always describe the figure that was printed next to them. A
 * negative amount is prefixed with "سالب" rather than losing its sign.
 */
export function tafqeet(amount: number, options: TafqeetOptions = {}): string {
  const { currencyName, subunitName = 'قرش' } = options;
  if (!Number.isFinite(amount)) throw new Error(`tafqeet expects a finite amount, received ${amount}`);

  const negative = amount < 0;
  const absolute = Math.abs(amount);
  const totalMinor = Math.round(absolute * 100);
  const whole = Math.floor(totalMinor / 100);
  const minor = totalMinor % 100;

  const segments: string[] = [];
  // The currency belongs to the whole units, not to the sentence: with
  // piastres the reading is "… جنيه مصري وخمسون قرش".
  const wholeWords = whole > 0 || minor === 0 ? numberToArabicWords(whole) : '';
  if (wholeWords) segments.push(currencyName ? `${wholeWords} ${currencyName}` : wholeWords);
  if (minor > 0) segments.push(`${numberToArabicWords(minor)} ${subunitName}`);

  const body = segments.join(' و');

  return `فقط ${negative ? 'سالب ' : ''}${body} لا غير`;
}
