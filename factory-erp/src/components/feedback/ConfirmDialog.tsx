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
    // `p-2 sm:p-4`: a flat `p-4` cost 32px of a 320px viewport, leaving a
    // 288px panel, and 59 call sites render this dialog at the bottom of a
    // 320px screen. `p-2` gives the panel 304px there and is identical to
    // `p-4` from `sm` (640px) up, so nothing changes on desktop.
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
        aria-describedby={descId}
        className="relative z-50 flex max-h-[85dvh] w-full max-w-md flex-col rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-xl dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
      >
        {/*
          `shrink-0` header. The header used to be the only part of the panel
          that was neither scrollable nor height-capped, while only `children`
          scrolled. Call sites pass 250–500-character single-string
          descriptions (ProductionOrdersPage, ProductionOrderDetailPage,
          BomRevisionsDialog, BomsPage, PurchaseOrdersPage, RequisitionsPage,
          StockLevelsPage, MrpDashboardPage, StocktakesPage,
          SupplierInvoicesPage …). At 320×568, `85dvh` is ~483px, and a
          450-character description in a 240px column is ~25 lines ≈ 500px —
          so the header ALONE exceeded the cap and the confirm/cancel footer
          became unreachable: the one control the user needs to dismiss a
          destructive prompt was pushed off the dialog.
        */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-light-outline-variant bg-light-surface-container-low px-6 py-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
          {/* `min-w-0` + truncate: a long title used to push the close button
              off the panel, because the button is `shrink-0` and the heading
              had no width constraint.

              `title` pairs with the truncate so the full record/document
              identity stays recoverable on hover, and `leading-snug` (not
              `leading-none`) because line-height 1 clips Arabic descenders and
              stacked diacritics. */}
          <div className="min-w-0">
            <h2 id={titleId} title={title} className="truncate font-warm-headline text-warm-title-lg leading-snug text-light-on-surface dark:text-dark-on-surface">{title}</h2>
            {/* `max-h-[28dvh] overflow-y-auto`: the description is the variable
                part of the header, so it is the part that gets a scroll window.
                The clamp is bounded well below the panel's `85dvh` so the
                footer can never be pushed out of the dialog, however long the
                call site's string is. */}
            <p
              id={descId}
              className="mt-1.5 max-h-[28dvh] overflow-y-auto font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              {description}
            </p>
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
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {children && <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>}

        {/*
          `flex-wrap` + `flex-1 sm:flex-none` on the primary action. A
          non-wrapping footer with two Arabic labels ("تأكيد الإرسال",
          "اعتماد وإرسال") plus 48px of inline padding overflows the 304px
          panel at 320px and pushes the buttons out of the dialog. Wrapping
          lets the pair stack on a phone, where the confirm button takes the
          full width (`flex-1`) and stays a comfortable target; from `sm` up
          the buttons go back to their content width, side by side, unchanged.

          `whitespace-nowrap` (canonical decision 8) so an Arabic verb phrase
          never breaks mid-word. `shrink-0` keeps the footer itself from being
          squeezed by a tall header above it.
        */}
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-light-outline-variant px-6 py-4 dark:border-dark-outline-variant sm:gap-3">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoading || confirmDisabled}
            className={cn(
              'inline-flex h-10 flex-1 items-center justify-center whitespace-nowrap rounded-warm px-4 py-2 font-warm-label text-warm-label-lg font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 sm:flex-none',
              variant === 'destructive'
                ? 'bg-light-error text-light-on-error hover:bg-light-error/90 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error'
                : 'bg-light-primary text-light-on-primary hover:bg-light-primary-container focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary',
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
