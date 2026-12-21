import { useState, useEffect, useMemo, useCallback, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateMovement } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { registerNumber } from '../../../lib/formNumber';
import { arDateTime } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { pushModal, popModal, isTopModal, createModalId } from '../../../lib/modalStack';
import { cn } from '../../../lib/utils';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const movementSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  movementType: z.enum(['in', 'out']),
  quantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).min(1, 'يجب أن تكون الكمية 1 على الأقل'),
  referenceType: z.string().min(1, 'نوع المرجع مطلوب'),
  referenceId: z.string().min(1, 'رقم المرجع مطلوب'),
  notes: z.string().optional(),
});

type MovementFormData = z.infer<typeof movementSchema>;

const REFERENCE_ROUTE_MAP: Record<string, { to: string; label: string }> = {
  purchase_order: { to: '/procurement/purchase-orders', label: 'أمر شراء' },
  goods_receipt: { to: '/procurement/goods-receipts', label: 'استلام بضائع' },
  production_order: { to: '/production/orders', label: 'أمر إنتاج' },
  sales_order: { to: '/sales/orders', label: 'أمر بيع' },
  delivery: { to: '/sales/deliveries', label: 'توصيل' },
  transfer: { to: '/inventory/transfers', label: 'تحويل' },
  adjustment: { to: '/inventory/adjustments', label: 'تعديل' },
  // Aliases for the referenceType values actually written by the services
  // (completeTransfer writes 'stock_transfers', createAdjustment writes
  // 'stock_adjustment') — display only, same list targets as above.
  stock_transfers: { to: '/inventory/transfers', label: 'تحويل' },
  stock_adjustment: { to: '/inventory/adjustments', label: 'تعديل' },
};

const referenceTypeOptions = Object.entries(REFERENCE_ROUTE_MAP).map(([value, { label }]) => ({ value, label }));

/**
 * Display-only deep-link target for a stock-movement reference.
 * `production_order` has a record-detail route (`/production/orders/:id`);
 * every other type lands on its list pre-filtered via `?search=<referenceId>`
 * (each target list seeds its existing search state from `?search=`).
 * Returns null when the type is unknown or the id is empty.
 */
// Display-only mapping exported for unit tests; no state, hooks, or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function movementReferenceTo(referenceType: string, referenceId: string): string | null {
  const mapped = REFERENCE_ROUTE_MAP[referenceType];
  if (!mapped || !referenceId) return null;
  if (referenceType === 'production_order') return `/production/orders/${referenceId}`;
  return `${mapped.to}?search=${encodeURIComponent(referenceId)}`;
}

function formatMovementDate(timestamp: unknown): string {
  // Module-local `ar-EG` formatter (audit C15): this used to be a bare
  // `toLocaleString()` with no locale, so the date fell back to the browser
  // default and the same movement read in a different numeral system on a
  // different machine than the one beside it.
  return arDateTime(timestamp, '-');
}

const typeOptions = [
  { value: 'in', label: 'وارد' },
  { value: 'out', label: 'صادر' },
];

/**
 * Movement-type presentation. `label` keeps the app's existing Arabic names
 * (the transfer direction must stay visible, so `transfer_in`/`transfer_out`
 * are not collapsed into a single "تحويل"). Status is never colour alone: each
 * pill carries its label and an icon.
 */
const MOVEMENT_TYPE_META: Record<string, { label: string; tone: 'success' | 'error' | 'warning' | 'info' | 'neutral' }> = {
  in: { label: 'وارد', tone: 'success' },
  out: { label: 'صادر', tone: 'error' },
  adjustment: { label: 'تعديل', tone: 'warning' },
  transfer_in: { label: 'وارد تحويل', tone: 'info' },
  transfer_out: { label: 'صادر تحويل', tone: 'info' },
  receipt: { label: 'استلام', tone: 'success' },
  issue: { label: 'صرف', tone: 'error' },
  initial: { label: 'افتتاحي', tone: 'neutral' },
};

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls / FormDialog are
 * cool-toned and app-wide; the warm design applies only to this screen, so the
 * warm table, dialog shell and controls live here instead of restyling shared
 * infrastructure every other page depends on.
 * ------------------------------------------------------------------------- */

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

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
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </svg>
  );
}

function FilterIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 6h18" />
      <path d="M7 12h10" />
      <path d="M10 18h4" />
    </svg>
  );
}

function SwapIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m17 3 4 4-4 4" />
      <path d="M21 7H7" />
      <path d="m7 21-4-4 4-4" />
      <path d="M3 17h14" />
    </svg>
  );
}

function ArrowInIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M17 7 7 17" />
      <path d="M17 17H7V7" />
    </svg>
  );
}

function ArrowOutIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M7 17 17 7" />
      <path d="M7 7h10v10" />
    </svg>
  );
}

function TuneIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M4 6h10" />
      <path d="M18 6h2" />
      <path d="M4 12h4" />
      <path d="M12 12h8" />
      <path d="M4 18h10" />
      <path d="M18 18h2" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="16" cy="18" r="2" />
    </svg>
  );
}

function DotIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="4" />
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

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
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

/**
 * A warm modal dialog shell that keeps the app's modal contract: it registers
 * on the shared modal stack (so a nested confirm does not close this one), traps
 * Tab, closes on Escape when not busy, and restores focus.
 */
function WarmDialog({
  open,
  onOpenChange,
  title,
  isLoading,
  footer,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  isLoading?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const uid = useId();
  const titleId = `stock-movement-dialog-title-${uid}`;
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
        className="stitch-warm relative z-50 flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
      >
        <header className="flex shrink-0 items-center justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <h2 id={titleId} className="min-w-0 truncate font-warm-headline text-warm-title-lg">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
          >
            <CloseIcon className="h-[18px] w-[18px]" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-lg py-gutter-lg">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Movement-type pill: tone + icon + the Arabic label (never colour alone). */
function MovementTypeBadge({ type }: { type: string }) {
  const meta = MOVEMENT_TYPE_META[type];
  const tone = meta?.tone ?? 'neutral';
  const toneClass: Record<typeof tone, string> = {
    success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
    error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
    warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
    info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
    neutral: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-highest dark:text-dark-on-surface-variant',
  };
  const Icon = tone === 'success'
    ? (type === 'in' ? ArrowInIcon : CheckCircleIcon)
    : tone === 'error'
      ? (type === 'out' ? ArrowOutIcon : AlertIcon)
      : tone === 'warning'
        ? TuneIcon
        : tone === 'info'
          ? SwapIcon
          : DotIcon;

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-gutter-sm py-1 font-warm-label text-warm-label-sm',
        toneClass[tone],
      )}
    >
      <Icon className="h-4 w-4" />
      {meta ? meta.label : <bdi dir="ltr">{type}</bdi>}
    </span>
  );
}

/** Pager button: warm outline, 44px square (touch target), disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex h-11 w-11 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

/** Warm styling for the shared form controls used inside the dialog. */
const warmTriggerClass = 'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface dark:border-dark-outline-variant dark:bg-dark-surface';

const warmInputClass = 'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:border-light-primary focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary';

