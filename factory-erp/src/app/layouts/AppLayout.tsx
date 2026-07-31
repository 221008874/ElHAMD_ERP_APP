import { Outlet } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { ToastProvider } from '../../components/feedback/toast/Toast';
import { QuickCreateFab } from '../../components/layout/QuickCreateFab';

export function AppLayout() {
  return (
    <ToastProvider>
      <div className="flex h-screen bg-background text-foreground">
        <Sidebar />
        <main className="flex flex-1 flex-col overflow-hidden relative">
          <div className="flex-1 overflow-auto p-6">
            <Outlet />
          </div>
          <QuickCreateFab />
        </main>
      </div>
    </ToastProvider>
  );
}
