import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { createModalId, isTopModal, popModal, pushModal } from '../../../lib/modalStack';

/**
 * Warm modal shell for the deliveries actions.
 *
 * It keeps the app's modal contract exactly as `ConfirmDialog` did: registers
 * on the shared modal stack (a nested dialog does not close this one), locks
 * body scroll, traps Tab, closes on Escape when not busy, and restores focus.
 */
export function DeliveryDialog({
  open,
  onOpenChange,
  title,
  description,
  isLoading,
  footer,
  children,
  size = 'md',
  titleClassName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  isLoading?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  size?: 'md' | 'lg';
  titleClassName?: string;
}) {
  const uid = useId();
  const titleId = `delivery-dialog-title-${uid}`;
  const descId = `delivery-dialog-desc-${uid}`;
  const panelRef = useRef<HTMLDivElement>(null);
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
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        if (!loadingRef.current) closeRef.current(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const node = panelRef.current;
      if (!node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled'));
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
    const timer = window.setTimeout(() => {
      if (!isTopModal(id)) return;
      // A destructive confirm must not receive a stray Enter: fields win, an
      // explicitly marked cancel is the fallback, the close button is last.
      const target = panelRef.current?.querySelector<HTMLElement>('[data-autofocus]')
        ?? panelRef.current?.querySelector<HTMLElement>('input, select, textarea')
        ?? panelRef.current?.querySelector<HTMLElement>('button');
      target?.focus();
    }, 50);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div
        className="fixed inset-0 bg-light-scrim/60 backdrop-blur-sm dark:bg-dark-scrim/60"
        onClick={() => !isLoading && onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className={cn(
          'relative z-50 flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface',
          size === 'lg' ? 'max-w-2xl' : 'max-w-lg',
        )}
      >
        <header className="flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-xl py-gutter-lg dark:border-dark-outline-variant">
          <div className="min-w-0">
            <h2 id={titleId} title={title} className={cn('truncate font-warm-headline text-warm-headline-sm', titleClassName)}>
              {title}
            </h2>
            {description && (
              <p
                id={descId}
                className="mt-1 max-h-[28dvh] overflow-y-auto font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-xl py-gutter-lg">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-xl py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Warm primary button used in the dialog footers. */
export const deliveryDialogPrimaryButton =
  'inline-flex min-h-[44px] flex-1 items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

/** Warm destructive button (completion posts inventory + accounting). */
export const deliveryDialogDestructiveButton =
  'inline-flex min-h-[44px] flex-1 items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90 dark:focus-visible:ring-dark-error';

/** Warm secondary/cancel button. */
export const deliveryDialogCancelButton =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

/** Warm form field (input/select/textarea) shared by the dialog forms. */
export const deliveryFieldClass =
  'mt-1.5 block min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

/** Warm field label. */
export const deliveryFieldLabelClass = 'block font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface';
