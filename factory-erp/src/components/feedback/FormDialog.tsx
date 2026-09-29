import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { pushModal, popModal, isTopModal, createModalId, type ModalId } from '../../lib/modalStack';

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
  const dialogRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const titleId = `dialog-title-${uid}`;
  const closeRef = useRef(onOpenChange);
  const loadingRef = useRef(isLoading);
  const modalId = useRef<ModalId | null>(null);
  useEffect(() => {
    closeRef.current = onOpenChange;
    loadingRef.current = isLoading;
  });

  useEffect(() => {
    if (!open) return;
    const id = (modalId.current = createModalId());
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Only the topmost dialog reacts. Without this, a ConfirmDialog opened
      // over this one shares the same document-level keydown channel and a
      // single Escape press closed BOTH layers, discarding the form below.
      if (!isTopModal(id)) return;

      if (e.key === 'Escape') {
        // `loadingRef` mirrors what the backdrop (:96) and the close button
        // already honour via `isLoading`. Escape previously bypassed that guard,
        // so a save in flight could be closed out from under the user, losing
        // both the result and the error banner.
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
    // Focus first input when opened
    const timer = setTimeout(() => {
      // Only if still on top: a dialog that opened another above itself must
      // not steal focus back out of the child.
      if (!isTopModal(id)) return;
      dialogRef.current
        ?.querySelector<HTMLElement>('input, select, textarea')
        ?.focus();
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
    // `p-2 sm:p-4`: a flat `p-4` cost 32px of a 320px viewport, leaving a
    // 288px panel for 23 pages' create/edit dialogs. `p-2` gives 304px there
    // and is identical to `p-4` from `sm` (640px) up.
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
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
        aria-describedby={description ? `${titleId}-desc` : undefined}
        className={cn(
          'relative z-50 flex max-h-[85dvh] w-full flex-col rounded-xl border bg-card text-card-foreground shadow-2xl',
          sizeClasses[size],
        )}
      >
        {/*
          `shrink-0` header. The panel is `max-h-[85dvh]` and only the body
          scrolls, so an unbounded header could consume the whole cap and leave
          the footer — the only way to save — unreachable. Same failure as
          `ConfirmDialog`, at a smaller amplitude, which is why both are fixed
          identically.
        */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b bg-muted/30 px-6 py-4">
          {/* `min-w-0` + truncate: the close button is `shrink-0`, so without a
              width constraint on this column a long title pushed the button off
              the panel edge.

              `title` pairs with the truncate so the full title stays
              recoverable — for a create/edit dialog the title is the only
              statement of WHICH record is being edited, and the document number
              is what identifies it. `leading-snug` instead of `leading-none`
              because line-height 1 clips Arabic descenders/diacritics. */}
          <div className="min-w-0">
            <h2 id={titleId} title={title} className="truncate text-lg font-bold leading-snug">{title}</h2>
            {/* `max-h-[28dvh] overflow-y-auto`: the description is the variable
                part of the header, so it is what gets a bounded scroll window.
                28dvh is far below the panel's 85dvh cap, so the footer can
                never be pushed out however long the call site's string is. */}
            {description && (
              <p
                id={`${titleId}-desc`}
                className="mt-1.5 max-h-[28dvh] overflow-y-auto text-sm text-muted-foreground"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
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

        {/* NOTE: keep the body a <div>, NOT a <form>. Several dialogs
            (RequisitionForm, PurchaseOrderForm, GoodsReceiptForm, BomForm,
            ProductionOrderForm) render their own react-hook-form <form> as
            children — a wrapper <form> nests them, and nested forms submit
            natively (full-page GET reload), silently discarding the record
            while looking exactly like a successful save. Footer buttons drive
            onSave via onClick instead. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="space-y-4">
            {children}
          </div>
        </div>

        {error && (
          <div role="alert" aria-live="assertive" className="mx-6 mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {onSave && (
          /*
            `flex-wrap` + `flex-1 sm:flex-none` on the primary action. The row
            was `flex justify-end gap-3` with no wrap, so a long Arabic
            `saveLabel` ("اعتماد وإرسال", "حفظ وإرسال للاعتماد") plus 48px of
            inline padding overflowed the 304px panel at 320px and pushed the
            buttons out of the dialog — the user could neither save nor cancel.
            Wrapping lets the pair stack on a phone, where the save button
            spans the full width; from `sm` up both are back to content width
            side by side, exactly as before.
          */
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-6 py-4 sm:gap-3">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
              className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={isLoading}
              className="inline-flex h-10 flex-1 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/25 ring-offset-background transition-all hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:flex-none"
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
