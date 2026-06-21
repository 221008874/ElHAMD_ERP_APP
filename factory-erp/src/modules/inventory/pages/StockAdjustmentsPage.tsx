import { useState, useEffect, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateAdjustment } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const adjustmentSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  warehouseId: z.string().min(1, 'Warehouse is required'),
  newQuantity: z.number().min(0, 'Quantity cannot be negative'),
  reason: z.enum(['DAMAGE', 'LOSS', 'COUNT_CORRECTION', 'PRODUCTION_USAGE', 'OTHER']),
  notes: z.string().optional(),
});

type AdjustmentFormData = z.infer<typeof adjustmentSchema>;

const reasonOptions = [
  { value: 'DAMAGE', label: 'Damage' },
  { value: 'LOSS', label: 'Loss' },
  { value: 'COUNT_CORRECTION', label: 'Count Correction' },
  { value: 'PRODUCTION_USAGE', label: 'Production Usage' },
  { value: 'OTHER', label: 'Other' },
];

export default function StockAdjustmentsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [formOpen, setFormOpen] = useState(false);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');

  const { data: listData, isLoading, error, refetch } = useMovementList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    movementType: 'adjustment',
  });

  const adjustMutation = useCreateAdjustment();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });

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

  const form = useForm<AdjustmentFormData>({
    resolver: zodResolver(adjustmentSchema),
    defaultValues: { productId: '', warehouseId: '', newQuantity: 0, reason: 'COUNT_CORRECTION', notes: '' },
  });

  const handleSave = useCallback(async () => {
    const values = form.getValues();
    const product = productsData?.data?.find((p) => p.id === values.productId);
    await adjustMutation.mutateAsync({
      productId: values.productId,
      warehouseId: values.warehouseId,
      newQuantity: values.newQuantity,
      reason: values.reason,
      userId: user?.id ?? '',
      userEmail: user?.email ?? '',
      notes: values.notes,
      productName: product?.name,
      productCode: product?.code,
    });
    setFormOpen(false);
    form.reset();
  }, [form, user, adjustMutation, productsData]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => ({
    value: p.id, label: `${p.code} - ${p.name}`,
  })), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => ({
    value: w.id, label: w.name,
  })), [warehousesData]);

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => [
    {
      id: 'type',
      header: 'Type',
      cell: ({ row }) => <span className="capitalize">{row.original.movementType}</span>,
    },
    { accessorKey: 'productId', header: 'Product' },
    { accessorKey: 'warehouseId', header: 'Warehouse' },
    {
      id: 'quantity',
      header: 'Delta',
      cell: ({ row }) => {
        const q = row.original.quantity;
        return <span className={q >= 0 ? 'text-emerald-600' : 'text-red-600'}>{q > 0 ? '+' : ''}{q}</span>;
      },
    },
    { accessorKey: 'referenceId', header: 'Reference' },
    { accessorKey: 'notes', header: 'Notes', cell: ({ row }) => row.original.notes || '-' },
    { accessorKey: 'createdBy', header: 'By' },
  ], []);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <EntityPageLayout
      title="Stock Adjustments"
      description="Correct inventory quantities"
      actions={canWrite ? (
        <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          New Adjustment
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="Search adjustments..." />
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
        onOpenChange={setFormOpen}
        title="Create Stock Adjustment"
        onSave={handleSave}
        isLoading={adjustMutation.isPending}
      >
        <SelectField label="Product" options={productOptions} error={form.formState.errors.productId?.message} {...form.register('productId')} placeholder="Select product" />
        <SelectField label="Warehouse" options={warehouseOptions} error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} placeholder="Select warehouse" />
        <TextField label="New Quantity" type="number" min={0} error={form.formState.errors.newQuantity?.message} {...form.register('newQuantity', { valueAsNumber: true })} />
        <SelectField label="Reason" options={reasonOptions} error={form.formState.errors.reason?.message} {...form.register('reason')} />
        <TextAreaField label="Notes" error={form.formState.errors.notes?.message} {...form.register('notes')} placeholder="Adjustment notes" />
      </FormDialog>
    </EntityPageLayout>
  );
}
