import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { NotificationBell } from '../components/NotificationBell';
import { ToastProvider } from '../../components/feedback/toast/Toast';
import { QuickCreateFab } from '../../components/layout/QuickCreateFab';
import { ThemeToggle } from '../../components/layout/ThemeToggle';
import { useTranslation } from '../../i18n';

export function AppLayout() {
  const { t } = useTranslation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <ToastProvider>
      <div className="flex h-screen bg-background text-foreground">
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/40 md:hidden"
            onClick={() => setSidebarOpen(false)}
            aria-hidden="true"
          />
        )}
        <div
          className={`fixed inset-y-0 right-0 z-50 w-64 transform transition-transform duration-200 md:static md:z-auto md:translate-x-0 ${
            sidebarOpen ? 'translate-x-0' : 'translate-x-full md:translate-x-0'
          }`}
        >
          <Sidebar onNavigate={() => setSidebarOpen(false)} />
        </div>
        <main className="relative flex flex-1 flex-col overflow-hidden">
          <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4 md:hidden">
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="فتح القائمة"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="4" x2="20" y1="6" y2="6" />
                <line x1="4" x2="20" y1="12" y2="12" />
                <line x1="4" x2="20" y1="18" y2="18" />
              </svg>
            </button>
            <span className="text-lg font-semibold tracking-tight">{t('appName')}</span>
            <ThemeToggle className="ms-auto text-muted-foreground hover:bg-accent hover:text-accent-foreground" />
          </header>
          <header className="hidden h-14 shrink-0 items-center gap-3 border-b px-4 md:flex">
            <span className="text-lg font-semibold tracking-tight">{t('appName')}</span>
            <div className="ms-auto flex items-center gap-2">
              <NotificationBell />
              <ThemeToggle className="text-muted-foreground hover:bg-accent hover:text-accent-foreground" />
            </div>
          </header>
          <div className="flex-1 overflow-auto p-6">
            <Outlet />
          </div>
          <QuickCreateFab />
        </main>
      </div>
    </ToastProvider>
  );
}
