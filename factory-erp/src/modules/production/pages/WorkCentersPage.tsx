import { useState, useMemo, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useWorkCenterList, useCreateWorkCenter, useSuggestedWorkCenterCode } from '../hooks/useProduction';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useCurrencySymbol, useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { fmtNum } from '../../../lib/arLocale';
import type { WorkCenter } from '../../../types/firebase';
import { toUserMessage } from '../../../lib/errorMessages';

const capacityUnitOptions = [
  { value: 'units/hour', label: 'وحدة/ساعة' },
  { value: 'kg/hour', label: 'كجم/ساعة' },
  { value: 'liters/hour', label: 'لتر/ساعة' },
  { value: 'meters/hour', label: 'متر/ساعة' },
  { value: 'sqm/hour', label: 'متر مربع/ساعة' },
];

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

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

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

  const resetForm = useCallback(() => {
    setForm({ ...emptyForm(), code: suggestedCode ?? '' });
    setFormError('');
  }, [suggestedCode]);

  useEffect(() => {
    if (formOpen && suggestedCode) {
      setForm((prev) => (prev.code ? prev : { ...prev, code: suggestedCode }));
    }
  }, [formOpen, suggestedCode]);

  const columns = useMemo<ColumnDef<WorkCenter>[]>(() => [
    { accessorKey: 'code', header: 'الكود', cell: ({ row }) => <bdi dir="ltr">{row.original.code}</bdi> },
    { accessorKey: 'name', header: 'الاسم' },
    {
      accessorKey: 'capacity', header: 'السعة',
      cell: ({ row }) => (
        <span className="inline-flex items-baseline gap-1">
          <bdi dir="ltr">{fmtNum(row.original.capacity)}</bdi>
          <span className="text-xs text-muted-foreground">{capacityUnitLabel(row.original.capacityUnit)}</span>
        </span>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'costPerHour', header: 'التكلفة/ساعة',
      cell: ({ row }) => <bdi dir="ltr">{fmtCurrency(row.original.costPerHour)}</bdi>,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'overheadRate', header: 'النفقات العامة/ساعة',
      cell: ({ row }) => <bdi dir="ltr">{fmtCurrency(row.original.overheadRate ?? 0)}</bdi>,
      // E2: third financial column — the first two (cost + capacity) and the
      // status badge are the identity/status set that must stay visible.
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    },
    {
      accessorKey: 'efficiency', header: 'الكفاءة',
      cell: ({ row }) => <bdi dir="ltr">{fmtNum(row.original.efficiency || 100)}%</bdi>,
      meta: { className: 'hidden md:table-cell text-end tabular-nums whitespace-nowrap' },
    },
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <StatusBadge status={row.original.status} /> },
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

  return (
    <EntityPageLayout
      title="مراكز العمل"
      description="إدارة مراكز العمل والسعات الإنتاجية"
      actions={canWrite ? (
        <button onClick={() => { resetForm(); setFormOpen(true); }} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          إضافة مركز عمل
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في مراكز العمل..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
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
        <TextField label="الاسم" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: آلة CNC 01" />
        <TextField label="الكود" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="مثال: WC-CNC-01" disabled title="يُنشأ تلقائياً" />
        <TextField label="الوصف" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="وصف اختياري" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="السعة" type="number" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} placeholder="100" />
          <SelectField label="وحدة السعة" options={capacityUnitOptions} value={form.capacityUnit} onChange={(e) => setForm({ ...form, capacityUnit: e.target.value })} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label={`التكلفة في الساعة (${currencySymbol})`} type="number" step="any" value={form.costPerHour} onChange={(e) => setForm({ ...form, costPerHour: e.target.value })} placeholder="50.00" />
          <TextField label={`النفقات العامة في الساعة (${currencySymbol})`} type="number" step="any" value={form.overheadRate} onChange={(e) => setForm({ ...form, overheadRate: e.target.value })} placeholder="0.00" />
          <TextField label="وقت الإعداد (دقيقة)" type="number" step="any" value={form.setupTimeMinutes} onChange={(e) => setForm({ ...form, setupTimeMinutes: e.target.value })} placeholder="15" />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label="الكفاءة (%)" type="number" step="any" value={form.efficiency} onChange={(e) => setForm({ ...form, efficiency: e.target.value })} placeholder="100" />
        </div>
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>
    </EntityPageLayout>
  );
}
