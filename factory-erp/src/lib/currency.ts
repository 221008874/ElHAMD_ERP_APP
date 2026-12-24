/**
 * Currency denomination rules — the single source of truth for "what currency
 * are these amounts in, and how do they reach the base-currency ledger?".
 *
 * This module is deliberately PURE (no Firebase, no services) so the same rule
 * can be enforced in three places without drift:
 *
 *   1. when a document is CREATED (`assertDocumentCurrency`) — refuse a foreign
 *      currency that carries no usable rate, before the document exists;
 *   2. when it is POSTED to the ledger (`resolveCurrencyConversion`) — the
 *      pre-existing rule, moved here verbatim from AccountingEventHandler so
 *      creation and posting cannot disagree;
 *   3. wherever a display default is needed (`normalizeCurrencyCode`).
 *
 * The bug this exists to prevent: the invoice forms defaulted the currency
 * field to the literal `'SAR'` while the ledger base currency was `EGP`. Every
 * invoice created through the UI was therefore labelled FOREIGN, and because
 * `'SAR' !== 'EGP'`, posting one would take the `exchangeRate` branch and
 * translate an EGP amount at whatever rate the form happened to carry. The
 * amounts were base currency; only the label was wrong — but the label is what
 * selects the conversion path.
 */

/**
 * Read the ledger base currency out of the accounting settings document.
 *
 * Returns `null` when the settings are missing or carry no currency. It is a
 * PURE function of the settings rather than a method on the settings service
 * deliberately: every suite in this repo mocks `accountingSettingsService` with
 * exactly one method, `getSettings`, so a resolver added to the service would be
 * `undefined` in all of them and every monetary suite would fail on a missing
 * function rather than on a real defect.
 *
 * @param settings the `accounting_settings/default` document, or null
 */
export function resolveConfiguredBaseCurrency(
  settings: { currency?: unknown } | null | undefined,
): string | null {
  return normalizeCurrencyCode(settings?.currency) || null;
}

/**
 * Base currency for a WRITE path, refusing rather than defaulting.
 *
 * The write paths used to fall back to the literal `'SAR'` when the settings
 * document was missing. That silently invented a currency for documents the user
 * believed were in their company currency, and because `'SAR'` differs from the
 * real base it also selected the foreign-currency conversion branch at posting
 * time. Failing here, with a message naming the fix, is the only honest option:
 * an unconfigured ledger has no correct currency to assume.
 */
export function requireConfiguredBaseCurrency(
  settings: { currency?: unknown } | null | undefined,
): string {
  const code = resolveConfiguredBaseCurrency(settings);
  if (!code) {
    throw new Error(
      'لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء المستندات المالية.',
    );
  }
  return code;
}

/**
 * How a document's monetary amounts relate to the base currency.
 */
export interface CurrencyConversion {
  /** Currency the amounts are denominated in, or null when unstated. */
  foreignCurrency: string | null;
  /** Base-currency amount per one unit of `foreignCurrency`. 1 when unstated. */
  rate: number;
}

/**
 * Canonical form of a currency code: trimmed and upper-cased.
 *
 * Case matters because every comparison in this module is exact string
 * equality: `'egp'` and `'EGP'` are the same currency, and a document that
 * said `'egp'` against a base of `'EGP'` would otherwise be treated as a
 * FOREIGN document and demand an exchange rate.
 *
 * Returns `''` for anything that is not a non-empty string, so callers can use
 * a falsy check to mean "no currency declared".
 */
export function normalizeCurrencyCode(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

/**
 * Resolve the conversion a posting requires, and REFUSE to guess.
 *
 * A missing or nonsensical `exchangeRate` on a genuinely foreign document is a
 * posting error, not something to paper over: posting face value into a
 * base-currency ledger silently restates every downstream report, and
 * revaluation then layers a second translation on top of the first. So the rate
 * is mandatory whenever the declared currency is not the base currency.
 *
 * A document that does not declare a currency, or declares the base currency,
 * is taken at face value (rate 1) — that is the whole of the base-currency
 * majority of the app, and it must stay byte-identical to its previous
 * behaviour.
 *
 * NOTE: `rate` is base-per-foreign, matching `SupplierInvoice.exchangeRate` /
 * `CustomerInvoice.exchangeRate` and `AccountingReportService.getFxExposure`.
 */
export function resolveCurrencyConversion(
  data: Record<string, unknown>,
  baseCurrency: string,
): CurrencyConversion {
  const base = normalizeCurrencyCode(baseCurrency);
  const declared = normalizeCurrencyCode(data.currency);
  // `!base` is deliberately NOT an early return here: an unconfigured base
  // currency must leave a declared foreign currency requiring a rate, which is
  // what the previous in-module implementation did. Changing that would turn a
  // misconfiguration into a silent face-value posting.
  if (!declared || declared === base) {
    return { foreignCurrency: null, rate: 1 };
  }
  const rate = data.exchangeRate;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new Error(
      `Cannot post a ${declared} document to a ${base} ledger without a valid exchangeRate `
      + `(base per ${declared}). Received: ${String(rate)}.`,
    );
  }
  return { foreignCurrency: declared, rate };
}

/**
 * Creation-time counterpart of `resolveCurrencyConversion`.
 *
 * Returns the values to PERSIST, and refuses two classes of mistake that would
 * otherwise be discovered only at posting time — or, worse, not discovered at
 * all:
 *
 *  - a foreign currency with no usable rate. `resolveCurrencyConversion` would
 *    refuse it at posting, so the document would sit un-postable with the user
 *    unable to say why. Refusing at creation puts the message on the field
 *    that caused it.
 *  - a rate on a BASE-currency document. `1` is the only meaningful value; a
 *    stray `5` typed next to an `EGP` document is not a conversion anyone
 *    intended, and storing it makes the document claim a translation that never
 *    happened. Normalised to `1` rather than rejected, because the document's
 *    amounts are correct either way — only the metadata was noise.
 *
 * @param currency      the declared currency, or `''`/absent to mean "base"
 * @param exchangeRate  the declared rate, or absent to mean "unset"
 * @param baseCurrency  the ledger base currency
 */
export function assertDocumentCurrency(
  currency: unknown,
  exchangeRate: unknown,
  baseCurrency: string,
): { currency: string; exchangeRate: number } {
  const base = normalizeCurrencyCode(baseCurrency);
  if (!base) {
    throw new Error(
      'Ledger base currency is not configured. Set the currency in Accounting Settings '
      + 'before creating monetary documents.',
    );
  }

  const declared = normalizeCurrencyCode(currency);
  if (!declared || declared === base) {
    return { currency: base, exchangeRate: 1 };
  }

  const rate = exchangeRate;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new Error(
      `Cannot create a ${declared} document in a ${base} ledger without a valid exchangeRate `
      + `(base per ${declared}). Enter the rate, or set the currency to ${base}. `
      + `Received: ${String(rate)}.`,
    );
  }
  return { currency: declared, exchangeRate: rate };
}
