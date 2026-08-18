import { useQuery } from '@tanstack/react-query';
import { settingsService } from '../services/SettingsService';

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
 */
export function useCurrencySymbol(): string {
  const { data } = useQuery({
    queryKey: ['settings', 'general', 'currency'],
    queryFn: () => settingsService.getGeneralSettings(),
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
  return (value: number) => `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`;
}
