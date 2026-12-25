import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useId,
  useRef,
  useLayoutEffect,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useTransferList, useTransferById, useCreateTransfer, useApproveTransfer, useCompleteTransfer, useCancelTransfer, useStockLevel } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { useUserList } from '../../../hooks/useUsers';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { OperationDocument, type OperationDocInput } from '../../operations/components/OperationDocuments';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { useToast } from '../../../components/feedback/toast/Toast';
import type { StockTransfer } from '../../../types/firebase/stock_transfers';
import type { TransferItem } from '../../../types/firebase/stock_transfers';
import { toUserMessage } from '../../../lib/errorMessages';
import { pushModal, popModal, isTopModal, createModalId } from '../../../lib/modalStack';
import { cn } from '../../../lib/utils';

function formatTransferDate(ts: { toDate(): Date } | undefined | null): string {
  if (!ts) return '—';
  try { return ts.toDate().toLocaleDateString('ar-EG'); } catch { return '—'; }
}

/**
 * Human transfer identity: the sequential `transferNumber` (TRF-000001…) when
 * present, route fallback for legacy docs that predate numbering.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function transferDisplayLabel(
  transferNumber: string | undefined | null,
  routeFallback: string,
): string {
  const n = transferNumber?.trim();
  return n ? n : routeFallback;
}

/** How many transfer items a table cell spells out before collapsing to "+N". */
const MAX_ITEM_LINES = 3;

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100] as const;

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function SearchIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function CloseIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function PlusIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function SwapIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m16 3 4 4-4 4" />
      <path d="M20 7H4" />
      <path d="m8 21-4-4 4-4" />
      <path d="M4 17h16" />
    </svg>
  );
}

function DotsIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </svg>
  );
}

function ChevronIcon({ direction, className = '' }: { direction: 'start' | 'end'; className?: string }) {
  return (
    <svg {...iconProps} className={cn('rtl:scale-x-[-1]', className)}>
      {direction === 'start' ? <polyline points="15 18 9 12 15 6" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  );
}

/** Sorted-column marker (the state is also exposed via `aria-sort`). */
function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg {...iconProps} className="ms-1 h-3.5 w-3.5">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function BoxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
    </svg>
  );
}

function CheckCircleIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <path d="m22 4-10 10.01-3-3" />
    </svg>
  );
}

function ClockIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function TruckIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M14 18V6a1 1 0 0 0-1-1H2a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h1" />
      <path d="M14 9h4l4 4v5h-2" />
      <circle cx="6.5" cy="18.5" r="2.5" />
      <circle cx="17.5" cy="18.5" r="2.5" />
    </svg>
  );
}

function BanIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.6 5.6 12.8 12.8" />
    </svg>
  );
}

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls / ActionsMenu /
 * FormDialog / ConfirmDialog / DetailsDrawer are cool-toned and app-wide; the
 * warm design applies only to this screen, so the warm table, menus, dialog and
 * drawer live here instead of restyling shared infrastructure every other page
 * depends on. All of them keep the app's modal contract (modal stack, body
 * scroll lock, focus trap, Escape, focus restore).
 * ------------------------------------------------------------------------- */

const fieldClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const primaryButtonClass =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const secondaryButtonClass =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

const dangerButtonClass =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error';

function FieldShell({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-gutter-xs', className)}>
      <label htmlFor={htmlFor} className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
        {label}
      </label>
      {children}
    </div>
  );
}

/**
 * Modal dialog shell that keeps the app's modal contract: it registers on the
 * shared modal stack (so a nested confirm does not close this one), locks body
 * scroll, traps Tab, closes on Escape when not busy, and restores focus.
 */
