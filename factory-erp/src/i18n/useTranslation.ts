import { ar } from './ar';

function getNestedValue(obj: Record<string, unknown>, path: string): string {
  return path.split('.').reduce((acc: unknown, key: string) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return path;
  }, obj) as string;
}

/**
 * `t` used to be rebuilt on every render, which made it useless in a dependency
 * array — five `useCallback`s that list `t` (RolesPage ×3, NotificationsPage
 * ×2) were therefore recreated on every render, so their memoization did
 * nothing. `ar` is a module constant and the app has no second language yet, so
 * neither does `t`: hoisting it costs nothing and makes those dependency arrays
 * mean what they look like they mean. The moment a second language arrives this
 * becomes a `useMemo` on `lang` — which is exactly when it would be correct to
 * change identity.
 */
const t = (key: string): string => getNestedValue(ar as unknown as Record<string, unknown>, key);

const TRANSLATION = { t, lang: 'ar' as const } as const;

export function useTranslation() {
  // A stable object, so a caller can safely put `t` (or this result) in a
  // dependency array without re-running effects on every render.
  return TRANSLATION;
}
