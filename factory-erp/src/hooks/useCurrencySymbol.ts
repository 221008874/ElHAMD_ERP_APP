import { useQuery } from '@tanstack/react-query';
import { accountingSettingsService } from '../services/AccountingService';
import { toLocaleString as arLocaleString } from '../lib/arLocale';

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
 * Returns the display symbol for the configured currency (e.g. "ر.س" for SAR).
 * Falls back to the currency code itself if no symbol mapping exists.
 *
 * The currency is a financial setting, so its single source of truth is the
 * Accounting Settings document (`settings/accounting`), not the general
 * settings. It shares the `['accounting', 'settings']` cache with the
 * accounting settings page so saving there refreshes every formatter.
 */
export function useCurrencySymbol(): string {
  const { data } = useQuery({
    queryKey: ['accounting', 'settings'],
    queryFn: () => accountingSettingsService.getSettings(),
    staleTime: 5 * 60_000,
  });
  const code = data?.currency ?? 'SAR';
  return CURRENCY_SYMBOLS[code] ?? code;
}

/**
 * Formats a number with the currency symbol: `1,234.50 ر.س`
 */
export function useFormatCurrency(): (value: number) => string {
  const symbol = useCurrencySymbol();
  // ar-EG via arLocale. `toLocaleString(undefined, …)` followed the BROWSER
  // locale, so the same figure rendered Latin digits on one clerk's machine and
  // Arabic-Indic on another's — inside the same Arabic table.
  return (value: number) => `${arLocaleString(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`;
}
