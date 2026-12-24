import {
  QueryClient,
  MutationCache,
  QueryCache,
  type DefaultOptions,
} from '@tanstack/react-query';
import { surfaceError } from './surfaceError';
import { actionForError } from './errorAction';

/**
 * The app's single QueryClient, and the two global error handlers that act as a
 * FLOOR for code that declares no error handling of its own.
 *
 * ## Why this lives in its own module
 *
 * It used to be inline in `App.tsx`, which meant the wiring — specifically the
 * guard that stops a mutation double-reporting — could only be exercised by
 * mounting the whole router. A test that re-declares the handler instead proves
 * nothing about production: it passed even with the guard deleted from `App.tsx`.
 * Exporting the factory means the test drives the real thing.
 */

const DEFAULT_OPTIONS: DefaultOptions = {
  queries: {
    staleTime: 1000 * 60 * 5,
    retry: 1,
    // Deliberately false. `persistentLocalCache` in src/lib/firebase.ts keeps
    // serving the last snapshot when the connection drops, so this is what
    // makes offline reads free of Firestore charges — at the cost of a stale
    // read on tab focus. The offline banner in AppLayout is what makes that
    // trade visible to the user; see src/app/components/StatusBanners.tsx.
    refetchOnWindowFocus: false,
  },
  // 128 of the app's useMutation definitions declared no onError/onSettled, so
  // a rejected write (a service guard, a denied permission, a closed fiscal
  // period, a self-approval block) was swallowed by .mutate() and the UI
  // looked exactly as it did on success: the confirm dialog closed, the list
  // never changed, and no message appeared. Handling it once here means a
  // failed write can never again look successful, without touching the
  // business rules or the individual hooks.
  mutations: {
    retry: false,
  },
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: DEFAULT_OPTIONS,

    /**
     * A failed READ is the harder half of this problem: TanStack Query resolves
     * a query with `data === undefined` on rejection, and dashboards and list
     * pages then treat undefined as "empty". `AuditLogsPage` rendered "there are
     * no logs" whenever the audit trail could not be read — a false negative on
     * a compliance surface — and the five dashboards collapsed to an empty card
     * grid. Nothing threw, so nothing was caught.
     *
     * Handling it once here means a failed read always reaches the user as a
     * message, without touching the 26 individual hooks. Per-query `isError`
     * handling still works and still takes precedence where a page renders its
     * own error state; this is the floor, not a replacement.
     *
     * One failure can raise several of these — a page mounts many queries, and a
     * denied permission fails them all. `ToastProvider` collapses identical
     * messages into a single row with a `×N` count, so six identical rejections
     * read as one condition reported six times rather than six problems.
     */
    queryCache: new QueryCache({
      onError: (error) => {
        const action = actionForError(error);
        surfaceError({ title: 'تعذّر تحميل البيانات', description: messageOf(error), ...(action ? { action } : {}) });
      },
    }),

    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        // This handler is a FLOOR. Where a mutation declares its own `onError`
        // that already reports, the global handler must stand down: the SDK
        // calls the cache-level handler FIRST and the per-mutation one SECOND,
        // both unconditionally and with no opt-out
        // (`@tanstack/query-core/build/modern/mutation.js:148,159`). 30 of the
        // app's mutations declare their own, and the two toasts said the same
        // thing under different titles ("خطأ" and "تعذّر إتمام العملية"), which
        // the duplicate suppression could not fold because it compares titles.
        //
        // `mutation.options` is the same resolved option bag the SDK itself just
        // used to decide whether to call the local handler, so this check cannot
        // drift from real behaviour.
        if (mutation.options?.onError) return;

        const action = actionForError(error);
        surfaceError({ title: 'تعذّر إتمام العملية', description: messageOf(error), ...(action ? { action } : {}) });
      },
    }),
  });
}