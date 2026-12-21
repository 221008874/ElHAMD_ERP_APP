import { describe, test, expect, vi, afterEach } from 'vitest';
import { toUserMessage, translateError, UNKNOWN_ERROR_AR } from './errorMessages';

/**
 * The provider's safety claim is narrow and absolute: whatever is thrown, what
 * reaches the screen is Arabic. 155 of the 458 distinct service messages have no
 * bespoke rule and fall through to the generic fallback — so the fallback itself
 * is now a user-facing surface carrying most of the residual risk. These tests
 * attack it with every shape a `catch` block can actually bind.
 *
 * A failure here means an English sentence (or worse, `undefined` /
 * `[object Object]`) renders inside the Arabic UI.
 */

/** Anything with 4+ consecutive Latin letters is treated as leaking English. */
function leaksEnglish(text: string): boolean {
  return /[A-Za-z]{4,}/.test(text);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fallback never renders raw English', () => {
  /**
   * Each case is `[label, thrown value]`. Together they cover every shape
   * `catch (e)` can bind in this codebase.
   */
  const CASES: Array<[string, unknown]> = [
    // --- Errors -----------------------------------------------------------
    ['a plain Error', new Error('something nobody anticipated at all')],
    ['an Error with an empty message', new Error('')],
    ['a TypeError', new TypeError("Cannot read properties of undefined (reading 'quantity')")],
    ['a RangeError', new RangeError('Maximum call stack size exceeded')],
    ['a SyntaxError', new SyntaxError('Unexpected token < in JSON at position 0')],
    ['an Error whose message is only punctuation', new Error('???')],
    [
      'a FirebaseError-shaped object',
      Object.assign(new Error('FirebaseError: [code=permission-denied] Missing or insufficient permissions.'), {
        code: 'permission-denied',
        name: 'FirebaseError',
      }),
    ],
    ['a FirebaseError unavailable', Object.assign(new Error('backend-unavailable'), { code: 'unavailable' })],
    ['a Firestore deadline-exceeded', new Error('deadline-exceeded')],
    ['an Error whose message is a Firestore code object', new Error(String({ code: 'not-indexed' }))],

    // --- Non-Error rejections --------------------------------------------
    ['a bare string', 'an unmapped internal failure'],
    ['a number', 42],
    ['a boolean', false],
    ['a plain object with no message', { weird: true }],
    ['an empty object', {}],
    ['an array', ['a', 'b']],
    ['null', null],
    ['undefined', undefined],
    ['a function', () => {}],
    ['a Symbol-ish value', Symbol('x')],

    // --- Structured / nested ---------------------------------------------
    [
      'an Error carrying a `cause`',
      Object.assign(new Error('outer wrapper failed'), { cause: new Error('Invoice not found') }),
    ],
    [
      'an object with a nested cause object',
      { message: 'wrapper', cause: { message: 'Lot not found' } },
    ],
    [
      'an object whose message is an object',
      { message: { code: 'permission-denied' } },
    ],
    [
      'a DOMException-shaped value',
      Object.assign(new Error('permission denied'), { name: 'NotAllowedError' }),
    ],
  ];

  test.each(CASES)('%s yields Arabic only', (_label, thrown) => {
    const out = toUserMessage(thrown);
    expect(out, 'must produce a message').toBeTruthy();
    expect(out, 'must not leak English').not.toMatch(/[A-Za-z]{4,}/);
    expect(out, 'must contain Arabic').toMatch(/[\u0600-\u06FF]/);
    // The specific stringification accidents.
    expect(out).not.toContain('[object Object]');
    expect(out).not.toContain('undefined');
    expect(out).not.toContain('null');
  });

  test('a `cause` is unwrapped so a nested known failure still translates', () => {
    // `throw new Error('save failed', { cause: new Error('Invoice not found') })`
    // is idiomatic modern JS. If only the outer message were read, the user sees
    // the generic fallback for a failure whose cause we DO understand.
    const wrapped = Object.assign(new Error('save failed'), {
      cause: new Error('Payment not found'),
    });
    const out = toUserMessage(wrapped);
    // Either the cause is unwrapped (best) or we degrade to Arabic (acceptable);
    // what must never happen is English.
    expect(out).not.toMatch(/[A-Za-z]{4,}/);
    if (translateError('Payment not found')) {
      expect(out).toContain('الدفعة');
    }
  });

  test('an explicit fallback is used verbatim and still cannot leak English', () => {
    const out = toUserMessage(new Error('whatever'), { fallback: 'فشل حفظ السجل' });
    expect(out).toBe('فشل حفظ السجل');
  });

  test('the default fallback is Arabic and tells the user what to do', () => {
    expect(leaksEnglish(UNKNOWN_ERROR_AR)).toBe(false);
    expect(UNKNOWN_ERROR_AR).toContain('حاول مرة أخرى');
  });

  test('a caller-supplied English fallback is the caller\'s bug, not ours — but documented', () => {
    // Guards against someone "fixing" a leak by passing an English fallback.
    // The contract is that callers pass Arabic; this test documents that the
    // function will faithfully render whatever it is given, so the review
    // burden is on the call site.
    const out = toUserMessage(new Error('x'), { fallback: 'Failed to save' });
    expect(out).toBe('Failed to save');
  });
});

describe('translateError honesty', () => {
  test('returns null — never a fabricated cause — for anything unrecognised', () => {
    // A translator that guesses would tell a clerk "you lack permission" for a
    // network blip. Null means "I do not know", which is what lets
    // `toUserMessage` choose the honest fallback.
    expect(translateError('some entirely novel failure')).toBeNull();
    expect(translateError('')).toBeNull();
    expect(translateError(null)).toBeNull();
    expect(translateError(undefined)).toBeNull();
  });

  test('passes already-Arabic text through unchanged, so it is never mangled', () => {
    const ar = 'الفترة المحاسبية غير موجودة';
    expect(translateError(ar)).toBe(ar);
    expect(translateError('تعذّر ترحيل الاستلام GR-000007')).toBe('تعذّر ترحيل الاستلام GR-000007');
  });

  test('never returns a value containing an internal identifier', () => {
    const cases = [
      "Invoice not found: JE-000042",
      "Role document 'QpWWjAnT3J1XpVlNMoOf' not found",
      'Supplier code "SUP-001" is already in use',
      'FirebaseError: [code=permission-denied] Missing or insufficient permissions.',
    ];
    for (const en of cases) {
      const ar = translateError(en);
      expect(ar, `no translation for ${en}`).toBeTruthy();
      expect(ar).not.toMatch(/JE-\d|QpWWjAnT3|SUP-001/);
    }
  });
});