function WarmDialog({
  open,
  onOpenChange,
  title,
  description,
  isLoading,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  isLoading?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const uid = useId();
  const titleId = `warm-dialog-title-${uid}`;
  const descId = `warm-dialog-desc-${uid}`;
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
      // Prefer the first field (the reason the dialog was opened); the close
      // button is only the fallback for a dialog with no fields.
      const target = panelRef.current?.querySelector<HTMLElement>('input, select, textarea')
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
        className="relative z-50 flex max-h-[85dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
      >
        <header className="flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-xl py-gutter-lg dark:border-dark-outline-variant">
          <div className="min-w-0">
            <h2 id={titleId} title={title} className="truncate font-warm-headline text-warm-headline-sm">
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
            <CloseIcon className="h-[18px] w-[18px]" />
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

/** Side drawer (same modal contract as the dialog), warm surface. */
function WarmDrawer({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const uid = useId();
  const titleId = `warm-drawer-title-${uid}`;
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // `onOpenChange` is a new arrow function on nearly every render (the page
  // passes an inline handler), so it is mirrored into a ref and the keydown
  // effect depends on `[open]` only. Otherwise the modal was popped and pushed
  // again on every unrelated state change.
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });

  useEffect(() => {
    if (!open) return;
    const id = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        onOpenChangeRef.current(false);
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
      if (isTopModal(id)) closeRef.current?.focus();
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
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-light-scrim/60 backdrop-blur-sm dark:bg-dark-scrim/60"
        onClick={() => onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-50 flex h-full w-full max-w-[92vw] flex-col border-s border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-xl md:max-w-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
      >
        <header className="flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
          <div className="min-w-0">
            {subtitle && (
              <div className="font-warm-mono text-warm-mono-md text-light-primary dark:text-dark-primary" dir="ltr">
                {subtitle}
              </div>
            )}
            <h2 id={titleId} title={title} className="truncate font-warm-headline text-warm-headline-sm">
              {title}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="إغلاق اللوحة"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <CloseIcon className="h-[18px] w-[18px]" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-lg py-gutter-lg">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

interface MenuItem {
  label: string;
  onClick: () => void;
  variant?: 'default' | 'destructive';
}

/**
 * Row action menu (WAI-ARIA menu-button). The panel is portalled and measured
 * against the trigger because it lives inside the table's `overflow-x-auto`
 * scroller, which would otherwise clip it. Arrow keys / Home / End move between
 * items; Escape closes and returns focus to the trigger; Tab closes without
 * stealing focus; a pointerdown outside dismisses.
 */
function WarmActionsMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const r = trigger.getBoundingClientRect();
    const panelWidth = panelRef.current?.getBoundingClientRect().width || 208;
    const spaceBelow = window.innerHeight - r.bottom;
    const flip = spaceBelow < 240 && r.top > spaceBelow;
    const maxHeight = Math.max(120, Math.min(320, flip ? r.top - 8 : spaceBelow - 8));
    const maxLeft = Math.max(8, window.innerWidth - panelWidth - 8);
    const left = Math.min(Math.max(r.left, 8), maxLeft);
    setPanelStyle({
      position: 'fixed',
      top: flip ? undefined : r.bottom + 4,
      bottom: flip ? window.innerHeight - r.top + 4 : undefined,
      left,
      maxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    panelRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      // Escape/Tab belong to the open menu, not to a dialog enclosing it.
      e.stopPropagation();
      setOpen(false);
      if (e.key === 'Escape') triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open, reposition]);

  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const panel = panelRef.current;
    if (!panel) return;
    const options = Array.from(panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).filter((el) => !el.disabled);
    if (options.length === 0) return;
    e.preventDefault();
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = options.length - 1;
    else if (e.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % options.length;
    else next = current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length;
    options[next]?.focus();
  };

  const panel = (
    <div
      ref={panelRef}
      role="menu"
      onKeyDown={onPanelKeyDown}
      style={panelStyle ?? { position: 'fixed', top: 0, left: 0, visibility: 'hidden' }}
      className="z-[60] w-56 min-w-[12rem] overflow-y-auto overscroll-contain rounded-warm border border-light-outline-variant bg-light-surface-container-lowest py-1 font-warm-body shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
    >
      {items.map((item, index) => (
        <button
          key={`${item.label}-${index}`}
          type="button"
          role="menuitem"
          onClick={() => { setOpen(false); item.onClick(); }}
          className={cn(
            'block min-h-[44px] w-full whitespace-nowrap px-gutter-md py-2.5 text-start font-warm-label text-warm-label-md transition-colors',
            item.variant === 'destructive'
              ? 'text-light-error hover:bg-light-error-container/50 dark:text-dark-error dark:hover:bg-dark-error-container/40'
              : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (!open) setPanelStyle(null);
          setOpen((v) => !v);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="الإجراءات"
        className="inline-flex h-11 w-11 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
      >
        <DotsIcon />
      </button>
      {open && createPortal(panel, document.body)}
    </div>
  );
}

const TRANSFER_STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  approved: 'موافق عليه',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

/** Status pill: colour + icon + Arabic label (status never by colour alone). */
function TransferStatusPill({ status, className }: { status: string; className?: string }) {
  const key = status.toLowerCase();
  const styles: Record<string, string> = {
    draft: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
    approved: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
    completed: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
    cancelled: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  };
  const icons: Record<string, ReactNode> = {
    draft: <ClockIcon className="h-4 w-4" />,
    approved: <CheckCircleIcon className="h-4 w-4" />,
    completed: <TruckIcon className="h-4 w-4" />,
    cancelled: <BanIcon className="h-4 w-4" />,
  };
  const label = TRANSFER_STATUS_LABELS[key];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-gutter-sm py-1 font-warm-label text-warm-label-sm',
        styles[key] ?? styles.draft,
        className,
      )}
    >
      {icons[key] ?? icons.draft}
      {/* An unmapped status stays visible as its raw Latin token, isolated so
          the RTL paragraph cannot reorder it. */}
      {label ?? <bdi dir="ltr">{status}</bdi>}
    </span>
  );
}

export default function StockTransfersPage() {
  const [search, setSearch] = useState('');
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [pageSize, setPageSize] = useState(20);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [createRequested, setCreateRequested] = useCreateQueryParam();
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'complete' | 'cancel' | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  // Stakeholder-facing verification document for the selected transfer.
  const [printDoc, setPrintDoc] = useState<OperationDocInput | null>(null);

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');
  const canCreateTransfer = hasPermission('inventory:transfer');
  // The URL can request creation, but it must not bypass the permission the
  // button itself respects: a ?create=1 link used to open the dialog for a
  // user without inventory:transfer, whose submit could only fail.
  const formOpen = createRequested && canCreateTransfer;
  const setFormOpen = setCreateRequested;
  const { toast } = useToast();

  const { data: listData, isLoading, error, refetch } = useTransferList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    search: search || undefined,
  });
  // Display-only deep-link isolation: movement ?search= links carry a Firestore
  // doc id, but the server list prefix-matches notes — so an exact by-id
  // lookup merges the single hit first. Gated on ?search= presence (null id
  // keeps the hook disabled, so no extra read otherwise).
  const deepLinkTerm = (searchParams.get('search') ?? '').trim();
  const { data: deepLinkedTransfer } = useTransferById(deepLinkTerm || null);
  const tableRows = useMemo(() => {
    const rows = listData?.data ?? [];
    if (deepLinkTerm && deepLinkedTransfer && !rows.some((r) => r.id === deepLinkedTransfer.id)) {
      return [deepLinkedTransfer, ...rows];
    }
    return rows;
  }, [listData, deepLinkedTransfer, deepLinkTerm]);

  const createMutation = useCreateTransfer();
  const approveMutation = useApproveTransfer();
  const completeMutation = useCompleteTransfer();
  const cancelMutation = useCancelTransfer();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  const warehouseNameById = useMemo(
    () => new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const)),
    [warehousesData],
  );
  const productById = useMemo(
    () => new Map((productsData?.data ?? []).map((p) => [p.id, p] as const)),
    [productsData],
  );
  const userById = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.id, u.displayName] as const)),
    [userList],
  );
  const userByEmail = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.email, u.displayName] as const)),
    [userList],
  );

  const warehouseName = useCallback(
    (id: string) => warehouseNameById.get(id) ?? '—',
    [warehouseNameById],
  );

  // C12 (consistent choice): a route is expressed with the two Arabic
  // connectors `من … إلى …` and NO arrow glyph at all. A `→`/`←` is
  // bidi-neutral and gets re-ordered inside an RTL paragraph, so it is never
  // used here. The string is kept as a string because it is also the
  // toast/dialog-text form of the same sentence.
  const routeOf = useCallback(
    (t: StockTransfer) => `من ${warehouseName(t.sourceWarehouseId)} إلى ${warehouseName(t.destinationWarehouseId)}`,
    [warehouseName],
  );

  const identityOf = useCallback(
    (t: StockTransfer) => transferDisplayLabel(t.transferNumber, routeOf(t)),
    [routeOf],
  );

  const resolveUserDisplay = useCallback(
    (raw: string | null | undefined) => {
      if (!raw || !raw.trim()) return '—';
      const byId = userById.get(raw);
      if (byId) return byId;
      if (raw.includes('@')) return userByEmail.get(raw) ?? raw;
      return '—';
    },
    [userById, userByEmail],
  );

  const itemLineLabel = useCallback(
    (item: TransferItem) => {
      const name = item.productName?.trim()
        ? item.productName
        : (productById.get(item.productId)?.name ?? '—');
      const unit = productById.get(item.productId)?.unit;
      return `${name} × ${item.quantity}${unit ? ` ${unit}` : ''}`;
    },
    [productById],
  );

  /**
   * JSX twin of `itemLineLabel` for places where the text is rendered inside a
   * bidi run (audit C11).
   *
   * `×` (U+00D7) is BIDI-NEUTRAL. Written between an Arabic product name and a
   * Latin-digit quantity in an RTL paragraph, it does not stay where it was
   * written: the neutral run resolves against the surrounding levels and the
   * separator migrates relative to the number, so "صنف × 5" reads as though the
   * quantity belonged to something else. The separator AND the digits are placed
   * together in a single `dir="ltr"` isolate, which pins them as one atomic run.
   * The Arabic unit stays OUTSIDE the isolate.
   */
  const itemLine = useCallback(
    (item: TransferItem) => {
      const name = item.productName?.trim()
        ? item.productName
        : (productById.get(item.productId)?.name ?? '—');
      const unit = productById.get(item.productId)?.unit;
      return (
        <span className="block truncate" title={itemLineLabel(item)}>
          {name}{' '}
          <bdi dir="ltr" className="whitespace-nowrap">× {item.quantity}</bdi>
          {unit ? ` ${unit}` : ''}
        </span>
      );
    },
    [productById, itemLineLabel],
  );

  const describeItems = useCallback(
    (items: TransferItem[]) => (items.length === 0 ? '—' : items.map(itemLineLabel).join('، ')),
    [itemLineLabel],
  );

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  useEffect(() => {
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    // A doc-id term additionally isolates via the deepLinkedTransfer merge above.
    const q = searchParams.get('search') ?? '';
    if (q) {
      setSearch(q);
      setPage(0);
    }
  }, [searchParams]);

  // A read that never settles stays `pending` forever, so the error branch
  // would be unreachable. Same guard DataTable applied.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      setStalled(false);
    };
  }, [isLoading]);

  const [formProductId, setFormProductId] = useState('');
  const [formSourceWarehouse, setFormSourceWarehouse] = useState('');
  const [formDestWarehouse, setFormDestWarehouse] = useState('');
  const [formQuantity, setFormQuantity] = useState(1);
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const defaultWarehouseId = useDefaultWarehouseId();

  // C-14: read-only on-hand context for the selected product + source warehouse
  const { data: currentLevel, isLoading: levelLoading } = useStockLevel(
    formProductId || null,
    formSourceWarehouse || null,
  );
  const currentQty = currentLevel?.quantity ?? 0;
  const selectedProduct = productsData?.data?.find((p) => p.id === formProductId);

  const openCreate = useCallback(() => {
    setFormProductId('');
    setFormSourceWarehouse(defaultWarehouseId ?? '');
    setFormDestWarehouse('');
    setFormQuantity(1);
    setFormNotes('');
    setFormError(null);
    setFormOpen(true);
  }, [setFormOpen, defaultWarehouseId]);

  const handleCreate = useCallback(async () => {
    const product = productsData?.data?.find((p) => p.id === formProductId);
    // Validate before the round trip. Every one of these is a service invariant
    // (InventoryService: distinct warehouses, positive finite quantity, product
    // in scope), and the service's messages are ENGLISH, so a violation used to
    // surface as 'فشل إنشاء التحويل.' with no field named. The warning line below
    // the fields was prose, not a guard.
    if (!formSourceWarehouse) { setFormError('اختر المستودع المصدر.'); return; }
    if (!formDestWarehouse) { setFormError('اختر مستودع الوجهة.'); return; }
    if (formSourceWarehouse === formDestWarehouse) {
      setFormError('يجب أن يختلف المستودع المصدر عن مستودع الوجهة.');
      return;
    }
    if (!formProductId) { setFormError('اختر المنتج.'); return; }
    if (!Number.isFinite(formQuantity) || formQuantity <= 0) {
      setFormError('الكمية يجب أن تكون رقماً أكبر من صفر.');
      return;
    }
    setFormError(null);
    try {
      const created = await createMutation.mutateAsync({
        data: {
          sourceWarehouseId: formSourceWarehouse,
          destinationWarehouseId: formDestWarehouse,
          items: [{
            productId: formProductId,
            productName: product?.name ?? '',
            quantity: formQuantity,
          }],
          notes: formNotes,
        },
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      const route = `من ${warehouseName(formSourceWarehouse)} إلى ${warehouseName(formDestWarehouse)}`;
      const num = created.transferNumber?.trim();
      toast({ type: 'success', title: 'تم إنشاء التحويل', description: num ? `تم إنشاء التحويل ${num} (${route}) بنجاح.` : `تم إنشاء تحويل المخزون ${route} بنجاح.` });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء التحويل.' }) });
    }
  }, [formProductId, formSourceWarehouse, formDestWarehouse, formQuantity, formNotes, user, createMutation, productsData, toast, warehouseName, setFormOpen]);

  const handleAction = useCallback(async () => {
    if (!actionId || !actionType) return;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      if (actionType === 'approve') await approveMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'complete') await completeMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'cancel') await cancelMutation.mutateAsync({ id: actionId, userId, userEmail });
      const target = tableRows.find((t) => t.id === actionId);
      const route = target ? routeOf(target) : '';
      const num = target?.transferNumber?.trim();
      toast({ type: 'success', title: 'تمت العملية بنجاح', description: target ? (num ? `${num} — ${route}` : route) : undefined });
      setActionId(null);
      setActionType(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشلت العملية.' }) });
    }
  }, [actionId, actionType, user, approveMutation, completeMutation, cancelMutation, toast, tableRows, routeOf]);

  const triggerAction = useCallback((id: string, type: 'approve' | 'complete' | 'cancel') => {
    setActionId(id);
    setActionType(type);
  }, []);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const actionDialogBase = actionType === 'approve' ? 'موافقة على التحويل'
    : actionType === 'complete' ? 'إكمال التحويل'
    : 'إلغاء التحويل';

  const actionTransfer = useMemo(
    () => tableRows.find((t) => t.id === actionId) ?? null,
    [tableRows, actionId],
  );
  const actionIdentity = actionTransfer ? identityOf(actionTransfer) : '';
  const actionDialogTitle = actionIdentity ? `${actionDialogBase} ${actionIdentity}` : actionDialogBase;
  const actionRoute = actionTransfer ? routeOf(actionTransfer) : '';
  const actionItemsSummary = actionTransfer ? describeItems(actionTransfer.items ?? []) : '';

  const actionDialogDescription = actionType === 'approve'
    ? 'هل توافق على تحويل المخزون هذا؟ لن تتحرك الكميات الآن؛ ستُرحّل عند الإكمال.'
    : actionType === 'complete'
      ? 'هل تريد إكمال هذا التحويل؟ سيؤدي الإكمال إلى ترحيل حركات المخزون (خصم من المصدر وإضافة إلى الوجهة).'
      : 'هل تريد إلغاء تحويل المخزون هذا؟ الإلغاء نهائي ولا يمكن التراجع عنه.';

  const detailsTransfer = useMemo(
    () => tableRows.find((t) => t.id === detailsId) ?? null,
    [tableRows, detailsId],
  );

  interface DetailField { label: string; value: ReactNode }

  const detailsFields: DetailField[] = detailsTransfer ? [
    { label: 'رقم التحويل', value: identityOf(detailsTransfer) },
    { label: 'المسار', value: routeOf(detailsTransfer) },
    { label: 'الحالة', value: <TransferStatusPill status={detailsTransfer.status} /> },
    {
      label: 'الأصناف',
      value: (detailsTransfer.items ?? []).length === 0 ? '—' : (
        <div className="flex flex-col gap-0.5">
          {(detailsTransfer.items ?? []).map((item, idx) => (
            <div key={`${item.productId}-${idx}`}>{itemLine(item)}</div>
          ))}
        </div>
      ),
    },
    { label: 'ملاحظات', value: detailsTransfer.notes?.trim() ? detailsTransfer.notes : '—' },
    { label: 'أنشئ بواسطة', value: resolveUserDisplay(detailsTransfer.createdBy) },
    { label: 'التاريخ', value: formatTransferDate(detailsTransfer.createdAt) },
    ...(detailsTransfer.approvedBy ? [{ label: 'اعتُمد بواسطة', value: resolveUserDisplay(detailsTransfer.approvedBy) }] : []),
    ...(detailsTransfer.completedBy ? [{ label: 'أُكمل بواسطة', value: resolveUserDisplay(detailsTransfer.completedBy) }] : []),
    { label: 'سلسلة المستندات', value: <DocumentChain documentId={detailsTransfer.id} documentType="stock_transfer" /> },
  ] : [];

  const columns = useMemo<ColumnDef<StockTransfer>[]>(() => [
    {
      accessorKey: 'transferNumber',
      header: 'رقم التحويل',
      enableSorting: true,
      cell: ({ row }) => (
        <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-md text-light-primary dark:text-dark-primary">
          {transferDisplayLabel(row.original.transferNumber, routeOf(row.original))}
        </bdi>
      ),
    },
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <TransferStatusPill status={row.original.status} />, enableSorting: true },
    { accessorKey: 'sourceWarehouseId', header: 'من', enableSorting: true, cell: ({ row }) => warehouseName(row.original.sourceWarehouseId) },
    { accessorKey: 'destinationWarehouseId', header: 'إلى', enableSorting: true, cell: ({ row }) => warehouseName(row.original.destinationWarehouseId) },
    {
      id: 'items',
      header: 'العناصر',
      meta: { className: 'max-w-[220px]' },
      cell: ({ row }) => {
        const items = row.original.items ?? [];
        if (items.length === 0) return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        // E10: the cell used to render EVERY item, so a 20-item transfer produced
        // a 20-line row that blew the table's row height up by an order of
        // magnitude. It is now clamped to MAX_ITEM_LINES with an explicit
        // "+N" overflow marker, and the complete list is one click away in the
        // details drawer.
        const shown = items.slice(0, MAX_ITEM_LINES);
        const extra = items.length - shown.length;
        return (
          <div className="font-warm-body text-warm-body-sm">
            {shown.map((item, idx) => (
              <div key={`${item.productId}-${idx}`}>{itemLine(item)}</div>
            ))}
            {extra > 0 && (
              <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant" title={describeItems(items)}>
                +{extra} عنصر آخر
              </div>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: 'createdAt',
      header: 'التاريخ',
      enableSorting: true,
      meta: { className: 'whitespace-nowrap tabular-nums' },
      cell: ({ row }) => <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">{formatTransferDate(row.original.createdAt)}</span>,
    },
    {
      accessorKey: 'createdBy',
      header: 'أنشئ بواسطة',
      enableSorting: true,
      meta: { className: 'max-w-[10rem]' },
      cell: ({ row }) => <span className="block truncate" title={resolveUserDisplay(row.original.createdBy)}>{resolveUserDisplay(row.original.createdBy)}</span>,
    },
    {
      id: 'actions',
      header: 'إجراءات',
      cell: ({ row }) => {
        const transfer = row.original;
        const items: MenuItem[] = [
          { label: 'عرض', onClick: () => setDetailsId(transfer.id) },
          // Stakeholder document: printable, verification-stamped transfer slip.
          { label: 'مستند', onClick: () => setPrintDoc({ kind: 'stock-transfer', transfer }) },
        ];
        if (transfer.status === 'draft' && canWrite) {
          items.push({ label: 'موافقة', onClick: () => triggerAction(transfer.id, 'approve') });
          items.push({ label: 'إلغاء', onClick: () => triggerAction(transfer.id, 'cancel'), variant: 'destructive' });
        }
        if (transfer.status === 'approved' && canWrite) {
          items.push({ label: 'إكمال', onClick: () => triggerAction(transfer.id, 'complete') });
          items.push({ label: 'إلغاء', onClick: () => triggerAction(transfer.id, 'cancel'), variant: 'destructive' });
        }
        return <WarmActionsMenu items={items} />;
      },
    },
  ], [canWrite, triggerAction, warehouseName, routeOf, itemLine, describeItems, resolveUserDisplay]);

  const table = useReactTable({
    data: tableRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const mutationLoading = approveMutation.isPending || completeMutation.isPending || cancelMutation.isPending;

  const effectiveError = error
    ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const rows = table.getRowModel().rows;
  const hasActiveSearch = search !== '';
  const actionConfirmLabel = actionType === 'approve' ? 'موافقة' : actionType === 'complete' ? 'إكمال' : 'إلغاء';

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            تحويلات المخزون
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تحويل المخزون بين المستودعات
          </p>
        </div>
        {canCreateTransfer && (
          <button type="button" onClick={openCreate} className={primaryButtonClass}>
            <PlusIcon className="h-[18px] w-[18px]" />
            <span>إنشاء تحويل</span>
          </button>
        )}
      </header>

      {/* Search bar */}
      <section
        aria-label="البحث"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[280px]">
          <SearchIcon className="pointer-events-none absolute start-gutter-md h-[18px] w-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث في التحويلات..."
            aria-label="بحث في التحويلات"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-10 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* Loading / error / empty / data */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل التحويلات"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : effectiveError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <BoxIcon className="h-10 w-10 text-light-error dark:text-dark-error" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button type="button" onClick={() => void refetch()} className={primaryButtonClass}>
            حاول مرة أخرى
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <SwapIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
              لا توجد تحويلات مطابقة
            </h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {hasActiveSearch ? 'جرّب مسح البحث أو إنشاء تحويل جديد.' : 'لم يُسجَّل أي تحويل مخزني بعد.'}
            </p>
          </div>
          {hasActiveSearch && (
            <button type="button" onClick={() => handleSearch('')} className={primaryButtonClass}>
              إظهار كل التحويلات
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <table className="w-full min-w-[720px] border-collapse text-start" aria-label="جدول تحويلات المخزون">
            <caption className="sr-only">جدول تحويلات المخزون</caption>
            <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const sorted = header.column.getIsSorted();
                    const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                    const sticky = header.column.id === 'actions';
                    const headerContent = (
                      <span className="flex items-center gap-1">
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                      </span>
                    );
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                        className={cn(
                          'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                          metaClass,
                          sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
                        )}
                      >
                        {canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                          >
                            {headerContent}
                          </button>
                        ) : headerContent}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                >
                  {row.getVisibleCells().map((cell) => {
                    const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                    const sticky = cell.column.id === 'actions';
                    return (
                      <td
                        key={cell.id}
                        className={cn(
                          'px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md',
                          metaClass,
                          sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Pagination footer */}
      <nav
        aria-label="التنقل بين الصفحات"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <span id="stock-transfers-page-size">صفوف لكل صفحة</span>
          <select
            aria-labelledby="stock-transfers-page-size"
            value={pageSize}
            // Was `() => {}`: the selector rendered, was keyboard-operable, and
            // silently discarded the choice.
            onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); setPageCursors({}); }}
            className="min-h-[36px] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-1">
          <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong> من{' '}
            <strong className="text-light-on-surface dark:text-dark-on-surface">{Math.max(pageCount, 1)}</strong>
          </span>
          <button type="button" onClick={() => setPage(0)} disabled={page === 0} aria-label="الصفحة الأولى" className={warmPagerButton(page === 0)}>
            <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
          </button>
          <button type="button" onClick={() => setPage(page - 1)} disabled={page === 0} aria-label="الصفحة السابقة" className={warmPagerButton(page === 0)}>
            <ChevronIcon direction="start" />
          </button>
          <button type="button" onClick={() => setPage(page + 1)} disabled={page >= Math.max(pageCount, 1) - 1} aria-label="الصفحة التالية" className={warmPagerButton(page >= Math.max(pageCount, 1) - 1)}>
            <ChevronIcon direction="end" />
          </button>
          <button type="button" onClick={() => setPage(Math.max(pageCount, 1) - 1)} disabled={page >= Math.max(pageCount, 1) - 1} aria-label="الصفحة الأخيرة" className={warmPagerButton(page >= Math.max(pageCount, 1) - 1)}>
            <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="13 17 18 12 13 7" /><polyline points="6 17 11 12 6 7" /></svg>
          </button>
        </div>
      </nav>

      {/* Create transfer dialog */}
      <WarmDialog
        open={formOpen}
        onOpenChange={(open) => { if (!open) setFormError(null); setFormOpen(open); }}
        title="إنشاء تحويل مخزون"
        isLoading={createMutation.isPending}
        footer={
          <>
            <button type="button" onClick={() => setFormOpen(false)} disabled={createMutation.isPending} className={secondaryButtonClass}>
              إلغاء
            </button>
            <button type="button" onClick={() => void handleCreate()} disabled={createMutation.isPending} className={cn(primaryButtonClass, 'flex-1 sm:flex-none')}>
              {createMutation.isPending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              ) : (
                'حفظ وإصدار الإذن'
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-lg">
          <FieldShell label="المستودع المصدر" htmlFor="transfer-source">
            <select
              id="transfer-source"
              value={formSourceWarehouse}
              onChange={(e) => { setFormSourceWarehouse(e.target.value); if (formError) setFormError(null); }}
              className={fieldClass}
            >
              <option value="">اختر المستودع المصدر</option>
              {warehouseOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </FieldShell>

          <FieldShell label="المستودع الوجهة" htmlFor="transfer-destination">
            <select
              id="transfer-destination"
              value={formDestWarehouse}
              onChange={(e) => { setFormDestWarehouse(e.target.value); if (formError) setFormError(null); }}
              className={fieldClass}
            >
              <option value="">اختر المستودع الوجهة</option>
              {warehouseOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </FieldShell>

          <FieldShell label="المنتج" htmlFor="transfer-product">
            <select
              id="transfer-product"
              value={formProductId}
              onChange={(e) => { setFormProductId(e.target.value); if (formError) setFormError(null); }}
              className={fieldClass}
            >
              <option value="">اختر المنتج</option>
              {productOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </FieldShell>

          <div className="grid gap-gutter-md sm:grid-cols-2">
            <FieldShell label="الكمية" htmlFor="transfer-quantity">
              <input
                id="transfer-quantity"
                type="number"
                min={1}
                value={formQuantity}
                onChange={(e) => { setFormQuantity(Number(e.target.value)); if (formError) setFormError(null); }}
                className={cn(fieldClass, 'font-warm-mono tabular-nums')}
              />
            </FieldShell>
            <div className="flex flex-col gap-gutter-xs">
              <span id="transfer-available" className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
                الرصيد المتاح في المصدر
              </span>
              <div
                aria-labelledby="transfer-available"
                className="flex min-h-[44px] items-center rounded-warm border border-light-outline-variant bg-light-surface-container px-gutter-md font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
              >
                {levelLoading ? (
                  <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جاري التحميل…</span>
                ) : (
                  <>
                    <bdi dir="ltr">{currentQty}</bdi>
                    {selectedProduct?.unit && <span className="ms-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{selectedProduct.unit}</span>}
                  </>
                )}
              </div>
            </div>
          </div>

          <FieldShell label="ملاحظات" htmlFor="transfer-notes">
            <textarea
              id="transfer-notes"
              rows={3}
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              placeholder="ملاحظات التحويل"
              className={cn(fieldClass, 'min-h-[80px] py-2')}
            />
          </FieldShell>

          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تنبيه: يجب أن يختلف المستودع المصدر عن مستودع الوجهة.
          </p>
          {selectedProduct?.unit && (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الوحدة: {selectedProduct.unit}
            </p>
          )}

          {formError && (
            <div role="alert" aria-live="assertive" className="rounded-warm border border-light-error-container bg-light-error-container/40 px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container/40 dark:text-dark-on-error-container">
              {formError}
            </div>
          )}
        </div>
      </WarmDialog>

      {/* Approve / complete / cancel confirmation */}
      <WarmDialog
        open={!!actionId}
        onOpenChange={() => { setActionId(null); setActionType(null); }}
        title={actionDialogTitle}
        description={actionDialogDescription}
        isLoading={mutationLoading}
        footer={
          <>
            <button
              type="button"
              onClick={() => { setActionId(null); setActionType(null); }}
              disabled={mutationLoading}
              className={secondaryButtonClass}
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleAction()}
              disabled={mutationLoading}
              className={cn(
                actionType === 'cancel' ? dangerButtonClass : primaryButtonClass,
                'flex-1 sm:flex-none',
              )}
            >
              {mutationLoading ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              ) : (
                actionConfirmLabel
              )}
            </button>
          </>
        }
      >
        {actionTransfer && (
          <dl className="flex flex-col gap-1 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex gap-gutter-sm">
              <dt className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم التحويل: </dt>
              <dd className="min-w-0 break-words">{identityOf(actionTransfer)}</dd>
            </div>
            <div className="flex gap-gutter-sm">
              <dt className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant">المسار: </dt>
              <dd className="min-w-0 break-words">{actionRoute}</dd>
            </div>
            <div className="flex gap-gutter-sm">
              <dt className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant">الأصناف: </dt>
              <dd className="min-w-0 break-words">{actionItemsSummary}</dd>
            </div>
          </dl>
        )}
      </WarmDialog>

      {/* Details drawer */}
      <WarmDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsTransfer ? `تحويل ${identityOf(detailsTransfer)}` : 'تفاصيل التحويل'}
        subtitle={detailsTransfer?.transferNumber?.trim() || undefined}
      >
        <dl className="flex flex-col gap-gutter-md">
          {detailsFields.map((field) => (
            <div key={field.label}>
              <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{field.label}</dt>
              <dd className="mt-1 font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">{field.value}</dd>
            </div>
          ))}
        </dl>
      </WarmDrawer>

      <OperationDocument open={!!printDoc} onClose={() => setPrintDoc(null)} doc={printDoc} />
    </div>
  );
}

/** Pager button: warm outline, 40px square, disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex h-10 w-10 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}
