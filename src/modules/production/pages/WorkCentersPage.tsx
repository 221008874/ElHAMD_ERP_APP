import { useState, useMemo, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { flexRender, useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { ChevronDown, ChevronUp, Factory, Plus, RefreshCw, Search, TriangleAlert, X } from 'lucide-react';
import { useWorkCenterList, useCreateWorkCenter, useSuggestedWorkCenterCode } from '../hooks/useProduction';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useCurrencySymbol, useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';
import type { WorkCenter } from '../../../types/firebase';

const capacityUnitOptions = [
  { value: 'units/hour', label: 'وحدة/ساعة' },
  { value: 'kg/hour', label: 'كجم/ساعة' },
  { value: 'liters/hour', label: 'لتر/ساعة' },
  { value: 'meters/hour', label: 'متر/ساعة' },
  { value: 'sqm/hour', label: 'متر مربع/ساعة' },
];

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const WORK_CENTER_STATUS_PILL: Record<string, string> = {
  active: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  maintenance: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  breakdown: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  inactive: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

/* ── Warm control classes ─────────────────────────────────────────────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const toolbarControl =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-gutter-md font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';
const toolbarLabel = 'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
/** Colour overrides for the shared form controls (their own behaviour stays). */
const warmField =
  'border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary';
const warmTrigger =
  'border-light-outline-variant bg-light-surface text-light-on-surface focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:ring-dark-primary';
const tableHeadCell =
  'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant';
const tableCell = 'px-gutter-md py-gutter-md align-middle';

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return direction === 'asc'
    ? <ChevronUp className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />
    : <ChevronDown className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />;
}

/**
 * Arabic name for a stored capacity unit.
 *
 * The table used to print the raw stored token (`units/hour`, `kg/hour`, …) while
 * this same file's own create-form dropdown offered the Arabic — so the السعة
 * column read as English inside an Arabic-only page. An unknown unit falls back to
 * the token rather than to nothing: an unmapped value should be visibly
 * unmapped, not silently blank.
 */
function capacityUnitLabel(value: string | undefined): string {
  if (!value) return '—';
  return capacityUnitOptions.find((o) => o.value === value)?.label ?? value;
}

const emptyForm = () => ({
  name: '',
  code: '',
  description: '',
  capacity: '',
  capacityUnit: 'units/hour',
  costPerHour: '',
  overheadRate: '',
  setupTimeMinutes: '',
  efficiency: '',
});

/** A read that never resolves must not spin forever (shared DataTable contract). */
const LOADING_TIMEOUT_MS = 15_000;

export default function WorkCentersPage() {
  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only (same pattern as BomsPage); absent param keeps default.
  // NOTE: the service matches prefix-on-code only, so a ?search= seeded with a
  // display name is prefill-only (lands on the list, does not isolate the row).
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');

  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const fmtCurrency = useFormatCurrency();
  const currencySymbol = useCurrencySymbol();

  // The cursor for the page being shown. Without it the service can only ever
  // return the FIRST `limit` rows, so every page rendered identical rows and
  // work centre #21 was unreachable.
  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useWorkCenterList({
    search: search || undefined,
    limit: pageSize,
    cursor,
  });

  const createMutation = useCreateWorkCenter();
  // The suggested code must come from the whole collection: the loaded list is
  // one page of a search-filtered result, so its highest suffix is not the real
  // maximum and a page-scoped `nextCode` suggests a code that already exists.
  const { data: suggestedCode } = useSuggestedWorkCenterCode();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  // A read that never settles (offline + empty cache) would otherwise spin the
  // skeleton forever. After the timeout the page reports an error it can retry.
  const [stalled, setStalled] = useState(false);
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled && isLoading ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const resetForm = useCallback(() => {
    setForm({ ...emptyForm(), code: suggestedCode ?? '' });
    setFormError('');
  }, [suggestedCode]);

  const handleCreate = async () => {
    if (!form.name || !form.code || !form.capacity || !form.costPerHour) {
      setFormError('الاسم، الكود، السعة، والتكلفة في الساعة مطلوبة');
      return;
    }
    try {
      await createMutation.mutateAsync({
        name: form.name,
        code: form.code,
        description: form.description || undefined,
        capacity: Number(form.capacity),
        capacityUnit: form.capacityUnit,
        costPerHour: Number(form.costPerHour),
        overheadRate: form.overheadRate.trim() === '' ? 0 : Number(form.overheadRate),
        setupTimeMinutes: Number(form.setupTimeMinutes) || 0,
        efficiency: Number(form.efficiency) || 100,
      });
      setFormOpen(false);
      resetForm();
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء مركز العمل' }));
    }
  };

  useEffect(() => {
    if (formOpen && suggestedCode) {
      setForm((prev) => (prev.code ? prev : { ...prev, code: suggestedCode }));
    }
  }, [formOpen, suggestedCode]);

  const columns = useMemo<ColumnDef<WorkCenter>[]>(() => [
    { accessorKey: 'code', header: 'الكود', cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono">{row.original.code}</bdi> },
    { accessorKey: 'name', header: 'الاسم' },
    {
      accessorKey: 'capacity', header: 'السعة',
      cell: ({ row }) => (
        <span className="inline-flex items-baseline gap-1">
          <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtNum(row.original.capacity)}</bdi>
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{capacityUnitLabel(row.original.capacityUnit)}</span>
        </span>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'costPerHour', header: 'التكلفة/ساعة',
      cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtCurrency(row.original.costPerHour)}</bdi>,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'overheadRate', header: 'النفقات العامة/ساعة',
      cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtCurrency(row.original.overheadRate ?? 0)}</bdi>,
      // E2: third financial column — the first two (cost + capacity) and the
      // status badge are the identity/status set that must stay visible.
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'efficiency', header: 'الكفاءة',
      cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtNum(row.original.efficiency || 100)}%</bdi>,
      meta: { className: 'hidden md:table-cell text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'status', header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.status} className={WORK_CENTER_STATUS_PILL[row.original.status] ?? ''} />,
    },
  ], [fmtCurrency]);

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

  const pageCount = listData?.hasMore ? page + 2 : page + 1;
  const rows = table.getRowModel().rows;
  const rowCount = rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">مراكز العمل</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تعريف خطوط الإنتاج والآلات وسعاتها التشغيلية ومعدلات التكلفة والكفاءة
          </p>
        </div>
        {canWrite && (
          <button type="button" onClick={() => { resetForm(); setFormOpen(true); }} className={headerPrimary}>
            <Plus className="h-5 w-5" aria-hidden="true" />
            إضافة مركز عمل
          </button>
        )}
      </header>

      {/* Search */}
      <section
        aria-label="بحث مراكز العمل"
        className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
      >
        <div className="flex max-w-md flex-col gap-1">
          <label htmlFor="wc-search" className={toolbarLabel}>بحث</label>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <input
              id="wc-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث بالكود أو اسم مركز العمل..."
              className={cn(toolbarControl, 'ps-10 pe-gutter-md [&::-webkit-search-cancel-button]:appearance-none')}
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل مراكز العمل"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : effectiveError ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <TriangleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">تعذّر تحميل مراكز العمل</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </section>
      ) : rows.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <Factory className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا توجد مراكز عمل مطابقة</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {search
              ? 'جرّب تغيير عبارة البحث.'
              : 'لا توجد مراكز عمل بعد. أضف مركز عمل لبدء تعريف السعات والتكاليف.'}
          </p>
          <div className="mt-gutter-xs flex flex-wrap items-center justify-center gap-gutter-sm">
            {search && (
              <button type="button" onClick={() => handleSearch('')} className={headerButton}>
                إعادة تعيين البحث
              </button>
            )}
            {canWrite && (
              <button type="button" onClick={() => { resetForm(); setFormOpen(true); }} className={headerPrimary}>
                <Plus className="h-5 w-5" aria-hidden="true" />
                إضافة مركز عمل
              </button>
            )}
          </div>
        </section>
      ) : (
        <section
          aria-label="جدول مراكز العمل"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-start" aria-label="جدول مراكز العمل">
              <caption className="sr-only">جدول مراكز العمل</caption>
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
                          className={cn(tableHeadCell, metaClass)}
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
                    className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      return (
                        <td key={cell.id} className={cn(tableCell, metaClass)}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <span>
              عرض <bdi dir="ltr" className="font-warm-mono tabular-nums">{rowCount}</bdi> مركز عمل في هذه الصفحة
            </span>
            <span>
              الصفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi> من <bdi dir="ltr" className="font-warm-mono">{pageCount}</bdi>
            </span>
          </footer>
        </section>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(n) => {
          setPageSize(n);
          setPage(0);
          // A different page size invalidates every stored cursor: they point
          // into the old page boundaries and would silently skip or repeat rows.
          setPageCursors({});
        }}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title="إنشاء مركز عمل"
        onSave={handleCreate}
        isLoading={createMutation.isPending}
        size="lg"
      >
        <TextField label="الاسم" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: آلة CNC 01" className={warmField} />
        <TextField label="الكود" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="مثال: WC-CNC-01" disabled title="يُنشأ تلقائياً" className={warmField} />
        <TextField label="الوصف" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="وصف اختياري" className={warmField} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="السعة" type="number" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} placeholder="100" className={warmField} />
          <SelectField label="وحدة السعة" options={capacityUnitOptions} value={form.capacityUnit} onChange={(e) => setForm({ ...form, capacityUnit: e.target.value })} triggerClassName={warmTrigger} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label={`التكلفة في الساعة (${currencySymbol})`} type="number" step="any" value={form.costPerHour} onChange={(e) => setForm({ ...form, costPerHour: e.target.value })} placeholder="50.00" className={warmField} />
          <TextField label={`النفقات العامة في الساعة (${currencySymbol})`} type="number" step="any" value={form.overheadRate} onChange={(e) => setForm({ ...form, overheadRate: e.target.value })} placeholder="0.00" className={warmField} />
          <TextField label="وقت الإعداد (دقيقة)" type="number" step="any" value={form.setupTimeMinutes} onChange={(e) => setForm({ ...form, setupTimeMinutes: e.target.value })} placeholder="15" className={warmField} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label="الكفاءة (%)" type="number" step="any" value={form.efficiency} onChange={(e) => setForm({ ...form, efficiency: e.target.value })} placeholder="100" className={warmField} />
        </div>
        {formError && <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{formError}</p>}
      </FormDialog>
    </div>
  );
}
