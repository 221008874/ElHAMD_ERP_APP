import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { router } from './app/routes';
import { useAuthStore } from './stores/authStore';
import { AuthorizationService } from './services/AuthorizationService';
import { ErrorBoundary } from './app/components/ErrorBoundary';
import { surfaceError } from './lib/surfaceError';
import { toUserMessage } from './lib/errorMessages';
import { createQueryClient } from './lib/queryClient';

const queryClient = createQueryClient();

/**
 * Nothing in the app listened for `error` or `unhandledrejection`. Every
 * floating promise — a `void exportFn()`, a `void markAsRead(id)`, a
 * `try/finally` with no `catch` — therefore vanished silently: the menu closed,
 * the button reset, nothing was shown, and the user believed the write had
 * succeeded. Routing both events into `surfaceError` is what makes those
 * failures visible, and it needs no per-call-site discipline to keep working.
 */
function installGlobalErrorHandlers(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('error', (event) => {
    // Resource load failures (a <script> or <img> that 404'd) surface here too
    // and are not the user's problem to read about.
    if (event.target && event.target !== window) return;
    surfaceError({
      title: 'حدث خطأ غير متوقع',
      description: toUserMessage(event.error, { fallback: event.message }),
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    // `preventDefault` stops the browser printing its own English console dump
    // on top of ours; the original reason is still logged by `surfaceError`.
    event.preventDefault();
    surfaceError({
      title: 'تعذّر إتمام العملية',
      description: toUserMessage(event.reason),
    });
  });
}

if (typeof window !== 'undefined') installGlobalErrorHandlers();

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
    // `initialize()` returns its own teardown (it registers both
    // `onAuthStateChanged` and `onIdTokenChanged`). It used to be called and
    // the return value discarded, so every execution of this effect body left a
    // permanent listener pair behind — and under React 19 StrictMode the effect
    // runs twice on mount, so there were already two pairs live from first
    // paint, each re-resolving the user document on every token refresh.
    return initialize();
  }, [initialize]);

  if (!isInitialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-light-surface-container-lowest dark:bg-dark-surface-container">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        {/* `authStore.initialize` only sets `isInitialized` once
            `onAuthStateChanged` invokes its callback. If Firebase stalls during
            token restore that callback never arrives and the spinner above ran
            forever with no message and no retry — the one screen where the user
            has no way out but the browser refresh button. */}
        <p className="sr-only">جارٍ التحميل...</p>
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