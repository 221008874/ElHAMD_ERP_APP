import { useMemo, useState, useEffect, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useReactTable, getCoreRowModel, getSortedRowModel, flexRender, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { statusLabelAr } from '../../../components/data-display/statusLabelsAr';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { toDateSafe } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';
import {
  useStocktakeList,
  useCreateStocktake,
  useFreezeStocktake,
  useRecordStocktakeCounts,
  useApproveStocktake,
  useCancelStocktake,
} from '../hooks/useInventory';
import type { Stocktake, StocktakeStatus } from '../../../types/firebase/stocktakes';
import { stocktakeCreateSchema, type StocktakeCreateData } from '../../../schemas/stocktakeRoleRequisitionSchema';

// Filter labels read from the SHARED map so this screen cannot drift from the
// badges. `counted`/`approved` used to read 'مُحصى'/'معتمد' here and
// 'تم الجرد'/'موافق عليه' on every other screen, for the same value.
const statusFilterOptions: Array<{ value: StocktakeStatus | ''; label: string }> = [
  { value: '', label: 'جميع الحالات' },
  { value: 'draft', label: statusLabelAr('draft') },
  { value: 'frozen', label: statusLabelAr('frozen') },
  { value: 'counted', label: statusLabelAr('counted') },
  { value: 'approved', label: statusLabelAr('approved') },
  { value: 'cancelled', label: statusLabelAr('cancelled') },
];

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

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

function FactCheckIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M8 2v4" />
      <path d="M16 2v4" />
      <path d="m8.5 13.5 2 2 4-4" />
    </svg>
  );
}

function ShieldIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function CloudOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m2 2 20 20" />
      <path d="M5.78 5.78A7 7 0 0 0 9 19h8a5 5 0 0 0 4.24-2.36" />
      <path d="M18 14a5 5 0 0 0-3.5-4.77" />
    </svg>
  );
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg {...iconProps} className="ms-1 h-3.5 w-3.5">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

/** Status pill: warm colour + the shared Arabic label (never colour alone). */
function StocktakeStatusPill({ status }: { status: StocktakeStatus }) {
  const styles: Record<StocktakeStatus, string> = {
    draft: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
    frozen: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
    counted: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
    approved: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
    cancelled: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  };
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm', styles[status])}>
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
      {statusLabelAr(status)}
    </span>
  );
}

