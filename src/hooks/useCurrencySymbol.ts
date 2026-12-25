import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import { accountingSettingsService } from '../services/AccountingService';
import { toLocaleString as arLocaleString } from '../lib/arLocale';
import { normalizeCurrencyCode } from '../lib/currency';

const CURRENCY_SYMBOLS: Record<string, string> = {
  SAR: 'ر.س',
  USD: '$',
  EUR: '€',
  GBP: '£',
  EGP: 'ج.م',
  AED: 'د.إ',
  KWD: 'د.ك',
  QAR: 'ر.ق',
  BHD: 'د.ب',
  OMR: 'ر.ع',
};

/**
 * Returns the display symbol for the configured currency (e.g. "ج.م" for EGP).
 * Falls back to the currency code itself if no symbol mapping exists.
 *
 * The currency is a financial setting, so its single source of truth is the
 * Accounting Settings document (`accounting_settings/default`), not the general
 * settings. It shares the `['accounting', 'settings']` cache with the accounting
 * settings page so saving there refreshes every formatter.
 *
 * An UNCONFIGURED currency returns `''`, not a hardcoded code. It used to fall
 * back to `'SAR'`, which meant a deployment whose company currency was EGP
 * rendered every symbol-denominated figure with a Saudi Riyal sign while the
 * settings page said EGP — the same lie as the mislabelled invoices, one layer
 * up in the presentation.
 */
export function useCurrencySymbol(): string {
  const { data } = useQuery({
    queryKey: ['accounting', 'settings'],
    queryFn: () => accountingSettingsService.getSettings(),
    staleTime: 5 * 60_000,
  });
  const code = normalizeCurrencyCode(data?.currency);
  if (!code) return '';
  return CURRENCY_SYMBOLS[code] ?? code;
}

/**
 * Formats a number with the currency symbol: `1,234.50 ج.م`
 *
 * Stable identity while `symbol` is unchanged (`useCallback`): callers put it
 * in `useMemo`/`useEffect` dependency lists (table column definitions, for
 * one), and a fresh closure on every render silently recomputes them all.
 */
export function useFormatCurrency(): (value: number) => string {
  const symbol = useCurrencySymbol();
  // ar-EG via arLocale. `toLocaleString(undefined, …)` followed the BROWSER
  // locale, so the same figure rendered Latin digits on one clerk's machine and
  // Arabic-Indic on another's — inside the same Arabic table.
  //
  // An unconfigured currency omits the symbol entirely rather than appending a
  // space to nothing, so an amount can never be read as carrying a currency the
  // company never chose.
  return useCallback((value: number) => {
    const formatted = arLocaleString(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return symbol ? `${formatted} ${symbol}` : formatted;
  }, [symbol]);
}
