import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';

interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  onSave?: () => void;
  saveLabel?: string;
  cancelLabel?: string;
  isLoading?: boolean;
  error?: string | null;
  size?: 'sm' | 'md' | 'lg';
}

const sizeClasses: Record<string, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
};

export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  onSave,
  saveLabel = 'حفظ',
  cancelLabel = 'إلغاء',
  isLoading,
  error,
  size = 'md',
}: FormDialogProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const titleId = `dialog-title-${title.replace(/\s+/g, '-')}`;

  useEffect(() => {
    if (!open) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
    };
    document.addEventListener('keydown', handleEscape);
    // Focus first input when opened
    const timer = setTimeout(() => {
      const el = document.querySelector('[role="dialog"] input, [role="dialog"] select, [role="dialog"] textarea') as HTMLElement;
      el?.focus();
    }, 100);
    return () => { document.removeEventListener('keydown', handleEscape); clearTimeout(timer); };
  }, [open, onOpenChange]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        ref={overlayRef}
        className="fixed inset-0 bg-black/60 backdrop-blur-sm"
        onClick={() => !isLoading && onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? `${titleId}-desc` : undefined}
        className={cn(
          'relative z-50 flex max-h-[85dvh] w-full flex-col rounded-xl border bg-card text-card-foreground shadow-2xl',
          sizeClasses[size],
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b bg-muted/30 px-6 py-4">
          <div>
            <h2 id={titleId} className="text-lg font-bold leading-none">{title}</h2>
            {description && (
              <p id={`${titleId}-desc`} className="mt-1.5 text-sm text-muted-foreground">{description}</p>
            )}
          </div>
          <button
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="إغلاق"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); onSave?.(); }} className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="space-y-4">
            {children}
          </div>
        </form>

        {error && (
          <div role="alert" aria-live="assertive" className="mx-6 mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {onSave && (
          <div className="flex shrink-0 justify-end gap-3 border-t px-6 py-4">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
              className="inline-flex h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="submit"
              onClick={onSave}
              disabled={isLoading}
              className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/25 ring-offset-background transition-all hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {isLoading ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                saveLabel
              )}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