/** Row action buttons: same states as before, warm presentation. */
function warmAction(variant: 'primary' | 'secondary' | 'success' | 'danger'): string {
  const base =
    'inline-flex min-h-[36px] items-center justify-center whitespace-nowrap rounded-warm px-3 font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-40 dark:focus-visible:ring-dark-primary';
  switch (variant) {
    case 'primary':
      return cn(base, 'bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container');
    case 'success':
      return cn(base, 'bg-light-secondary text-light-on-secondary hover:bg-light-secondary/90 dark:bg-dark-secondary dark:text-dark-on-secondary');
    case 'danger':
      return cn(base, 'border border-light-error/40 text-light-error hover:bg-light-error-container/40 dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/40');
    default:
      return cn(base, 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container');
  }
}

const takeColumnHelper = createColumnHelper<Stocktake>();

function fmtDate(ts: { toDate(): Date } | undefined): string {
  const d = toDateSafe(ts);
  return d ? d.toLocaleDateString('ar-EG') : '-';
}

function varianceColor(v: number): string {
  if (v > 0) return 'text-light-success dark:text-dark-success';
  if (v < 0) return 'text-light-error dark:text-dark-error';
  return 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
}

export default function StocktakesPage() {
const { hasPermission, firebaseUser } = useAuthStore();
const canWrite = hasPermission('inventory:write');
// Approving a count posts the inventory-value journal entry, so it needs the
// accounting permissions on top of inventory:write (enforced by the service).
const canApprove = canWrite && hasPermission('accounting:write') && hasPermission('accounting:post');
// Separation of duties, mirrored from InventoryService.approveStocktake:
// a stocktake cannot be approved by the user who created it. Surfacing it on
// the button means the (expected) rejection is not discovered by clicking and
// waiting for a list that never changes.
const currentUserId = firebaseUser?.uid ?? null;
const isOwnStocktake = (t: Stocktake) =>
  Boolean(currentUserId) && Boolean(t.createdBy) && t.createdBy === currentUserId;
  const warehousesMap = useWarehousesMap();

  const [statusFilter, setStatusFilter] = useState<StocktakeStatus | ''>('');
  // `error` was discarded, so a REJECTED list read (permission denial, index)
  // rendered DataTable's empty branch: the screen announced "there are no
  // stocktake sessions yet" for a query that never returned. Every sibling
  // inventory page passes its error through; this one now does too.
  const { data: listData, isLoading, error, refetch } = useStocktakeList(statusFilter ? { status: statusFilter } : {});
  const takes = listData?.data ?? [];

  const createTake = useCreateStocktake();
  const freezeTake = useFreezeStocktake();
  const recordCounts = useRecordStocktakeCounts();
  const approveTake = useApproveStocktake();
  const cancelTake = useCancelStocktake();

  const [createOpen, setCreateOpen] = useState(false);
  const form = useForm<StocktakeCreateData>({
    resolver: zodResolver(stocktakeCreateSchema),
    defaultValues: { warehouseId: '', notes: '' },
  });
  const [createError, setCreateError] = useState<string | null>(null);
  const defaultWarehouseId = useDefaultWarehouseId();

  // Prefill the configured default warehouse (General Settings) on every open.
  const openCreate = useCallback(() => {
    form.reset({ warehouseId: defaultWarehouseId ?? '', notes: '' });
    setCreateError(null);
    setCreateOpen(true);
  }, [form, defaultWarehouseId, setCreateOpen]);

  const [countTarget, setCountTarget] = useState<Stocktake | null>(null);
  const [countInputs, setCountInputs] = useState<Record<string, string>>({});
  const [countError, setCountError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Stocktake | null>(null);
  const [approveTarget, setApproveTarget] = useState<Stocktake | null>(null);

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
  const effectiveError = error ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const warehouseOptions = useMemo(
    () => [...warehousesMap.entries()].map(([id, w]) => ({ value: id, label: w.code ? `${w.name} (${w.code})` : w.name })),
    [warehousesMap],
  );

  const handleCreate = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const { warehouseId, notes } = form.getValues();
    setCreateError(null);
    createTake.mutate(
      { data: { warehouseId, notes: notes.trim() || undefined } },
      { onSuccess: () => { setCreateOpen(false); form.reset({ warehouseId: '', notes: '' }); } },
    );
  }, [form, createTake, setCreateOpen]);

  const openCount = (take: Stocktake) => {
    setCountTarget(take);
    setCountError(null);
    const seeded: Record<string, string> = {};
    for (const line of take.lines) {
      seeded[line.productId] = line.countedQty !== undefined ? String(line.countedQty) : '';
    }
    setCountInputs(seeded);
  };

  /**
   * The service requires EVERY line to carry a count before the stocktake can
   * become 'counted' (InventoryService.recordStocktakeCounts), so a partial
   * submission can never succeed. Previously the payload silently dropped blank
   * lines, the button's own label counted fewer lines than the payload would
   * send, and the failure came back as a permission-style rejection. Now the
   * form refuses to submit until every line holds a finite, non-negative count —
   * which is what the service is going to require anyway.
   */
  const handleSubmitCounts = () => {
    if (!countTarget) return;
    const invalid = countTarget.lines.filter((l) => {
      const raw = (countInputs[l.productId] ?? '').trim();
      if (raw === '') return true;
      const n = Number(raw);
      return !Number.isFinite(n) || n < 0;
    });
    if (invalid.length > 0) {
      const total = countTarget.lines.length;
      setCountError(
        invalid.length === total
          ? 'أدخل الكمية الفعلية لكل الأصناف قبل الحفظ.'
          : `لم يكتمل العدّ: ${invalid.length} من ${total} بند بلا كمية صحيحة. العدّ الجزئي لا يُقبل.`,
      );
      return;
    }
    setCountError(null);
    const counts = countTarget.lines.map((l) => ({
      productId: l.productId,
      countedQty: Number(countInputs[l.productId]),
    }));
    recordCounts.mutate(
      { id: countTarget.id, counts },
      { onSuccess: () => { setCountTarget(null); setCountInputs({}); setCountError(null); } },
    );
  };

  const countSummary = useMemo(() => {
    if (!countTarget) return null;
    let lines = 0;
    let variance = 0;
    for (const line of countTarget.lines) {
      const raw = countInputs[line.productId] ?? '';
      if (raw === '') continue;
      const counted = Number(raw);
      if (!Number.isFinite(counted) || counted < 0) continue;
      lines += 1;
      variance += counted - line.frozenQty;
    }
    // The total is carried alongside so the button can state progress against
    // the WHOLE scope; a bare entered-count reads as "this is enough".
    return { lines, variance, total: countTarget.lines.length };
  }, [countTarget, countInputs]);

  const columns = useMemo(
    () => [
      takeColumnHelper.accessor('takeNumber', {
        header: 'رقم الجرد',
        cell: (info) => <bdi dir="ltr" className="whitespace-nowrap font-warm-mono font-semibold text-light-primary dark:text-dark-primary">{info.getValue()}</bdi>,
      }),
      takeColumnHelper.accessor((t) => warehousesMap.get(t.warehouseId)?.name ?? t.warehouseId, {
        id: 'warehouse',
        header: 'المستودع',
        meta: { className: 'whitespace-nowrap' },
      }),
      takeColumnHelper.accessor((t) => t.lines.length, {
        id: 'lines',
        header: 'الأصناف',
        // D21: count columns are figures, not prose.
        meta: { className: 'text-end tabular-nums whitespace-nowrap' },
        cell: (info) => <bdi dir="ltr" className="font-warm-mono">{info.row.original.lines.length}</bdi>,
      }),
      takeColumnHelper.accessor((t) => t.lines.filter((l) => (l.variance ?? 0) !== 0).length, {
        id: 'varianceLines',
        header: 'فروقات',
        meta: { className: 'text-end tabular-nums whitespace-nowrap' },
        cell: (info) => {
          const n = info.row.original.lines.filter((l) => (l.variance ?? 0) !== 0).length;
          return n > 0
            ? <bdi dir="ltr" className="font-warm-mono font-semibold text-light-warning dark:text-dark-warning">{n}</bdi>
            : <bdi dir="ltr" className="font-warm-mono">0</bdi>;
        },
      }),
      takeColumnHelper.accessor('status', {
        header: 'الحالة',
        // The SHARED label map is keyed by the English enum. Feeding it the
        // Arabic label resolved to nothing, so every row fell back to the grey
        // `inactive` variant: 'معتمد' and 'ملغي' looked identical.
        cell: (info) => <StocktakeStatusPill status={info.row.original.status} />,
      }),
      takeColumnHelper.accessor((t) => toDateSafe(t.createdAt)?.getTime() ?? 0, {
        id: 'createdAt',
        header: 'أُنشئ',
        meta: { className: 'whitespace-nowrap tabular-nums' },
        cell: (info) => <span className="whitespace-nowrap tabular-nums">{fmtDate(info.row.original.createdAt)}</span>,
      }),
      takeColumnHelper.display({
        id: 'actions',
        header: 'إجراءات',
        cell: (info) => {
          const t = info.row.original;
          if (!canWrite) return null;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              {t.status === 'draft' && (
                <>
                  <button
                    onClick={() => freezeTake.mutate(t.id)}
                    disabled={freezeTake.isPending}
                    className={warmAction('primary')}
                  >
                    تجميد
                  </button>
                  <button
                    onClick={() => setCancelTarget(t)}
                    disabled={cancelTake.isPending}
                    className={warmAction('danger')}
                  >
                    إلغاء
                  </button>
                </>
              )}
              {t.status === 'frozen' && (
                <>
                  <button onClick={() => openCount(t)} className={warmAction('primary')}>
                    تسجيل عدّ
                  </button>
                  {/* Cancelling a frozen take is allowed by the service and
                      shown in the design; it only ever runs through the same
                      confirm dialog as the draft case. */}
                  <button
                    onClick={() => setCancelTarget(t)}
                    disabled={cancelTake.isPending}
                    className={warmAction('danger')}
                  >
                    إلغاء
                  </button>
                </>
              )}
              {t.status === 'counted' && (
                <>
                  <button
                    onClick={() => setApproveTarget(t)}
                    disabled={approveTake.isPending || isOwnStocktake(t) || !canApprove}
                    title={
                      isOwnStocktake(t)
                        ? 'لا يمكنك اعتماد جرد أنشأته بنفسك — اطلب من مستخدم آخر اعتماده'
                        : !canApprove
                          ? 'اعتماد الجرد يحتاج صلاحيات المحاسبة (كتابة وترحيل القيود) لأنه يرحّل تسوية قيمة المخزون'
                          : 'اعتماد الجرد'
                    }
                    className={warmAction('success')}
                  >
                    اعتماد
                  </button>
                  {/* Counts are frozen-only by domain rule; editing a 'counted'
                      take can never succeed, so the button is shown as blocked
                      WITH the reason (and the recovery path) instead of failing
                      on click. */}
                  <button
                    type="button"
                    disabled
                    title="لا يمكن تعديل العدّ بعد اكتماله — لإعادة العدّ ألغِ الجلسة وأنشئ جرداً جديداً."
                    className={cn(warmAction('secondary'), 'cursor-not-allowed opacity-50')}
                  >
                    تعديل العد
                  </button>
                  <button
                    onClick={() => setCancelTarget(t)}
                    disabled={cancelTake.isPending}
                    className={warmAction('danger')}
                  >
                    إلغاء
                  </button>
                </>
              )}
              {t.status === 'approved' && <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">مقفل</span>}
            </div>
          );
        },
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canWrite, canApprove, warehousesMap, freezeTake.isPending, approveTake.isPending, cancelTake.isPending, currentUserId],
  );

  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data: takes,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;
  const columnCount = table.getAllLeafColumns().length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الجرد الفعلي
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة جلسات الجرد الدوري من التجميد وتسجيل العدّ الفعلي وحتى الاعتماد والإقفال
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <FactCheckIcon className="h-[18px] w-[18px]" />
            جرد جديد
          </button>
        )}
      </header>

      {/* Status filter toolbar */}
      <section
        aria-label="تصفية جلسات الجرد"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <label htmlFor="stocktake-status-filter" className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
            الحالة:
          </label>
          <select
            id="stocktake-status-filter"
            aria-label="تصفية بالحالة"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StocktakeStatus | '')}
            className="min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
          >
            {statusFilterOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <ShieldIcon className="h-[18px] w-[18px] shrink-0" />
          <span>قاعدة الرقابة: يُمنع منشئ الجلسة من اعتمادها</span>
        </div>
      </section>

      {/* Sessions table */}
      <section
        aria-label="جلسات الجرد الفعلي"
        className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        {effectiveError ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-gutter-md border-b border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
          >
            <CloudOffIcon className="h-10 w-10 text-light-error dark:text-dark-error" />
            <div>
              <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                تعذّر تحميل جلسات الجرد
              </h2>
              <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {effectiveError instanceof Error ? effectiveError.message : String(effectiveError)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refetch()}
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 dark:bg-dark-error dark:text-dark-on-error"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-start" aria-label="قائمة الجرد">
              <caption className="sr-only">قائمة الجرد</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
                      const content = (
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
                              {content}
                            </button>
                          ) : content}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {isLoading && !stalled ? (
                  Array.from({ length: 4 }).map((_, rowIndex) => (
                    <tr key={`skeleton-${rowIndex}`} aria-hidden="true">
                      {Array.from({ length: columnCount }).map((__, cellIndex) => (
                        <td key={`skeleton-${rowIndex}-${cellIndex}`} className="px-gutter-md py-gutter-md">
                          <span className="block h-4 w-full max-w-[140px] animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="px-gutter-md py-section text-center font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      لا توجد جلسات جرد بعد — ابدأ بجرد جديد.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.id} className="group transition-colors hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/50">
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
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            عرض <bdi dir="ltr" className="font-warm-mono font-semibold">{rows.length}</bdi> جلسات
          </span>
        </div>
      </section>

      {/* Create dialog */}
      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="إنشاء جلسة جرد جديدة"
        description="يُنشأ الجرد بكل الأصناف ذات الرصيد في المستودع المحدد. تُثبَّت الكميات عند التجميد."
        isLoading={createTake.isPending}
        onSave={handleCreate}
        saveLabel="إنشاء كمسودة"
        error={createError}
      >
        <div className="space-y-3">
          <SelectField
            label="المستودع"
            {...form.register('warehouseId')}
            options={[{ value: '', label: 'اختر مستودعاً…' }, ...warehouseOptions]}
          />
          {form.formState.errors.warehouseId && (
            <p className="text-xs text-light-error dark:text-dark-error mt-1">{form.formState.errors.warehouseId.message}</p>
          )}
          <TextAreaField
            label="ملاحظات الجرد"
            rows={3}
            {...form.register('notes')}
            placeholder="سبب الجرد / نطاق خاص…"
          />
        </div>
      </FormDialog>

      {/* Count dialog */}
      <FormDialog
        open={!!countTarget}
        onOpenChange={(open) => { if (!open) { setCountTarget(null); setCountInputs({}); setCountError(null); } }}
        title={`تسجيل العدّ — ${countTarget?.takeNumber ?? ''}`}
        description={countTarget ? `${countTarget.takeNumber} — ${warehousesMap.get(countTarget.warehouseId)?.name ?? countTarget.warehouseId}` : undefined}
        isLoading={recordCounts.isPending}
        onSave={handleSubmitCounts}
        saveLabel={countSummary ? `حفظ (${countSummary.lines}/${countSummary.total} بند)` : 'حفظ'}
        error={countError}
        size="lg"
      >
        {/* Live completion counter + running variance */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <span className="rounded-full bg-light-info-container px-3 py-1 font-warm-label text-warm-label-sm text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container">
            تم عدّ <bdi dir="ltr">{countSummary?.lines ?? 0}</bdi> من <bdi dir="ltr">{countSummary?.total ?? 0}</bdi> أصناف
          </span>
          {countSummary && countSummary.lines > 0 && (
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              صافي الفرق{' '}
              <bdi dir="ltr" className={cn('font-warm-mono tabular-nums', varianceColor(countSummary.variance))}>
                {countSummary.variance > 0 ? '+' : ''}{countSummary.variance}
              </bdi>
              {countSummary.lines < countSummary.total && (
                <span className="text-light-warning dark:text-dark-warning"> — يلزم إكمال {countSummary.total - countSummary.lines} بند</span>
              )}
            </span>
          )}
        </div>

        {/* Lines: a grid that scrolls nothing (one column on phones, table-like
            from `sm`), so the product name never collapses beside fixed-width
            controls (B36). */}
        <div className="overflow-hidden rounded-warm-md border border-light-outline-variant dark:border-dark-outline-variant">
          <div className="hidden border-b border-light-outline-variant bg-light-surface-container px-gutter-md py-gutter-sm font-warm-label text-warm-label-sm text-light-on-surface-variant sm:grid sm:grid-cols-[minmax(0,1fr)_80px_112px_88px] sm:items-center sm:gap-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
            <span>الصنف</span>
            <span>الرصيد المجمد</span>
            <span>الكمية الفعلية</span>
            <span>الفرق</span>
          </div>
          <div className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
            {(countTarget?.lines ?? []).map((line) => {
              const v = countInputs[line.productId] ?? '';
              const counted = Number(v);
              const showVar = v !== '' && Number.isFinite(counted) && counted >= 0;
              const diff = counted - line.frozenQty;
              const lineName = line.productName ?? line.productId;
              return (
                <div key={line.productId} className="grid grid-cols-1 gap-2 px-gutter-md py-gutter-sm sm:grid-cols-[minmax(0,1fr)_80px_112px_88px] sm:items-center sm:gap-gutter-sm">
                  <div className="min-w-0">
                    {/* D5: `truncate` is always paired with a `title`, or a long
                        product name is permanently unreadable. */}
                    <p className="truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface" title={lineName}>{lineName}</p>
                    {line.productCode && (
                      <p className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        <bdi dir="ltr">{line.productCode}</bdi>
                      </p>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant sm:hidden dark:text-dark-on-surface-variant">الرصيد المجمد</span>
                    <bdi dir="ltr" className="font-warm-mono tabular-nums">{line.frozenQty}</bdi>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant sm:hidden dark:text-dark-on-surface-variant">الكمية الفعلية</span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      aria-label={`العدّ الفعلي لـ ${lineName}`}
                      value={v}
                      onChange={(e) => {
                        setCountInputs((prev) => ({ ...prev, [line.productId]: e.target.value }));
                        if (countError) setCountError(null);
                      }}
                      className="h-10 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-mono text-warm-mono-md tabular-nums text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary sm:w-[112px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                  </div>
                  {/* C3: the `+` sign is INSIDE the `dir="ltr"` isolate with the
                      digits. Written before the number inside this RTL dialog it
                      was placed on the wrong side, so a −3 shortfall read as +3. */}
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant sm:hidden dark:text-dark-on-surface-variant">الفرق</span>
                    <span className={cn('text-end font-warm-mono text-warm-mono-md font-semibold tabular-nums', showVar ? varianceColor(diff) : 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}>
                      {showVar ? <bdi dir="ltr" className="whitespace-nowrap">{diff > 0 ? '+' : ''}{diff}</bdi> : '—'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          لا يُحفظ العدّ قبل إدخال الكمية الفعلية لجميع الأصناف.
        </p>
      </FormDialog>

      {/* Cancel confirm */}
      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء الجرد"
        description={cancelTarget ? `إلغاء جلسة الجرد ${cancelTarget.takeNumber}؟ سيتم فك تجميد الأرصدة ولن يتم ترحيل أي فروقات. لا يمكن التراجع.` : ''}
        onConfirm={() => {
          if (!cancelTarget) return;
          const target = cancelTarget;
          // Close only on SUCCESS. The previous version closed the dialog on the
          // same tick it fired the mutation, so `isLoading` could never render,
          // and a rejection left the row unchanged with the dialog already gone
          // and the toast not naming which stocktake failed.
          cancelTake
            .mutateAsync(target.id)
            .then(() => setCancelTarget(null))
            .catch(() => { /* reason already surfaced by the hook; keep the dialog for retry */ });
        }}
        confirmLabel="إلغاء الجرد"
        variant="destructive"
        isLoading={cancelTake.isPending}
      />

      {/* Approve confirm: approving posts the variances as stock adjustments,
          which is as irreversible as cancelling - it must not fire on a bare click. */}
      <ConfirmDialog
        open={!!approveTarget}
        onOpenChange={(open) => { if (!open) setApproveTarget(null); }}
        title="اعتماد الجرد"
        description={approveTarget ? `اعتماد جلسة الجرد ${approveTarget.takeNumber}؟ سيتم ترحيل فروقات الكميات كتسويات مخزنية ولا يمكن التراجع.` : ''}
        onConfirm={() => {
          if (!approveTarget) return;
          const target = approveTarget;
          approveTake
            .mutateAsync(target.id)
            .then(() => setApproveTarget(null))
            .catch(() => { /* reason already surfaced by the hook; keep the dialog for retry */ });
        }}
        confirmLabel="اعتماد وترحيل الفروقات"
        isLoading={approveTake.isPending}
      />
    </div>
  );
}
