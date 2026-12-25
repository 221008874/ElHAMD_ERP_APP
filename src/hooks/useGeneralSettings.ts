import { useQuery } from '@tanstack/react-query';
import { settingsService } from '../services/SettingsService';
import type { GeneralSettings } from '../types/firebase/general_settings';

/**
 * General settings (`settings/general`) as consumed by the rest of the app.
 *
 * Shares the `['settings', 'general']` query cache with the Settings module's
 * `useGeneralSettings`, so pages reading defaults never trigger a second fetch.
 */
function useGeneralSettingsQuery() {
  return useQuery({
    queryKey: ['settings', 'general'],
    queryFn: () => settingsService.getGeneralSettings(),
    staleTime: 5 * 60_000,
  });
}

/**
 * Warehouse id configured as the system default (General Settings → المخزن
 * الافتراضي). Transaction forms prefill their warehouse field with this value;
 * returns `undefined` until settings load or when no default is configured.
 */
export function useDefaultWarehouseId(): string | undefined {
  const { data } = useGeneralSettingsQuery();
  return data?.defaultWarehouseId || undefined;
}

/** Default grace period used when the setting is missing or invalid. */
export const DEFAULT_EXPIRY_ALERT_DAYS = 30;

/**
 * Days ahead used to flag near-expiry lots (General Settings → التنبيه على
 * انتهاء الصلاحية). Falls back to {@link DEFAULT_EXPIRY_ALERT_DAYS}.
 */
export function useExpiryAlertDays(): number {
  const { data } = useGeneralSettingsQuery();
  const days = data?.expiryAlertDays;
  return typeof days === 'number' && Number.isFinite(days) && days >= 0
    ? days
    : DEFAULT_EXPIRY_ALERT_DAYS;
}

/**
 * Relative tolerance (%) used to decide whether a routing's standard material
 * cost and a BOM's theoretical cost disagree enough to warn. Used when
 * `settings/general.productionCostTolerancePct` is missing or invalid.
 */
export const DEFAULT_PRODUCTION_COST_TOLERANCE_PCT = 10;

/**
 * Configured tolerance (%) between the routing standard material cost and the
 * BOM theoretical cost (General Settings → سماحية فرق تكلفة المواد).
 * Falls back to {@link DEFAULT_PRODUCTION_COST_TOLERANCE_PCT}.
 */
export function useProductionCostTolerancePct(): number {
  const { data } = useGeneralSettingsQuery();
  const value = data?.productionCostTolerancePct;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_PRODUCTION_COST_TOLERANCE_PCT;
}

/**
 * The stored general-settings document (company name/tax/contact/address),
 * or `null` when it has never been saved. Used by document headers so the
 * company identity configured in Settings appears on printed output.
 */
export function useCompanyIdentity(): GeneralSettings | null {
  const { data } = useGeneralSettingsQuery();
  return data ?? null;
}
