import { useState, useMemo, useEffect, useCallback, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Package,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useLotList, useCreateLot, useUpdateLot } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import type { StockLot, LotStatus } from '../../../types/firebase';
import { format, isValid } from 'date-fns';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { pushModal, popModal, isTopModal, createModalId } from '../../../lib/modalStack';
import { cn } from '../../../lib/utils';

function toDateValue(value: Date | { toDate?: () => Date } | string | number | null | undefined): Date | null {
  if (!value) return null;
  try {
    const date = typeof (value as { toDate?: () => Date }).toDate === 'function'
      ? (value as { toDate: () => Date }).toDate()
      : new Date(value as Date);
    return isValid(date) ? date : null;
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls / FormDialog /
 * ConfirmDialog are cool-toned and app-wide; the warm design applies only to
 * the redesigned screens, so the warm table shell, dialog and pager live here
 * instead of restyling shared infrastructure every other page depends on.
 * ------------------------------------------------------------------------- */

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

/** Sorted-column marker (the state is also exposed via `aria-sort`). */
function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="ms-1 h-3 w-3 shrink-0"
    >
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

/**
 * Warm modal shell that keeps the app's modal contract: it registers on the
 * shared modal stack (a nested dialog does not close this one), traps Tab,
 * closes on Escape when not busy, and restores focus on close.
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
  const titleId = `lot-dialog-title-${uid}`;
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
        node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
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
        className="stitch-warm relative z-50 flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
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
            <X className="h-[18px] w-[18px]" aria-hidden />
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

/**
 * Destructive confirmation, warm-styled. Keeps `ConfirmDialog`'s contract:
 * top-most-modal only, Escape closes unless busy, focus starts on the CANCEL
 * action (a stray Enter must never quarantine), focus trap, restore on close.
 */
function WarmConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  isLoading,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  isLoading?: boolean;
  children?: ReactNode;
}) {
  const uid = useId();
  const titleId = `lot-confirm-title-${uid}`;
  const descId = `lot-confirm-desc-${uid}`;
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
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
        node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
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
    // Focus lands on Cancel, never on the destructive action.
    const timer = window.setTimeout(() => {
      if (isTopModal(id)) cancelRef.current?.focus();
    }, 100);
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
        aria-describedby={descId}
        className="stitch-warm relative z-50 flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-warm-lg border border-light-error bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-error dark:bg-dark-surface-container-low dark:text-dark-on-surface"
      >
        <header className="flex shrink-0 items-center gap-gutter-sm border-b border-light-outline-variant bg-light-error-container/40 px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-error-container/40">
          <ShieldAlert className="h-6 w-6 shrink-0 text-light-error dark:text-dark-error" aria-hidden />
          <h2 id={titleId} className="min-w-0 flex-1 truncate font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
          >
            <X className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-lg py-gutter-lg">
          <p id={descId} className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
            {description}
          </p>
          {children && <div className="mt-gutter-md">{children}</div>}
        </div>

        <footer className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            تراجع
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoading}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center whitespace-nowrap rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90 dark:focus-visible:ring-dark-error"
          >
            {isLoading ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
            ) : (
              confirmLabel
            )}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/** Warm status pill: label from the shared Arabic map, tone local to this page. */
type WarmTone = 'success' | 'error' | 'warning' | 'info' | 'neutral';

const TONE_CLASS: Record<WarmTone, string> = {
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  neutral: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-highest dark:text-dark-on-surface-variant',
};

const LOT_STATUS_TONE: Record<string, WarmTone> = {
  active: 'success',
  quarantine: 'error',
  expired: 'error',
  recalled: 'error',
};

const QUALITY_TONE: Record<string, WarmTone> = {
  passed: 'success',
  pending: 'info',
  conditional: 'warning',
  failed: 'error',
};

