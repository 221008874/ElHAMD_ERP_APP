import { useState, useMemo, useEffect, useCallback } from 'react';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useLotList, useCreateLot, useUpdateLot } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import type { StockLot } from '../../../types/firebase';
import { format, isValid } from 'date-fns';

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

import { useToast } from '../../../components/feedback/toast/Toast';

export default function LotsPage() {
  const [search, setSearch] = useState('');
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
  });
  const [formError, setFormError] = useState('');

  const [pageSize, setPageSize] = useState(20);
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useLotList({
    search: search || undefined,
    limit: pageSize,
    startAfterId: page > 0 ? (pageCursors[page - 1] as string) : undefined,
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حجز الدفعة.' });
    }
  }, [quarantineLot, updateLotMutation, toast]);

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
      });
      setFormOpen(false);
      setForm({ lotNumber: '', productId: '', warehouseId: '', quantity: '', expiryDate: '' });
      setFormError('');
    } catch {
      setFormError('فشل في إنشاء الدفعة');
    }
  };

  const openCreate = () => {
    // Number from the loaded list only: prefilling over a still-loading
    // (empty) list duplicates the last code across runs.
    if (isLoading || !listData) return;
    const autoNumber = nextCode((listData?.data ?? []).map((l) => l.lotNumber), { prefix: 'LOT' });
    setForm({ lotNumber: autoNumber, productId: '', warehouseId: defaultWarehouseId ?? '', quantity: '', expiryDate: '' });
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

  const columns = useMemo<ColumnDef<StockLot>[]>(() => [
    { accessorKey: 'lotNumber', header: 'رقم الدفعة', enableSorting: true },
    { accessorKey: 'productName', header: 'المنتج', enableSorting: true, cell: ({ row }) => row.original.productName || row.original.productId },
    {
      id: 'warehouse',
      header: 'المستودع',
      enableSorting: true,
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? row.original.warehouseId,
    },
    { accessorKey: 'quantity', header: 'الكمية', enableSorting: true, cell: ({ row }) => `${row.original.quantity} ${row.original.unitOfMeasure || ''}` },
    {
      id: 'availability',
      header: 'متاح / محجوز',
      enableSorting: true,
      cell: ({ row }) => `${row.original.availableQuantity} / ${row.original.reservedQuantity}`,
    },
    {
      id: 'bin',
      header: 'الموقع',
      enableSorting: true,
      cell: ({ row }) => [row.original.locationZone, row.original.locationBin].filter(Boolean).join(' / ') || '-',
    },
    {
      accessorKey: 'expiryDate', header: 'تاريخ الانتهاء', enableSorting: true,
      cell: ({ row }) => {
        const date = toDateValue(row.original.expiryDate);
        return date ? format(date, 'dd/MM/yyyy') : 'غير متوفر';
      },
    },
    { accessorKey: 'status', header: 'الحالة', enableSorting: true, cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    { accessorKey: 'qualityStatus', header: 'الجودة', enableSorting: true, cell: ({ row }) => <StatusBadge status={row.original.qualityStatus} /> },
    {
      id: 'actions', header: 'الإجراءات',
      cell: ({ row }) => {
        const lot = row.original;
        if (lot.status !== 'active' || !canWrite) return null;
        return (
          <button className="text-sm text-destructive hover:underline" onClick={() => setQuarantineLot(lot)}>
            حجر صحي
          </button>
        );
      },
    },
  ], [canWrite, warehouseMap]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <EntityPageLayout
      title="إدارة الدفعات"
      description="تتبع أرقام الدفعات لتعقب المخزون"
      actions={canWrite ? (
        <button onClick={openCreate} disabled={isLoading} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          دفعة جديدة
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الدفعات..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={handlePageSizeChange}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title="إنشاء دفعة"
        onSave={handleCreate}
        isLoading={createLotMutation.isPending}
      >
        <TextField label="رقم الدفعة" value={form.lotNumber} onChange={(e) => setForm({ ...form, lotNumber: e.target.value })} placeholder="مثال: LOT-2026-001" disabled title="يُنشأ تلقائياً" />
        <SelectField label="المنتج" options={productOptions} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} placeholder="اختر المنتج" />
        <SelectField label="المستودع" options={warehouseOptions} value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} placeholder="اختر المستودع" />
        <TextField label="الكمية" type="number" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
        <TextField label="تاريخ الانتهاء" type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>

      <ConfirmDialog
        open={quarantineLot !== null}
        onOpenChange={(open) => { if (!open) setQuarantineLot(null); }}
        title="حجز الدفعة في الحجر الصحي"
        description={quarantineLot
          ? `سيتم حجز الدفعة "${quarantineLot.lotNumber}" للمنتج "${quarantineLot.productName || quarantineLot.productId}" (الكمية ${quarantineLot.quantity} ${quarantineLot.unitOfMeasure || ''}، المستودع ${warehouseMap[quarantineLot.warehouseId] ?? quarantineLot.warehouseId}). لن تكون الدفعة متاحة للاستخدام حتى يتم فحصها وإخلاؤها من الحجر.`
          : ''}
        confirmLabel="تأكيد الحجر"
        variant="destructive"
        onConfirm={handleQuarantine}
        isLoading={updateLotMutation.isPending}
      />
    </EntityPageLayout>
  );
}
