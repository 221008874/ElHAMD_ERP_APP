import { useState, useEffect, Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { NotificationBell } from '../components/NotificationBell';
import { StatusBanners } from '../components/StatusBanners';
import { ToastProvider } from '../../components/feedback/toast/Toast';
import { QuickCreateFab } from '../../components/layout/QuickCreateFab';
import { ThemeToggle } from '../../components/layout/ThemeToggle';
import { PageSpinner } from '../../components/layout/PageSpinner';

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && sidebarOpen) setSidebarOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sidebarOpen]);

  return (
    <ToastProvider>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        تخطي إلى المحتوى الرئيسي
      </a>
      <div className="flex h-screen bg-background text-foreground">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/40 md:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}
        <div
          id="app-sidebar"
          className={`fixed inset-y-0 start-0 z-50 w-64 transform transition-transform duration-200 md:static md:z-auto ${
            sidebarOpen
              ? 'translate-x-0'
              : '-translate-x-full rtl:translate-x-full md:translate-x-0 md:rtl:translate-x-0'
          }`}
          aria-hidden={!sidebarOpen && typeof window !== 'undefined' && window.innerWidth < 768 ? true : undefined}
          inert={sidebarOpen ? undefined : (typeof window !== 'undefined' && window.innerWidth < 768 ? '' as unknown as boolean : undefined)}
        >
          <Sidebar onNavigate={() => setSidebarOpen(false)} />
        </div>
        <main className="relative flex flex-1 flex-col overflow-hidden" inert={sidebarOpen ? '' as unknown as boolean : undefined}>
          <header className="flex h-14 shrink-0 items-center gap-3 border-b px-6 md:hidden">
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="فتح القائمة"
              aria-expanded={sidebarOpen}
              aria-controls="app-sidebar"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="4" x2="20" y1="6" y2="6" />
                <line x1="4" x2="20" y1="12" y2="12" />
                <line x1="4" x2="20" y1="18" y2="18" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              <Breadcrumbs variant="current" />
            </div>
            <div className="ms-auto flex items-center gap-2">
              <NotificationBell />
              <ThemeToggle className="ms-auto text-muted-foreground hover:bg-accent hover:text-accent-foreground md:ms-0" />
            </div>
          </header>
          <header className="hidden h-14 shrink-0 items-center gap-3 border-b px-6 md:flex">
            <div className="min-w-0 flex-1">
              <Breadcrumbs />
            </div>
            <div className="ms-auto flex items-center gap-2">
              <NotificationBell />
              <ThemeToggle className="text-muted-foreground hover:bg-accent hover:text-accent-foreground" />
            </div>
          </header>
          <StatusBanners />
          <div id="main-content" tabIndex={-1} className="flex-1 overflow-auto p-6 focus:outline-none">
            {/* Every page under this outlet is React.lazy(). Routes that are not
                nested inside one of the section outlets (e.g. /dashboard,
                /master-data/*, /settings/*, /users, /roles, /audit-logs,
                /documents, /reports, /user-manual and the 404) had no
                Suspense boundary above them, so a cold load suspended with no
                fallback and surfaced as the full-page ErrorBoundary error
                screen instead of a spinner. One boundary here covers all of
                them, present and future. */}
            <Suspense fallback={<PageSpinner />}>
              <Outlet />
            </Suspense>
          </div>
          <QuickCreateFab />
        </main>
      </div>
    </ToastProvider>
  );
}
