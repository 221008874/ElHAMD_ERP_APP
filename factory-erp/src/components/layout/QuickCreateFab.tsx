'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import { useTranslation } from '../../i18n';
import { QUICK_ACTIONS } from '../../app/quickActions';

export function QuickCreateFab() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { hasPermission } = useAuthStore();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const allowedActions = QUICK_ACTIONS.filter(
    (a) => !a.permission || hasPermission(a.permission),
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