function WarmStatusBadge({ status, tone }: { status: string; tone?: WarmTone }) {
  const resolved = tone ?? LOT_STATUS_TONE[status] ?? 'neutral';
  const label = statusLabelsAr[status] ?? status;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm',
        TONE_CLASS[resolved],
      )}
    >
      {label === status ? <bdi dir="ltr">{status}</bdi> : label}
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

const warmTriggerClass = 'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface dark:border-dark-outline-variant dark:bg-dark-surface';

const warmInputClass = 'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:border-light-primary focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary';

const warmSelectClass = 'min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const LOT_STATUS_OPTIONS: { value: LotStatus | ''; label: string }[] = [
  { value: '', label: 'جميع الحالات' },
  { value: 'active', label: statusLabelsAr.active ?? 'نشط' },
  { value: 'quarantine', label: statusLabelsAr.quarantine ?? 'حجر صحي' },
  { value: 'expired', label: statusLabelsAr.expired ?? 'منتهي' },
  { value: 'recalled', label: statusLabelsAr.recalled ?? 'مسحوب' },
];

export default function LotsPage() {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LotStatus | ''>('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [quarantineLot, setQuarantineLot] = useState<StockLot | null>(null);
  const [form, setForm] = useState({
    lotNumber: '',
    productId: '',
    warehouseId: '',
    quantity: '',
    expiryDate: '',
    manufacturingDate: '',
    supplierLotNumber: '',
    grade: '',
    color: '',
    size: '',
    heatNumber: '',
    manufacturer: '',
    origin: '',
  });
  const [formError, setFormError] = useState('');

  const [pageSize, setPageSize] = useState(20);
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useLotList({
    search: search || undefined,
    limit: pageSize,
    startAfterId: page > 0 ? (pageCursors[page - 1] as string) : undefined,
    status: statusFilter || undefined,
  });

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const defaultWarehouseId = useDefaultWarehouseId();

  const createLotMutation = useCreateLot();
  const updateLotMutation = useUpdateLot();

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

  const handleStatusFilter = useCallback((value: LotStatus | '') => {
    setStatusFilter(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setPage(0);
    setPageCursors({});
  }, []);

  const { toast } = useToast();

  const handleQuarantine = useCallback(async () => {
    if (!quarantineLot) return;
    try {
      await updateLotMutation.mutateAsync({ id: quarantineLot.id, data: { status: 'quarantine', qualityStatus: 'failed' } });
      toast({ type: 'success', title: 'تم', description: `تم حجز الدفعة ${quarantineLot.lotNumber}.` });
      setQuarantineLot(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حجز الدفعة.' }) });
    }
  }, [quarantineLot, updateLotMutation, toast]);

  const handleRelease = useCallback(async (lot: { id: string; lotNumber?: string }) => {
    try {
      // `active` is routed by LotService.updateLot to the transactional
      // release path (applyLotHold(false)), which restores availability.
      await updateLotMutation.mutateAsync({ id: lot.id, data: { status: 'active' } });
      toast({ type: 'success', title: 'تم إفراج الدفعة', description: `أصبحت الدفعة ${lot.lotNumber ?? ''} متاحة للاستخدام.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إفراج الدفعة.' }) });
    }
  }, [updateLotMutation, toast]);

  const handleCreate = async () => {
    if (!form.lotNumber || !form.productId || !form.warehouseId) {
      setFormError('رقم الدفعة والمنتج والمستودع مطلوبون');
      return;
    }
    try {
      await createLotMutation.mutateAsync({
        lotNumber: form.lotNumber,
        productId: form.productId,
        warehouseId: form.warehouseId,
        quantity: Number(form.quantity) || 0,
        expiryDate: form.expiryDate ? new Date(form.expiryDate) : undefined,
        manufacturingDate: form.manufacturingDate ? new Date(form.manufacturingDate) : undefined,
        supplierLotNumber: form.supplierLotNumber || undefined,
        grade: form.grade || undefined,
        color: form.color || undefined,
        size: form.size || undefined,
        heatNumber: form.heatNumber || undefined,
        manufacturer: form.manufacturer || undefined,
        origin: form.origin || undefined,
      });
      setFormOpen(false);
      setForm({ lotNumber: '', productId: '', warehouseId: '', quantity: '', expiryDate: '', manufacturingDate: '', supplierLotNumber: '', grade: '', color: '', size: '', heatNumber: '', manufacturer: '', origin: '' });
      setFormError('');
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء الدفعة' }));
    }
  };

  const openCreate = () => {
    // Number from the loaded list only: prefilling over a still-loading
    // (empty) list duplicates the last code across runs.
    if (isLoading || !listData) return;
    const autoNumber = nextCode((listData?.data ?? []).map((l) => l.lotNumber), { prefix: 'LOT' });
    setForm({ lotNumber: autoNumber, productId: '', warehouseId: defaultWarehouseId ?? '', quantity: '', expiryDate: '', manufacturingDate: '', supplierLotNumber: '', grade: '', color: '', size: '', heatNumber: '', manufacturer: '', origin: '' });
    setFormError('');
    setFormOpen(true);
  };

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const warehouseMap = useMemo(() => {
    const map: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { map[w.id] = w.name; });
    return map;
  }, [warehousesData]);

  // A ten-column table with no column hidden at any breakpoint is unusable below
  // `lg` (audit E2/E12). `meta.className` is applied to BOTH the `th` and the
  // `td`, so these columns disappear outright below the breakpoint instead of
  // being squeezed. Kept always-visible: رقم الدفعة (identity), الحالة and
  // الإجراءات.
  const SECONDARY = 'hidden md:table-cell' as const;

  const columns = useMemo<ColumnDef<StockLot>[]>(() => [
    {
      accessorKey: 'lotNumber',
      header: 'رقم الدفعة',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="whitespace-nowrap font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary">
          <bdi dir="ltr">{row.original.lotNumber}</bdi>
        </span>
      ),
    },
    {
      accessorKey: 'productName',
      header: 'المنتج',
      enableSorting: true,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-warm-label text-warm-label-md">
            {row.original.productName || row.original.productId}
          </span>
          {row.original.productCode && (
            <span className="truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <bdi dir="ltr">{row.original.productCode}</bdi>
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {warehouseMap[row.original.warehouseId] ?? row.original.warehouseId}
        </span>
      ),
    },
    {
      accessorKey: 'quantity',
      header: 'الكمية',
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      // E10: quantity + unit is a single figure, not free text.
      cell: ({ row }) => (
        <bdi dir="ltr" className="font-warm-mono">
          {row.original.quantity}{row.original.unitOfMeasure ? ` ${row.original.unitOfMeasure}` : ''}
        </bdi>
      ),
    },
    {
      id: 'availability',
      header: 'متاح / محجوز',
      enableSorting: true,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      // E10/C3: two Latin numbers joined by a neutral `/` inside an RTL cell.
      // `inline-flex` fixes the visual order AND a `dir="ltr"` isolate keeps each
      // figure intact.
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1 font-warm-mono">
          <bdi dir="ltr" className="text-light-success dark:text-dark-success">{row.original.availableQuantity}</bdi>
          <span aria-hidden="true">/</span>
          <bdi dir="ltr" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{row.original.reservedQuantity}</bdi>
        </span>
      ),
    },
    {
      id: 'bin',
      header: 'الموقع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => {
        const location = [row.original.locationZone, row.original.locationBin].filter(Boolean).join(' / ');
        return location
          ? <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm">{location}</bdi>
          : '-';
      },
    },
    {
      accessorKey: 'expiryDate',
      header: 'تاريخ الانتهاء',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => {
        const date = toDateValue(row.original.expiryDate);
        return date
          ? <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">{format(date, 'dd/MM/yyyy')}</bdi>
          : 'غير متوفر';
      },
    },
    {
      accessorKey: 'status',
      header: 'الحالة',
      enableSorting: true,
      cell: ({ row }) => <WarmStatusBadge status={row.original.status} />,
    },
    {
      accessorKey: 'qualityStatus',
      header: 'الجودة',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => <WarmStatusBadge status={row.original.qualityStatus} tone={QUALITY_TONE[row.original.qualityStatus]} />,
    },
    {
      id: 'actions',
      header: 'الإجراءات',
      cell: ({ row }) => {
        const lot = row.original;
        if (!canWrite) return null;
        if (lot.status !== 'active') {
          // Quarantined/recalled lots used to be a dead end: the only action
          // was quarantine, with no way back. `expired` is deliberately not
          // releasable - expiry is a fact, not a hold.
          if (lot.status !== 'quarantine' && lot.status !== 'recalled') return null;
          return (
            <button
              type="button"
              onClick={() => void handleRelease(lot)}
              disabled={updateLotMutation.isPending}
              className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-warm border border-light-success/40 px-gutter-sm font-warm-label text-warm-label-sm text-light-success transition-colors hover:bg-light-success-container/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-success disabled:opacity-50 sm:min-h-9 dark:border-dark-success/40 dark:text-dark-success dark:hover:bg-dark-success-container/30 dark:focus-visible:ring-dark-success"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden />
              إفراج
            </button>
          );
        }
        return (
          // E11: this is the actions column, which in RTL renders at the FAR
          // LEFT edge of the row. A bare text button there had no touch target
          // (≈20px tall) next to the other rows' 44px controls.
          <button
            type="button"
            onClick={() => setQuarantineLot(lot)}
            className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded-warm border border-light-error/40 px-gutter-sm font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error-container/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error sm:min-h-9 dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/30 dark:focus-visible:ring-dark-error"
          >
            <ShieldAlert className="h-4 w-4" aria-hidden />
            حجر صحي
          </button>
        );
      },
    },
  ], [canWrite, warehouseMap, handleRelease, updateLotMutation.isPending]);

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

  const rows = table.getRowModel().rows;
  const hasNextPage = listData?.hasMore === true;
  const hasActiveFilters = search !== '' || statusFilter !== '';
  const stallError = stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null;
  const effectiveError = (error instanceof Error ? error : null) ?? stallError;
  const showSkeleton = isLoading && !stalled;
  const columnCount = table.getVisibleLeafColumns().length;

  const resetFilters = useCallback(() => {
    handleSearch('');
    handleStatusFilter('');
  }, [handleSearch, handleStatusFilter]);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + primary action */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الدفعات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تتبع دفعات الإنتاج والتوريد وتواريخ الصلاحية وحالات الحجر الصحي
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openCreate}
            disabled={isLoading}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <Plus className="h-5 w-5" aria-hidden />
            <span>دفعة جديدة</span>
          </button>
        )}
      </header>

      {/* Search + status filter toolbar */}
      <section
        aria-label="أدوات البحث"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute start-gutter-md top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث في الدفعات..."
            aria-label="بحث في الدفعات"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-12 ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <select
          value={statusFilter}
          onChange={(e) => handleStatusFilter(e.target.value as LotStatus | '')}
          aria-label="تصفية حسب الحالة"
          className={warmSelectClass}
        >
          {LOT_STATUS_OPTIONS.map((option) => (
            <option key={option.value || 'all'} value={option.value}>{option.label}</option>
          ))}
        </select>
      </section>

      {effectiveError ? (
        /* Error card with retry */
        <section
          role="alert"
          className="flex flex-col items-start justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-xl sm:flex-row sm:items-center dark:border-dark-error dark:bg-dark-error-container/30"
        >
          <div className="flex items-center gap-gutter-md">
            <AlertTriangle className="h-8 w-8 shrink-0 text-light-error dark:text-dark-error" aria-hidden />
            <div className="min-w-0">
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل الدفعات
              </h2>
              <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(effectiveError, { fallback: 'حدث خطأ أثناء جلب الدفعات. يرجى إعادة المحاولة.' })}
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
        <section
          aria-label="جدول الدفعات"
          aria-busy={showSkeleton || undefined}
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          {(!showSkeleton && rows.length === 0) ? null : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1120px] border-collapse" aria-label="جدول الدفعات">
                <caption className="sr-only">جدول الدفعات</caption>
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
                              'whitespace-nowrap px-gutter-md py-gutter-md align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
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
                          {Array.from({ length: columnCount }).map((__, j) => (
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
                                className={cn('px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md', metaClass)}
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
          {!showSkeleton && rows.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
              <Package className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden />
              <h2 className="font-warm-headline text-warm-title-md">لا توجد دفعات مطابقة</h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {hasActiveFilters ? 'لا توجد دفعات تطابق البحث أو الحالة المحددة.' : 'لم تُسجَّل أي دفعات بعد.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-2 min-h-[44px] rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                >
                  عرض كل الدفعات
                </button>
              )}
            </div>
          )}

          {/* Footer: page size + count + pager */}
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex items-center gap-gutter-sm">
              <span id="lots-page-size" className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صفوف لكل صفحة
              </span>
              <select
                aria-labelledby="lots-page-size"
                value={pageSize}
                onChange={(e) => handlePageSizeChange(Number(e.target.value))}
                className="min-h-[36px] rounded-warm border border-light-outline-variant bg-light-surface px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-md">
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                عرض <bdi dir="ltr" className="font-warm-mono font-semibold tabular-nums">{rows.length}</bdi> دفعة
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
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
                    <polyline points="11 17 6 12 11 7" />
                    <polyline points="18 17 13 12 18 7" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={() => setPage(page - 1)}
                  disabled={page === 0}
                  aria-label="الصفحة السابقة"
                  className={warmPagerButton(page === 0)}
                >
                  <ChevronLeft className="h-4 w-4 rtl:scale-x-[-1]" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setPage(page + 1)}
                  disabled={!hasNextPage}
                  aria-label="الصفحة التالية"
                  className={warmPagerButton(!hasNextPage)}
                >
                  <ChevronRight className="h-4 w-4 rtl:scale-x-[-1]" aria-hidden />
                </button>
              </nav>
            </div>
          </footer>
        </section>
      )}

      {/* Create lot dialog */}
      <WarmDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title="إنشاء دفعة جديدة"
        isLoading={createLotMutation.isPending}
        footer={
          <>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={createLotMutation.isPending}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={() => void handleCreate()}
              disabled={createLotMutation.isPending}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 sm:flex-none dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              {createLotMutation.isPending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
              ) : (
                'حفظ الدفعة'
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <TextField
            label="رقم الدفعة"
            value={form.lotNumber}
            onChange={(e) => setForm({ ...form, lotNumber: e.target.value })}
            placeholder="مثال: LOT-2026-001"
            disabled
            title="يُنشأ تلقائياً"
            className={cn(warmInputClass, 'font-warm-mono')}
          />
          <SelectField
            label="المنتج"
            options={productOptions}
            value={form.productId}
            onChange={(e) => setForm({ ...form, productId: e.target.value })}
            placeholder="اختر المنتج"
            triggerClassName={warmTriggerClass}
          />
          <SelectField
            label="المستودع"
            options={warehouseOptions}
            value={form.warehouseId}
            onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}
            placeholder="اختر المستودع"
            triggerClassName={warmTriggerClass}
          />
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField
              label="الكمية"
              type="number"
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              className={cn(warmInputClass, 'font-warm-mono tabular-nums')}
            />
            <TextField
              label="تاريخ الانتهاء"
              type="date"
              value={form.expiryDate}
              onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
              className={cn(warmInputClass, 'font-warm-mono')}
            />
          </div>
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField
              label="تاريخ التصنيع"
              type="date"
              value={form.manufacturingDate}
              onChange={(e) => setForm({ ...form, manufacturingDate: e.target.value })}
              className={cn(warmInputClass, 'font-warm-mono')}
            />
            <TextField
              label="رقم دفعة المورد"
              value={form.supplierLotNumber}
              onChange={(e) => setForm({ ...form, supplierLotNumber: e.target.value })}
              placeholder="مثال: SL-2026-001"
              className={cn(warmInputClass, 'font-warm-mono')}
            />
          </div>
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
            <TextField
              label="الدرجة (Grade)"
              value={form.grade}
              onChange={(e) => setForm({ ...form, grade: e.target.value })}
              placeholder="مثال: A"
              className={warmInputClass}
            />
            <TextField
              label="اللون"
              value={form.color}
              onChange={(e) => setForm({ ...form, color: e.target.value })}
              placeholder="مثال: أزرق"
              className={warmInputClass}
            />
            <TextField
              label="الحجم/المقاس"
              value={form.size}
              onChange={(e) => setForm({ ...form, size: e.target.value })}
              placeholder="مثال: 10x20"
              className={warmInputClass}
            />
          </div>
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField
              label="رقم الحرارة (Heat No.)"
              value={form.heatNumber}
              onChange={(e) => setForm({ ...form, heatNumber: e.target.value })}
              placeholder="مثال: H-12345"
              className={cn(warmInputClass, 'font-warm-mono')}
            />
            <TextField
              label="المنشأ"
              value={form.origin}
              onChange={(e) => setForm({ ...form, origin: e.target.value })}
              placeholder="مثال: Saudi Arabia"
              className={warmInputClass}
            />
          </div>
          <TextField
            label="الصانع"
            value={form.manufacturer}
            onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
            placeholder="مثال: ACME Corp"
            className={warmInputClass}
          />
          {formError && (
            <p role="alert" className="rounded-warm border border-light-error/40 bg-light-error-container/40 px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-error dark:border-dark-error/40 dark:bg-dark-error-container/40 dark:text-dark-error">
              {formError}
            </p>
          )}
        </div>
      </WarmDialog>

      {/* Quarantine confirmation */}
      <WarmConfirmDialog
        open={quarantineLot !== null}
        onOpenChange={(open) => { if (!open) setQuarantineLot(null); }}
        title="حجز الدفعة في الحجر الصحي"
        // A5: the 250-character description used to live entirely in the dialog
        // header. The header keeps the instruction and the consequence, the body
        // carries every datum the old sentence had as a definition list.
        description={quarantineLot
          ? 'سيتم نقل الدفعة إلى الحجر الصحي ولن تكون متاحة للاستخدام حتى فحصها وإخلاؤها. راجع التفاصيل أدناه.'
          : ''}
        confirmLabel="تأكيد الحجر"
        onConfirm={() => void handleQuarantine()}
        isLoading={updateLotMutation.isPending}
      >
        {quarantineLot && (
          <dl className="flex flex-col gap-1.5 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الدفعة</dt>
              <dd className="min-w-0 flex-1 break-words font-warm-mono font-semibold"><bdi dir="ltr">{quarantineLot.lotNumber}</bdi></dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج</dt>
              <dd className="min-w-0 flex-1 break-words">{quarantineLot.productName || quarantineLot.productId}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية</dt>
              <dd><bdi dir="ltr" className="font-warm-mono tabular-nums whitespace-nowrap">{quarantineLot.quantity}{quarantineLot.unitOfMeasure ? ` ${quarantineLot.unitOfMeasure}` : ''}</bdi></dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع</dt>
              <dd className="min-w-0 flex-1 break-words">{warehouseMap[quarantineLot.warehouseId] ?? quarantineLot.warehouseId}</dd>
            </div>
          </dl>
        )}
      </WarmConfirmDialog>
    </div>
  );
}
