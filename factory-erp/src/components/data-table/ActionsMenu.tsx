'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils';

interface ActionsMenuProps {
  items: Array<{
    label: string;
    onClick: () => void;
    variant?: 'default' | 'destructive';
    disabled?: boolean;
    /**
     * Why this action is unavailable, in Arabic. A disabled row action with no
     * explanation is a dead end: the user sees a greyed "اعتماد" and has no way
     * to learn that it needs a permission they do not hold. Omitting it keeps
     * the item disabled, so this improves the message rather than gating the
     * behaviour.
     */
    disabledReason?: string;
  }>;
}

export function ActionsMenu({ items }: ActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open ]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="الإجراءات"
        className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" />
        </svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} aria-hidden="true" />
          <div role="menu" className="absolute start-0 top-full z-20 mt-1 w-40 rounded-md border bg-background py-1 shadow-lg">
            {items.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                onClick={() => { setOpen(false); item.onClick(); }}
                disabled={item.disabled}
                aria-disabled={item.disabled || undefined}
                title={item.disabled ? item.disabledReason : undefined}
                className={cn(
                  'block w-full px-3 py-2.5 text-start text-sm transition-colors min-h-[44px]',
                  item.variant === 'destructive'
                    ? 'text-destructive hover:bg-destructive/10'
                    : 'text-foreground hover:bg-accent',
                  item.disabled && 'pointer-events-none opacity-50',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