export default function StockMovementsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const referenceIdFilter = searchParams.get('referenceId') ?? '';

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [pageSize, setPageSize] = useState<number>(20);

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useMovementList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    search: search || undefined,
    referenceId: referenceIdFilter || undefined,
  });

  const createMutation = useCreateMovement();
  const { productName, warehouseName } = useReferenceData();
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const defaultWarehouseId = useDefaultWarehouseId();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  // A read that never settles (offline against an empty cache) stays `pending`
  // forever, so the error branch would be unreachable. Same guard DataTable
  // applied: after LOADING_TIMEOUT_MS the stall is reported as an error.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      setStalled(false);
    };
  }, [isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePageSize = useCallback((value: number) => {
    setPageSize(value);
    setPage(0);
    setPageCursors({});
  }, []);

  // `?referenceId=` filter: the banner's clear and the per-row filter action
  // both edit only that parameter, leaving every other URL state untouched.
  const applyReferenceFilter = useCallback((refId: string) => {
    const params = new URLSearchParams(searchParams);
    params.set('referenceId', refId);
    setSearchParams(params, { replace: true });
    setPage(0);
    setPageCursors({});
  }, [searchParams, setSearchParams]);

  const clearReferenceFilter = useCallback(() => {
    const params = new URLSearchParams(searchParams);
    params.delete('referenceId');
    setSearchParams(params, { replace: true });
    setPage(0);
    setPageCursors({});
  }, [searchParams, setSearchParams]);

  const resetFilters = useCallback(() => {
    setSearch('');
    const params = new URLSearchParams(searchParams);
    params.delete('referenceId');
    setSearchParams(params, { replace: true });
    setPage(0);
    setPageCursors({});
  }, [searchParams, setSearchParams]);

  const form = useForm<MovementFormData>({
    resolver: zodResolver(movementSchema),
    defaultValues: {
      productId: '', warehouseId: '', movementType: 'in', quantity: 1,
      referenceType: '', referenceId: '', notes: '',
    },
  });

  const { toast } = useToast();

  // Prefill the configured default warehouse (General Settings) on every open.
  const openForm = useCallback(() => {
    form.reset({
      productId: '', warehouseId: defaultWarehouseId ?? '', movementType: 'in', quantity: 1,
      referenceType: '', referenceId: '', notes: '',
    });
    setFormOpen(true);
  }, [form, defaultWarehouseId]);

  const handleSave = useCallback(async () => {
    // Submit bypasses react-hook-form (the dialog footer button calls onSave
    // directly, it is not a <form> submit), so validation has to be triggered
    // explicitly. Without it an empty required picker was submitted as-is and
    // came back as an opaque service error instead of the inline field error
    // the dialog is already wired to render.
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    try {
      await createMutation.mutateAsync({
        data: {
          productId: values.productId,
          warehouseId: values.warehouseId,
          movementType: values.movementType,
          quantity: values.movementType === 'out'
            ? -Math.abs(values.quantity)
            : Math.abs(values.quantity),
          referenceType: values.referenceType,
          referenceId: values.referenceId,
          notes: values.notes,
        },
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setFormOpen(false);
      form.reset();
      toast({ type: 'success', title: 'تم التسجيل', description: 'تم تسجيل حركة المخزون بنجاح.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل الحركة.' }) });
    }
  }, [form, user, createMutation, toast]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => {
    // Secondary columns (audit E2/E12) — `meta.className` lands on both the `th`
    // and the `td`. Always-visible: النوع (identity), المنتج, الكمية (the signed
    // figure the page exists for) and رقم المرجع (the trace link).
    const SECONDARY = 'hidden lg:table-cell' as const;
    const SECONDARY_MD = 'hidden md:table-cell' as const;
    return [
      {
        id: 'movementType',
        header: 'النوع',
        enableSorting: true,
        cell: ({ row }) => <MovementTypeBadge type={row.original.movementType} />,
      },
      {
        id: 'productId',
        header: 'المنتج',
        enableSorting: true,
        cell: ({ row }) => (
          <span className="font-warm-body text-warm-body-md font-semibold">
            {productName(row.original.productId)}
          </span>
        ),
      },
      {
        id: 'warehouseId',
        header: 'المستودع',
        enableSorting: true,
        meta: { className: SECONDARY },
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-warm-body text-warm-body-sm">
            {warehouseName(row.original.warehouseId)}
          </span>
        ),
      },
      {
        id: 'quantity',
        header: 'الكمية',
        enableSorting: true,
        meta: { className: 'text-end tabular-nums whitespace-nowrap' },
        cell: ({ row }) => {
          const q = row.original.quantity;
          return (
            <span
              className={cn(
                'font-warm-mono text-warm-mono-md font-bold',
                q > 0 ? 'text-light-success dark:text-dark-success' : 'text-light-error dark:text-dark-error',
              )}
            >
              {/*
                C3 (CRITICAL): the sign is INSIDE the `dir="ltr"` isolate with the
                digits. A bidi-neutral `-` written before a Latin digit run inside
                an RTL paragraph is placed on the WRONG side, so an OUTBOUND
                movement of 5 rendered `5-` and read as an inbound one — the single
                most consequential mis-read in the inventory module.
              */}
              <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{q > 0 ? '+' : ''}{q}</bdi>
            </span>
          );
        },
      },
      {
        accessorKey: 'referenceType',
        header: 'نوع المرجع',
        enableSorting: true,
        meta: { className: SECONDARY_MD },
        cell: ({ row }) => {
          const refType = row.original.referenceType;
          const mapped = REFERENCE_ROUTE_MAP[refType];
          return mapped ? (
            <Link
              to={mapped.to}
              className="whitespace-nowrap font-warm-label text-warm-label-sm text-light-secondary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-secondary dark:focus-visible:ring-dark-primary"
            >
              {mapped.label}
            </Link>
          ) : (
            <span className="font-warm-body text-warm-body-sm"><bdi dir="ltr">{refType || '-'}</bdi></span>
          );
        },
      },
      {
        accessorKey: 'referenceId',
        header: 'رقم المرجع',
        enableSorting: true,
        meta: { className: 'max-w-[16rem]' },
        cell: ({ row }) => {
          const refType = row.original.referenceType;
          const refId = row.original.referenceId;
          const mapped = REFERENCE_ROUTE_MAP[refType];
          const to = movementReferenceTo(refType, refId);
          // C13: `{label}: {refId}` — the `:` is bidi-neutral, so in an RTL run it
          // migrates to the far side of the sentence and a 20-char Firestore id
          // widens the column. The id is isolated in a `bdi`, truncated, and the
          // full pair stays in the `title`.
          return (
            <div className="flex min-w-0 items-center gap-1">
              {mapped && refId && to ? (
                <Link
                  to={to}
                  className="block min-w-0 flex-1 truncate font-warm-mono text-warm-mono-sm text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
                  title={`${mapped.label}: ${refId}`}
                >
                  <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{mapped.label}: </span>
                  <bdi dir="ltr">{refId}</bdi>
                </Link>
              ) : (
                <span className="block min-w-0 flex-1 truncate font-warm-mono text-warm-mono-sm" title={refId || undefined}>
                  <bdi dir="ltr">{refId || '-'}</bdi>
                </span>
              )}
              {refId && (
                // Same `?referenceId=` filter the deep link and the banner use,
                // reachable from the row. `md`+ only: a 44px target in a dense
                // ledger row is fine on a wide screen but would crowd a phone.
                <button
                  type="button"
                  onClick={() => applyReferenceFilter(refId)}
                  aria-label={`تصفية الحركات حسب المرجع ${refId}`}
                  title="تصفية حسب هذا المرجع"
                  className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary md:inline-flex dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                >
                  <FilterIcon className="h-4 w-4" />
                </button>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'createdAt',
        header: 'التاريخ',
        enableSorting: true,
        meta: { className: SECONDARY_MD },
        cell: ({ row }) => (
          <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">
            {formatMovementDate(row.original.createdAt)}
          </span>
        ),
      },
      {
        // C13: `createdBy` is a raw uid or email — a Latin token with no natural
        // width and no cap, so one long value set the width of the table.
        accessorKey: 'createdBy',
        header: 'بواسطة',
        enableSorting: true,
        meta: { className: 'max-w-[10rem]' },
        cell: ({ row }) => {
          const by = row.original.createdBy;
          if (!by) return '—';
          return <span className="block truncate font-warm-body text-warm-body-sm" title={by}><bdi dir="ltr">{by}</bdi></span>;
        },
      },
    ];
  }, [productName, warehouseName, applyReferenceFilter]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const rows = table.getRowModel().rows;
  const hasNextPage = listData?.hasMore === true;
  const hasActiveFilters = search !== '' || referenceIdFilter !== '';

  const stallError = stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null;
  const effectiveError = (error instanceof Error ? error : null) ?? stallError;
  const showSkeleton = isLoading && !stalled;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + primary action */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            حركات المخزون
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            سجل دفتر الأستاذ المخزني لجميع حركات الوارد والصادر والتسوية والتحويل مع روابط المستندات المصدرية
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openForm}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <PlusIcon className="h-5 w-5" />
            <span>تسجيل حركة</span>
          </button>
        )}
      </header>

      {/* Optional reference filter banner */}
      {referenceIdFilter && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-info bg-light-info-container px-gutter-md py-gutter-sm text-light-on-info-container dark:border-dark-info dark:bg-dark-info-container dark:text-dark-on-info-container"
        >
          <div className="flex min-w-0 items-center gap-gutter-sm font-warm-label text-warm-label-md">
            <FilterIcon className="h-5 w-5 shrink-0" />
            <span className="min-w-0">
              مرجع:{' '}
              <strong className="break-all font-warm-mono font-bold" title={referenceIdFilter}>
                <bdi dir="ltr">{referenceIdFilter}</bdi>
              </strong>
            </span>
          </div>
          <button
            type="button"
            onClick={clearReferenceFilter}
            className="min-h-[36px] shrink-0 rounded-warm border border-light-on-info-container/30 px-gutter-md font-warm-label text-warm-label-sm transition-colors hover:bg-light-info/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-info dark:border-dark-on-info-container/30 dark:hover:bg-dark-info/10 dark:focus-visible:ring-dark-info"
          >
            إزالة الفلتر
          </button>
        </div>
      )}

      {/* Search toolbar */}
      <section
        aria-label="أدوات البحث"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative min-w-[240px] flex-1">
          <SearchIcon className="pointer-events-none absolute start-gutter-md top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث في الحركات..."
            aria-label="بحث في الحركات"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-12 ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          )}
        </div>
        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          البحث يطابق رقم المرجع
        </p>
      </section>

      {effectiveError ? (
        /* Error card */
        <section
          role="alert"
          className="flex flex-col items-start justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-xl sm:flex-row sm:items-center dark:border-dark-error dark:bg-dark-error-container/30"
        >
          <div className="flex items-center gap-gutter-md">
            <AlertIcon className="h-8 w-8 shrink-0 text-light-error dark:text-dark-error" />
            <div className="min-w-0">
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل سجل حركات المخزون
              </h2>
              <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(effectiveError, { fallback: 'حدث خطأ أثناء جلب قيود المخزون. يرجى إعادة المحاولة.' })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90 dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </section>
      ) : (
        /* Dense stock ledger */
        <section
          aria-label="سجل حركات المخزون"
          aria-busy={showSkeleton || undefined}
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          {(!showSkeleton && rows.length === 0) ? null : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse text-start" aria-label="جدول حركات المخزون">
                <caption className="sr-only">جدول حركات المخزون</caption>
                <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  {table.getHeaderGroups().map((headerGroup) => (
                    <tr key={headerGroup.id}>
                      {headerGroup.headers.map((header) => {
                        const canSort = header.column.getCanSort();
                        const sorted = header.column.getIsSorted();
                        const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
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
                  {showSkeleton
                    ? Array.from({ length: 5 }).map((_, i) => (
                        <tr key={`skeleton-${i}`} aria-hidden="true">
                          {Array.from({ length: 8 }).map((__, j) => (
                            <td key={j} className="px-gutter-md py-gutter-md">
                              <div className="h-4 w-full max-w-[8rem] animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                            </td>
                          ))}
                        </tr>
                      ))
                    : rows.map((row) => (
                        <tr
                          key={row.id}
                          className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                        >
                          {row.getVisibleCells().map((cell) => {
                            const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                            return (
                              <td
                                key={cell.id}
                                className={cn(
                                  'px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md',
                                  metaClass,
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
            </div>
          )}

          {/* Empty state */}
          {!showSkeleton && !effectiveError && rows.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
              <SwapIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <h2 className="font-warm-headline text-warm-title-md">لا توجد حركات مخزون مطابقة</h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يتم العثور على حركات تطابق البحث أو رقم المرجع المحدد.
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-2 min-h-[44px] rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                >
                  عرض كل الحركات
                </button>
              )}
            </div>
          )}

          {/* Footer: page size + pager */}
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex items-center gap-gutter-sm">
              <span id="movements-page-size" className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صفوف لكل صفحة
              </span>
              <select
                aria-labelledby="movements-page-size"
                value={pageSize}
                onChange={(e) => handlePageSize(Number(e.target.value))}
                className="min-h-[36px] rounded-warm border border-light-outline-variant bg-light-surface px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-md">
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                عرض <bdi dir="ltr" className="font-warm-mono font-semibold tabular-nums">{rows.length}</bdi> حركة
              </span>
              <nav aria-label="التنقل بين الصفحات" className="flex items-center gap-1">
                <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface"><bdi dir="ltr">{page + 1}</bdi></strong>
                </span>
                <button
                  type="button"
                  onClick={() => setPage(0)}
                  disabled={page === 0}
                  aria-label="الصفحة الأولى"
                  className={warmPagerButton(page === 0)}
                >
                  <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
                </button>
                <button
                  type="button"
                  onClick={() => setPage(page - 1)}
                  disabled={page === 0}
                  aria-label="الصفحة السابقة"
                  className={warmPagerButton(page === 0)}
                >
                  <ChevronIcon direction="start" />
                </button>
                <button
                  type="button"
                  onClick={() => setPage(page + 1)}
                  disabled={!hasNextPage}
                  aria-label="الصفحة التالية"
                  className={warmPagerButton(!hasNextPage)}
                >
                  <ChevronIcon direction="end" />
                </button>
              </nav>
            </div>
          </footer>
        </section>
      )}

      {/* Record stock movement dialog */}
      <WarmDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="تسجيل حركة مخزون"
        isLoading={createMutation.isPending}
        footer={
          <>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={createMutation.isPending}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={createMutation.isPending}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              {createMutation.isPending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              ) : (
                'حفظ'
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <SelectField
            label="المنتج"
            options={productOptions}
            error={form.formState.errors.productId?.message}
            {...form.register('productId')}
            placeholder="اختر المنتج"
            triggerClassName={warmTriggerClass}
          />

          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <SelectField
              label="المستودع"
              options={warehouseOptions}
              error={form.formState.errors.warehouseId?.message}
              {...form.register('warehouseId')}
              placeholder="اختر المستودع"
              triggerClassName={warmTriggerClass}
            />
            <SelectField
              label="نوع الحركة"
              options={typeOptions}
              error={form.formState.errors.movementType?.message}
              {...form.register('movementType')}
              triggerClassName={warmTriggerClass}
            />
          </div>

          <div className="space-y-1">
            <TextField
              label="الكمية"
              type="number"
              min={1}
              error={form.formState.errors.quantity?.message}
              {...form.register('quantity', registerNumber)}
              className={cn(warmInputClass, 'font-warm-mono tabular-nums')}
            />
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تُحفظ الكمية سالبة تلقائيًا لنوع الصادر.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <SelectField
              label="نوع المرجع"
              options={referenceTypeOptions}
              error={form.formState.errors.referenceType?.message}
              {...form.register('referenceType')}
              placeholder="اختر نوع المرجع"
              triggerClassName={warmTriggerClass}
            />
            <TextField
              label="رقم المرجع"
              error={form.formState.errors.referenceId?.message}
              {...form.register('referenceId')}
              placeholder="مثال: PO-123"
              className={cn(warmInputClass, 'font-warm-mono')}
            />
          </div>

          <TextAreaField
            label="ملاحظات"
            error={form.formState.errors.notes?.message}
            {...form.register('notes')}
            placeholder="سبب الحركة أو تفاصيل إضافية..."
            className={cn(warmInputClass, 'min-h-[80px]')}
          />
        </div>
      </WarmDialog>
    </div>
  );
}
