'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const allowedActions = QUICK_ACTIONS.filter(
    (a) => !a.permission || hasPermission(a.permission as never),
  );

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== 'Tab') return;
      // Roving focus inside the menu: focus used to stay on the trigger, so a
      // keyboard user had to tab past the whole menu into the page behind it
      // and had no way back (audit F4).
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('button[tabindex]');
      if (!items || items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  // Move focus into the menu on open so it is reachable without a pointer, and
  // back to the trigger on close/Escape (audit F4).
  useEffect(() => {
    if (!open) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button[tabindex]');
    first?.focus();
  }, [open]);

  if (allowedActions.length === 0) return null;

  return (
    <div className="fixed bottom-6 end-6 z-40 print:hidden">
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/20 backdrop-blur-xs" onClick={close} aria-hidden="true" />
          <div
            ref={menuRef}
            role="group"
            aria-label={t('quickCreate.title')}
            // `max-w-[calc(100vw-2rem)]` clamps the panel to the viewport; the
            // fixed `min-w-[180px]` overflowed a 320px screen once the inline
            // inset was counted (audit F4). The menu keeps its `position: fixed`
            // parent, so it already escapes any table scroller.
            className="absolute bottom-16 end-0 z-50 flex max-h-[70dvh] w-max min-w-[180px] max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-2 font-warm-body shadow-xl animate-in fade-in slide-in-from-bottom-2 dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <span className="px-3 py-1 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{t('quickCreate.title')}</span>
            {allowedActions.map((action) => (
              <button
                key={action.to}
                type="button"
                tabIndex={-1}
                onClick={() => {
                  close();
                  navigate(action.to);
                }}
                // `whitespace-nowrap` (audit F4): "أمر شراء جديد" used to wrap to
                // two lines inside the narrow panel.
                className="flex items-center gap-2 whitespace-nowrap rounded-warm px-3 py-2 text-start font-warm-body text-warm-body-md font-medium text-light-on-surface transition-colors hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
              >
                <span className="flex-1">{t(action.labelKey)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <button
        ref={triggerRef}
        onClick={() => setOpen((prev) => !prev)}
        className="flex h-12 w-12 items-center justify-center rounded-full bg-light-primary text-light-on-primary shadow-lg transition-transform hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:bg-dark-primary dark:text-dark-on-primary dark:focus-visible:ring-dark-primary/40"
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
