import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import {
  QueryClient,
  QueryClientProvider,
  MutationCache,
  QueryCache,
} from '@tanstack/react-query';
import { router } from './app/routes';
import { useAuthStore } from './stores/authStore';
import { AuthorizationService } from './services/AuthorizationService';
import { ErrorBoundary } from './app/components/ErrorBoundary';
import { surfaceError } from './lib/surfaceError';

/**
 * A read that fails is the harder half of this problem, because TanStack Query
 * resolves a query with `data === undefined` on rejection, and the dashboards
 * and list pages then treat undefined as "empty". `AuditLogsPage` rendered
 * "there are no logs" whenever the audit trail could not be read — a false
 * negative on a compliance surface — and the five dashboards collapsed to an
 * empty card grid plus "no low-stock products" / "لا توجد…". Nothing threw, so
 * nothing was caught.
 *
 * Handling it once here means a failed read always reaches the user as a
 * message, without touching the 26 individual hooks. Per-query `isError`
 * handling still works and still takes precedence where a page renders its own
 * error state; this is the floor, not a replacement.
 */
const queryClient = new QueryClient({
  defaultOptions: {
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
  },
  queryCache: new QueryCache({
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      surfaceError({
        title: 'تعذّر تحميل البيانات',
        description: message,
      });
    },
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      surfaceError({
        title: 'تعذّر إتمام العملية',
        description: message,
      });
    },
  }),
});

function AppInitializer({ children }: { children: React.ReactNode }) {
  const initialize = useAuthStore((s) => s.initialize);
  const isInitialized = useAuthStore((s) => s.isInitialized);

  useEffect(() => {
    // PHASE 2: AuthorizationService.init() was previously never called outside
    // its own unit test, so its permission cache was only ever bounded by the
    // 60s TTL. Installing the onIdTokenChanged listener here makes a sign-out
    // or token refresh drop the cached activation/permission verdict
    // immediately, which is what keeps a deactivated account from lingering in
    // the client after the server has already refused it. init() is idempotent.
    AuthorizationService.init();
    const unsubscribe = initialize();
    return unsubscribe;
  }, [initialize]);

  if (!isInitialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return <>{children}</>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <AppInitializer>
          <RouterProvider router={router} />
        </AppInitializer>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
