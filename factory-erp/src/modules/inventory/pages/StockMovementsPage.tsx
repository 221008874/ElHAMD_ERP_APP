import { useState, useEffect, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateMovement } from '../hooks/useInventory';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const movementSchema = z.object({
  productId: z.string().min(1, 'Product ID is required'),
  warehouseId: z.string().min(1, 'Warehouse ID is required'),
  movementType: z.enum(['in', 'out', 'adjustment', 'transfer_in', 'transfer_out']),
  quantity: z.number().min(1, 'Quantity must be at least 1'),
  referenceType: z.string().min(1, 'Reference type is required'),
  referenceId: z.string().min(1, 'Reference ID is required'),
  notes: z.string().optional(),
});

type MovementFormData = z.infer<typeof movementSchema>;

const typeOptions = [
  { value: 'in', label: 'IN' },
  { value: 'out', label: 'OUT' },
  { value: 'adjustment', label: 'ADJUSTMENT' },
  { value: 'transfer_in', label: 'TRANSFER IN' },
  { value: 'transfer_out', label: 'TRANSFER OUT' },
];

export default function StockMovementsPage() {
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
  });

  const createMutation = useCreateMovement();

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

  const form = useForm<MovementFormData>({
    resolver: zodResolver(movementSchema),
    defaultValues: {
      productId: '', warehouseId: '', movementType: 'in', quantity: 1,
      referenceType: '', referenceId: '', notes: '',
    },
  });

  const handleSave = useCallback(async () => {
    const values = form.getValues();
    await createMutation.mutateAsync({
      data: {
        productId: values.productId,
        warehouseId: values.warehouseId,
        movementType: values.movementType,
        quantity: values.movementType === 'out' || values.movementType === 'transfer_out'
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
  }, [form, user, createMutation]);

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => [
    {
      id: 'movementType',
      header: 'Type',
      cell: ({ row }) => (
        <span className="capitalize">{row.original.movementType.replace(/_/g, ' ')}</span>
      ),
    },
    { accessorKey: 'productId', header: 'Product' },
    { accessorKey: 'warehouseId', header: 'Warehouse' },
    {
      id: 'quantity',
      header: 'Qty',
      cell: ({ row }) => {
        const q = row.original.quantity;
        return <span className={q > 0 ? 'text-emerald-600' : 'text-red-600'}>{q > 0 ? '+' : ''}{q}</span>;
      },
    },
    { accessorKey: 'referenceType', header: 'Ref Type' },
    { accessorKey: 'referenceId', header: 'Ref ID' },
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
      title="Stock Movements"
      description="Track inventory movement history"
      actions={canWrite ? (
        <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          Record Movement
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="Search movements..." />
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
        title="Record Stock Movement"
        onSave={handleSave}
        isLoading={createMutation.isPending}
      >
        <TextField label="Product ID" error={form.formState.errors.productId?.message} {...form.register('productId')} placeholder="e.g., product-id" />
        <TextField label="Warehouse ID" error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} placeholder="e.g., warehouse-id" />
        <SelectField
          label="Movement Type"
          options={typeOptions}
          error={form.formState.errors.movementType?.message}
          {...form.register('movementType')}
        />
        <TextField label="Quantity" type="number" min={1} error={form.formState.errors.quantity?.message} {...form.register('quantity', { valueAsNumber: true })} />
        <TextField label="Reference Type" error={form.formState.errors.referenceType?.message} {...form.register('referenceType')} placeholder="e.g., purchase_order" />
        <TextField label="Reference ID" error={form.formState.errors.referenceId?.message} {...form.register('referenceId')} placeholder="e.g., PO-123" />
        <TextAreaField label="Notes" error={form.formState.errors.notes?.message} {...form.register('notes')} />
      </FormDialog>
    </EntityPageLayout>
  );
}
