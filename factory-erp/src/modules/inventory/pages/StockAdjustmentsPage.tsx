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
import { registerNumber } from '../../../lib/formNumber';
import { SelectField } from '../../../components/forms/SelectField';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const adjustmentSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  newQuantity: z.number({ message: 'الرجاء إدخال كمية صحيحة' }).min(0, 'لا يمكن أن تكون الكمية سالبة'),
  reason: z.enum(['DAMAGE', 'LOSS', 'COUNT_CORRECTION', 'PRODUCTION_USAGE', 'OTHER']),
  notes: z.string().optional(),
});

type AdjustmentFormData = z.infer<typeof adjustmentSchema>;

const reasonOptions = [
  { value: 'DAMAGE', label: 'تلف' },
  { value: 'LOSS', label: 'خسارة' },
  { value: 'COUNT_CORRECTION', label: 'تصحيح العد' },
  { value: 'PRODUCTION_USAGE', label: 'استخدام إنتاجي' },
  { value: 'OTHER', label: 'أخرى' },
];

import { useToast } from '../../../components/feedback/toast/Toast';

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
    search: search || undefined,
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

  const { toast } = useToast();

    const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    try {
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
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء التسوية.' });
    }
  }, [form, user, adjustMutation, productsData, toast]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => [
    {
      id: 'type',
      header: 'النوع',
      cell: () => <span>تعديل</span>,
    },
    {
      id: 'product',
      header: 'المنتج',
      cell: ({ row }) => productsData?.data?.find((p) => p.id === row.original.productId)?.name ?? row.original.productId,
    },
    {
      id: 'warehouse',
      header: 'المستودع',
      cell: ({ row }) => warehousesData?.data?.find((w) => w.id === row.original.warehouseId)?.name ?? row.original.warehouseId,
    },
    {
      id: 'quantity',
      header: 'التغيير',
      cell: ({ row }) => {
        const q = row.original.quantity;
        return <span className={q >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>{q > 0 ? '+' : ''}{q}</span>;
      },
    },
    { accessorKey: 'referenceId', header: 'المرجع' },
    { accessorKey: 'notes', header: 'ملاحظات', cell: ({ row }) => row.original.notes || '-' },
    { accessorKey: 'createdBy', header: 'بواسطة' },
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
      title="تعديلات المخزون"
      description="تصحيح كميات المخزون"
      actions={canWrite ? (
        <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          تعديل جديد
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في التعديلات..." />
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
        title="إنشاء تعديل مخزون"
        onSave={handleSave}
        isLoading={adjustMutation.isPending}
      >
        <SelectField label="المنتج" options={productOptions} error={form.formState.errors.productId?.message} {...form.register('productId')} placeholder="اختر المنتج" />
        <SelectField label="المستودع" options={warehouseOptions} error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} placeholder="اختر المستودع" />
        <TextField label="الكمية الجديدة" type="number" min={0} error={form.formState.errors.newQuantity?.message} {...form.register('newQuantity', registerNumber)} />
        <SelectField label="السبب" options={reasonOptions} error={form.formState.errors.reason?.message} {...form.register('reason')} />
        <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} placeholder="ملاحظات التعديل" />
      </FormDialog>
    </EntityPageLayout>
  );
}
