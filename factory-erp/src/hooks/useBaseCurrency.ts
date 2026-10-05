import { useQuery } from '@tanstack/react-query';
import { accountingSettingsService } from '../services/AccountingService';
import { resolveConfiguredBaseCurrency } from '../lib/currency';

/**
 * The ledger's configured base currency, or `null` while it is unknown.
 *
 * `null` is a real third state, not a loading inconvenience: it means either
 * the settings query has not resolved yet, or the settings document has no
 * currency. Callers must not substitute a placeholder for it — a form that
 * defaults to a guessed currency is exactly how invoices came to be labelled
 * `SAR` against an `EGP` ledger. Disable the action and let the user configure
 * Accounting Settings instead.
 *
 * Shares the `['accounting', 'settings']` cache key with `useCurrencySymbol`, so
 * saving the currency on the settings page refreshes every consumer at once.
 */
export function useBaseCurrency(): string | null {
  const { data } = useQuery({
    queryKey: ['accounting', 'settings'],
    queryFn: () => accountingSettingsService.getSettings(),
    staleTime: 5 * 60_000,
  });
  return resolveConfiguredBaseCurrency(data);
}
