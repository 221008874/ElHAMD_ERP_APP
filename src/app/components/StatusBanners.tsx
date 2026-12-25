import { useEffect, useState } from 'react';
import { useAuthStore, hasNoUsableRole, MISSING_ROLE_ERROR } from '../../stores/authStore';

/**
 * A full-width, always-visible status strip for the two conditions in which the
 * app can look completely normal while showing the user something that is not
 * true. Both are silent by nature — there is no exception, no console error and
 * no failed request to react to — so neither can be surfaced by the normal
 * error machinery. They have to be announced.
 *
 * 1. OFFLINE. `src/lib/firebase.ts` enables `persistentLocalCache`, so a lost
 *    connection does not break the app: it keeps serving the last cached
 *    snapshot, and `App.tsx` sets `refetchOnWindowFocus: false` so returning to
 *    the tab does not even attempt a refetch. Without this banner a user reads a
 *    stock or cash figure that may be hours old and has no way to know.
 *
 * 2. MISSING ROLE. `authStore.hasPermission` fails closed on a null role, so the
 *    user is admitted to the app with a near-empty sidebar and no error. See
 *    `MISSING_ROLE_ERROR`.
 */
export function StatusBanners() {
  const user = useAuthStore((s) => s.user);
  const role = useAuthStore((s) => s.role);
  const roleMissing = useAuthStore((s) => s.roleMissing);

  const online = useOnlineStatus();
  const blocked = roleMissing || hasNoUsableRole({ user, role });

  if (online && !blocked) return null;

  return (
    <div className="shrink-0" role="status" aria-live="polite">
      {blocked && (
        <div className="flex items-start gap-2 border-b border-destructive/30 bg-light-error-container dark:bg-dark-error-container px-4 py-2 text-sm text-light-error dark:text-dark-error sm:px-6">
          <span aria-hidden="true" className="mt-0.5 font-bold">!</span>
          {/* `flex-1` (audit D13): `min-w-0` alone let a long offline string
              wrap into a four-line strip that pushed the table below the fold. */}
          <p className="min-w-0 flex-1">{MISSING_ROLE_ERROR}</p>
        </div>
      )}
      {!online && (
        <div className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-400 sm:px-6">
          <span aria-hidden="true" className="mt-0.5 font-bold">!</span>
          <p className="min-w-0 flex-1">
            لا يوجد اتصال بالإنترنت. قد تكون البيانات المعروضة قديمة — لن يتم تحديثها
            حتى يعود الاتصال.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Connectivity state.
 *
 * `navigator.onLine` only reports whether the machine has a network interface,
 * not whether the internet is reachable, so it can report `true` on a captive
 * portal or a dead uplink. That is acceptable for this purpose: the goal is to
 * tell the user their data may be stale, and a false "online" degrades to the
 * previous (pre-banner) behaviour rather than to a wrong claim.
 */
function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    // No re-sync of the initial value here: the lazy useState initializer already
    // reads navigator.onLine during the first render, which is the same tick
    // this effect attaches, so a second read would be redundant (and a
    // setState in the effect body, which cascades a render).
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return online;
}
