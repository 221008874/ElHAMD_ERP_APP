import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query';
import { router } from './app/routes';
import { useAuthStore } from './stores/authStore';
import { ErrorBoundary } from './app/components/ErrorBoundary';
import { surfaceError } from './lib/surfaceError';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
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
