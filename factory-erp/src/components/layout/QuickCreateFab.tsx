'use client';

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import { useTranslation } from '../../i18n';

interface QuickAction {
  labelKey: string;
  to: string;
  permission?: string;
  icon: string;
}

const QUICK_ACTIONS: QuickAction[] = [
  { labelKey: 'quickCreate.newProduct', to: '/master-data/products', permission: 'products:write', icon: 'package' },
  { labelKey: 'quickCreate.newTransfer', to: '/inventory/transfers', permission: 'inventory:write', icon: 'archive' },
  { labelKey: 'quickCreate.newPurchaseOrder', to: '/procurement/purchase-orders', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newProductionOrder', to: '/production/orders', permission: 'production:write', icon: 'factory' },
  { labelKey: 'quickCreate.newQuotation', to: '/sales/quotations', permission: 'sales:write', icon: 'receipt' },
];

export function QuickCreateFab() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { hasPermission } = useAuthStore();

  const allowedActions = QUICK_ACTIONS.filter(
    (a) => !a.permission || hasPermission(a.permission as never),
  );

  if (allowedActions.length === 0) return null;

  return (
    <div className="fixed bottom-6 left-6 z-40">
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/20 backdrop-blur-xs" onClick={() => setOpen(false)} />
          <div className="absolute bottom-16 left-0 z-50 flex flex-col gap-2 min-w-[180px] rounded-lg border bg-background p-2 shadow-xl animate-in fade-in slide-in-from-bottom-2">
            <span className="px-3 py-1 text-xs font-semibold text-muted-foreground">{t('quickCreate.title')}</span>
            {allowedActions.map((action) => (
              <button
                key={action.to}
                onClick={() => {
                  setOpen(false);
                  navigate(action.to);
                }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-foreground hover:bg-accent text-right transition-colors"
              >
                <span className="flex-1">{t(action.labelKey)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <button
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={t('quickCreate.title')}
        aria-label={t('quickCreate.title')}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`transition-transform duration-200 ${open ? 'rotate-45' : ''}`}
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </button>
    </div>
  );
}
