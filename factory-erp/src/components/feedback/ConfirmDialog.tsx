import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { pushModal, popModal, isTopModal, createModalId } from '../../lib/modalStack';

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  onConfirm: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  isLoading?: boolean;
  /** Extra disable reason (e.g. a failed pre-submit gate); OR-ed with isLoading. */
  confirmDisabled?: boolean;
  children?: ReactNode;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  onConfirm,
  confirmLabel = 'تأكيد',
  cancelLabel = 'إلغاء',
  variant = 'default',
  isLoading,
  confirmDisabled,
  children,
}: ConfirmDialogProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const uid = useId();
  const titleId = `confirm-title-${uid}`;
  const descId = `confirm-desc-${uid}`;
  const closeRef = useRef(onOpenChange);
  const loadingRef = useRef(isLoading);
  useEffect(() => {
    closeRef.current = onOpenChange;
    loadingRef.current = isLoading;
  });

  useEffect(() => {
    if (!open) return;
    const id = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Only the topmost modal reacts. This dialog is opened on top of an open
      // FormDialog on 23 pages, and both registered document-level keydown
      // handlers, so one Escape press closed both and threw away the form under
      // it. This is the most-used dialog in the app (59 call sites).
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        if (!loadingRef.current) closeRef.current(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const node = dialogRef.current;
      if (!node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled'));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    // Focus lands on Cancel, never on the destructive action: a stray Enter
    // right after the dialog appears must not delete anything. This also gives
    // the dialog a deterministic entry point, which it previously lacked
    // entirely — focus stayed wherever it was, so a keyboard user could be
    // operating the page behind the modal.
    const timer = setTimeout(() => {
      if (isTopModal(id)) cancelRef.current?.focus();
    }, 100);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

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
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="relative z-50 flex max-h-[85dvh] w-full max-w-md flex-col rounded-xl border bg-card text-card-foreground shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b bg-muted/30 px-6 py-4">
          {/* `min-w-0` + truncate: a long title used to push the close button
              off the panel, because the button is `shrink-0` and the heading
              had no width constraint. */}
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-lg font-bold leading-none">{title}</h2>
            <p id={descId} className="mt-1.5 text-sm text-muted-foreground">{description}</p>
          </div>
          {/* Added for parity with FormDialog / DetailsDrawer /
              ForgotPasswordModal, which all had one. A confirm reachable only
              via a small footer button is a dead end when that button is
              pushed off-screen or the user does not look for it. */}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {children && <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>}

        <div className="flex shrink-0 justify-end gap-3 border-t px-6 py-4">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoading || confirmDisabled}
            className={cn(
              'inline-flex h-9 items-center justify-center rounded-md px-4 py-2 text-sm font-semibold ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
              variant === 'destructive'
                ? 'bg-destructive text-white shadow-md shadow-destructive/25 hover:bg-destructive/90'
                : 'bg-primary text-primary-foreground shadow-md shadow-primary/25 hover:bg-primary/90',
            )}
          >
            {isLoading ? (
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : (
              confirmLabel
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
