import { useState, useMemo, useEffect, useCallback } from 'react';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useSerialNumberList, useCreateSerialNumber, useLotList } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { nextCode } from '../../../lib/codeGenerator';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { productOption, warehouseOption, lotOption } from '../../../lib/selectLabels';
import type { SerialNumber } from '../../../types/firebase';
import { format } from 'date-fns';

export default function SerialNumbersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    serialNumber: '',
    productId: '',
    warehouseId: '',
    lotNumber: '',
  });
  const [formError, setFormError] = useState('');

  const pageSize = 20;
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useSerialNumberList({
    search: search || undefined,
    limit: pageSize,
    startAfterId: page > 0 ? (pageCursors[page - 1] as string) : undefined,
  });

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const { data: lotsData } = useLotList({ limit: 500 });
  const defaultWarehouseId = useDefaultWarehouseId();

  const createSerialMutation = useCreateSerialNumber();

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
    if (!form.serialNumber || !form.productId || !form.warehouseId) {
      setFormError('الرقم التسلسلي والمنتج والمستودع مطلوبون');
      return;
    }
    try {
      await createSerialMutation.mutateAsync({
        serialNumber: form.serialNumber,
        productId: form.productId,
        warehouseId: form.warehouseId,
        lotNumber: form.lotNumber || undefined,
      });
      setFormOpen(false);
      setForm({ serialNumber: '', productId: '', warehouseId: '', lotNumber: '' });
      setFormError('');
    } catch {
      setFormError('فشل في إنشاء الرقم التسلسلي');
    }
  };

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const lotOptions = useMemo(() => (lotsData?.data ?? []).map((l) => lotOption({ lotNumber: l.lotNumber, availableQuantity: l.availableQuantity, unitOfMeasure: l.unitOfMeasure }, l.productName ?? '', l.lotNumber)), [lotsData]);

  const warehouseMap = useMemo(() => {
    const map: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { map[w.id] = w.name; });
    return map;
  }, [warehousesData]);

  // Nine columns with no column hidden at any breakpoint (audit E2/E12). Kept
  // always-visible: الرقم التسلسلي (identity), الحالة and الجودة. Everything
  // else is dropped below the breakpoint via `meta.className`, which `DataTable`
  // applies to both the `th` and the `td`.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;

  const columns = useMemo<ColumnDef<SerialNumber>[]>(() => [
    { accessorKey: 'serialNumber', header: 'الرقم التسلسلي', enableSorting: true },
    { accessorKey: 'productName', header: 'المنتج', enableSorting: true, cell: ({ row }) => row.original.productName || row.original.productId },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? row.original.warehouseId,
    },
    {
      id: 'bin',
      header: 'الموقع',
      enableSorting: true,
      meta: { className: SECONDARY },
      cell: ({ row }) => [row.original.locationZone, row.original.locationBin].filter(Boolean).join(' / ') || '-',
    },
    { accessorKey: 'lotNumber', header: 'الدفعة', enableSorting: true, meta: { className: SECONDARY_MD }, cell: ({ row }) => row.original.lotNumber || '-' },
    { accessorKey: 'status', header: 'الحالة', enableSorting: true, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    { accessorKey: 'qualityStatus', header: 'الجودة', enableSorting: true, meta: { className: SECONDARY_MD }, cell: ({ row }) => <StatusBadge status={row.original.qualityStatus} /> },
    {
      accessorKey: 'lastScannedAt', header: 'آخر مسح', enableSorting: true,
      meta: { className: 'whitespace-nowrap tabular-nums' },
      cell: ({ row }) => {
        const d = row.original.lastScannedAt;
        // C13: `dd/MM/yyyy HH:mm` is a fixed-width Latin figure pair. Rendered in
        // an RTL cell with no `whitespace-nowrap` it broke between the date and
        // the time on every single row, doubling the row height of the table.
        return d ? <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{format(new Date(d), 'dd/MM/yyyy HH:mm')}</bdi> : 'لم يتم';
      },
    },
  ], [warehouseMap]);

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
      title="إدارة الأرقام التسلسلية"
      description="تتبع العناصر الفردية بالأرقام التسلسلية"
      actions={canWrite ? (
        <button onClick={() => {
          if (isLoading || !listData) return;
          const autoSn = nextCode((listData?.data ?? []).map((s) => s.serialNumber), { prefix: 'SN' });
          setForm({ serialNumber: autoSn, productId: '', warehouseId: defaultWarehouseId ?? '', lotNumber: '' });
          setFormError('');
          setFormOpen(true);
        }} disabled={isLoading} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          إضافة رقم تسلسلي
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الأرقام التسلسلية..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title="إضافة رقم تسلسلي"
        onSave={handleCreate}
        isLoading={createSerialMutation.isPending}
      >
        <TextField label="الرقم التسلسلي" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="مثال: SN-001234" disabled title="يُنشأ تلقائياً" />
        <SelectField label="المنتج" options={productOptions} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} placeholder="اختر المنتج" />
        <SelectField label="المستودع" options={warehouseOptions} value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} placeholder="اختر المستودع" />
        <SelectField label="رقم الدفعة" options={lotOptions} value={form.lotNumber} onChange={(e) => setForm({ ...form, lotNumber: e.target.value })} placeholder="رقم الدفعة (اختياري)" />
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>
    </EntityPageLayout>
  );
}
