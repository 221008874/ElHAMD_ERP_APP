import { useEffect, useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { StatusBadge } from '../data-display/StatusBadge';

interface DetailField {
  label: string;
  value: ReactNode;
}

interface DetailsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  fields: DetailField[];
}

export function DetailsDrawer({ open, onOpenChange, title, fields }: DetailsDrawerProps) {
  const uid = useId();
  const titleId = `drawer-title-${uid}`;
  useEffect(() => {
    if (!open) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open, onOpenChange]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => onOpenChange(false)} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // `border-s`, not `border-l`. The parent uses `justify-end`, which in
        // this RTL app resolves to the LEFT, so the drawer sits at the left edge
        // and the side facing the backdrop is its logical START (right). A
        // physical `border-l` drew the divider on the window edge instead, so
        // the panel looked detached with a line at the far side of the screen.
        //
        // `h-full` without `max-h-[85dvh]`: the cap left a 15%-height strip of
        // un-dismissable backdrop below the drawer. The body already scrolls
        // (`min-h-0 flex-1 overflow-y-auto` at line 53), so full height is safe.
        className="relative z-50 flex h-full w-full max-w-md flex-col border-s bg-card shadow-xl"
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b px-6">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          <button
            onClick={() => onOpenChange(false)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="إغلاق"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <dl className="space-y-4">
            {fields.map((field) => (
              <div key={field.label}>
                <dt className="text-sm font-medium text-muted-foreground">{field.label}</dt>
                <dd className="mt-1 text-sm">{field.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export { StatusBadge };
export type { DetailField };
