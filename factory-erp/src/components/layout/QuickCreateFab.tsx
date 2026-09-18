'use client';

import { useState, useEffect } from 'react';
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
  { labelKey: 'quickCreate.newProduct', to: '/master-data/products?create=1', permission: 'products:write', icon: 'package' },
  { labelKey: 'quickCreate.newCategory', to: '/master-data/categories?create=1', permission: 'categories:write', icon: 'folder' },
  { labelKey: 'quickCreate.newSupplier', to: '/master-data/suppliers?create=1', permission: 'suppliers:write', icon: 'truck' },
  { labelKey: 'quickCreate.newCustomer', to: '/master-data/customers?create=1', permission: 'customers:write', icon: 'users' },
  { labelKey: 'quickCreate.newWarehouse', to: '/master-data/warehouses?create=1', permission: 'warehouses:write', icon: 'building' },
  { labelKey: 'quickCreate.newLocation', to: '/master-data/locations?create=1', permission: 'locations:write', icon: 'map-pin' },
  { labelKey: 'quickCreate.newTransfer', to: '/inventory/transfers?create=1', permission: 'inventory:transfer', icon: 'archive' },
  { labelKey: 'quickCreate.newRequisition', to: '/procurement/requisitions?create=1', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newPurchaseOrder', to: '/procurement/purchase-orders?create=1', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newGoodsReceipt', to: '/procurement/goods-receipts?create=1', permission: 'procurement:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newBom', to: '/production/boms?create=1', permission: 'production:write', icon: 'factory' },
  { labelKey: 'quickCreate.newProductionOrder', to: '/production/orders?create=1', permission: 'production:write', icon: 'factory' },
  { labelKey: 'quickCreate.newSalesOrder', to: '/sales/orders', permission: 'sales:write', icon: 'shopping-cart' },
  { labelKey: 'quickCreate.newDelivery', to: '/sales/deliveries', permission: 'sales:write', icon: 'truck' },
  { labelKey: 'quickCreate.newQuotation', to: '/sales/quotations?create=1', permission: 'sales:write', icon: 'receipt' },
  { labelKey: 'quickCreate.newInspection', to: '/quality/inspections?create=1', permission: 'quality:write', icon: 'shield' },
  { labelKey: 'quickCreate.newNcr', to: '/quality/ncrs?create=1', permission: 'quality:write', icon: 'shield' },
  { labelKey: 'quickCreate.newCapa', to: '/quality/capas?create=1', permission: 'quality:write', icon: 'shield' },
  { labelKey: 'quickCreate.newAsset', to: '/assets/list?create=1', permission: 'assets:write', icon: 'wrench' },
  { labelKey: 'quickCreate.newWorkOrder', to: '/assets/work-orders?create=1', permission: 'assets:write', icon: 'wrench' },
  { labelKey: 'quickCreate.newSparePart', to: '/assets/spare-parts?create=1', permission: 'assets:write', icon: 'wrench' },
  { labelKey: 'quickCreate.newDocument', to: '/documents?create=1', permission: 'documents:write', icon: 'file-text' },
  { labelKey: 'quickCreate.newUser', to: '/users?create=1', permission: 'users:write', icon: 'users' },
  { labelKey: 'quickCreate.newRole', to: '/roles?create=1', permission: 'roles:write', icon: 'settings' },
];

export function QuickCreateFab() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { hasPermission } = useAuthStore();

  const allowedActions = QUICK_ACTIONS.filter(
    (a) => !a.permission || hasPermission(a.permission as never),
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open ]);

  if (allowedActions.length === 0) return null;

  return (
    <div className="fixed bottom-6 end-6 z-40">
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/20 backdrop-blur-xs" onClick={() => setOpen(false)} />
          <div role="group" aria-label={t('quickCreate.title')} className="absolute bottom-16 end-0 z-50 flex max-h-[70dvh] flex-col gap-2 min-w-[180px] overflow-y-auto rounded-lg border bg-background p-2 shadow-xl animate-in fade-in slide-in-from-bottom-2">
            <span className="px-3 py-1 text-xs font-semibold text-muted-foreground">{t('quickCreate.title')}</span>
            {allowedActions.map((action) => (
              <button
                key={action.to}
                onClick={() => {
                  setOpen(false);
                  navigate(action.to);
                }}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-foreground hover:bg-accent text-start transition-colors"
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
        aria-expanded={open}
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
          aria-hidden="true"
          className={`transition-transform duration-200 ${open ? 'rotate-45' : ''}`}
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </button>
    </div>
  );
}
