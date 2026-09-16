import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useMovementList, useCreateMovement } from '../hooks/useInventory';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { registerNumber } from '../../../lib/formNumber';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { StockMovement } from '../../../types/firebase/stock_movements';

const movementSchema = z.object({
  productId: z.string().min(1, 'المنتج مطلوب'),
  warehouseId: z.string().min(1, 'المستودع مطلوب'),
  movementType: z.enum(['in', 'out', 'adjustment', 'transfer_in', 'transfer_out']),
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
};

const typeOptions = [
  { value: 'in', label: 'وارد' },
  { value: 'out', label: 'صادر' },
  { value: 'adjustment', label: 'تعديل' },
  { value: 'transfer_in', label: 'تحويل وارد' },
  { value: 'transfer_out', label: 'تحويل صادر' },
];

import { useToast } from '../../../components/feedback/toast/Toast';

export default function StockMovementsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const referenceIdFilter = searchParams.get('referenceId') ?? '';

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
    search: search || undefined,
    referenceId: referenceIdFilter || undefined,
  });

  const createMutation = useCreateMovement();
  const { productName, warehouseName } = useReferenceData();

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

  const { toast } = useToast();

    const handleSave = useCallback(async () => {
    const values = form.getValues();
    try {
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
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل تسجيل الحركة.' });
    }
  }, [form, user, createMutation, toast]);

  const columns = useMemo<ColumnDef<StockMovement>[]>(() => {
    const typeLabels: Record<string, string> = { adjustment: 'تعديل', transfer_in: 'وارد تحويل', transfer_out: 'صادر تحويل', receipt: 'استلام', issue: 'صرف', initial: 'افتتاحي' };
    return [
    {
      id: 'movementType',
      header: 'النوع',
      cell: ({ row }) => (
        <span>{typeLabels[row.original.movementType] ?? row.original.movementType}</span>
      ),
    },
    {
      id: 'productId',
      header: 'المنتج',
      cell: ({ row }) => productName(row.original.productId),
    },
    {
      id: 'warehouseId',
      header: 'المستودع',
      cell: ({ row }) => warehouseName(row.original.warehouseId),
    },
    {
      id: 'quantity',
      header: 'الكمية',
      cell: ({ row }) => {
        const q = row.original.quantity;
        return <span className={q > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>{q > 0 ? '+' : ''}{q}</span>;
      },
    },
    {
      accessorKey: 'referenceType',
      header: 'نوع المرجع',
      cell: ({ row }) => {
        const refType = row.original.referenceType;
        const mapped = REFERENCE_ROUTE_MAP[refType];
        return mapped ? (
          <Link to={mapped.to} className="text-primary hover:underline text-xs">{mapped.label}</Link>
        ) : (
          <span className="text-xs">{refType || '-'}</span>
        );
      },
    },
    {
      accessorKey: 'referenceId',
      header: 'رقم المرجع',
      cell: ({ row }) => {
        const refType = row.original.referenceType;
        const refId = row.original.referenceId;
        const mapped = REFERENCE_ROUTE_MAP[refType];
        return mapped && refId ? (
          <Link to={mapped.to} className="text-primary hover:underline text-xs">{refId}</Link>
        ) : (
          <span className="text-xs">{refId || '-'}</span>
        );
      },
    },
    { accessorKey: 'createdBy', header: 'بواسطة' },
    ];
  }, [productName, warehouseName]);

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
      title="حركات المخزون"
      description="تتبع سجل حركات المخزون"
      actions={canWrite ? (
        <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          تسجيل حركة
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الحركات..." />
      {referenceIdFilter && (
        <div className="mb-2 flex items-center gap-2 rounded-md bg-primary/10 px-3 py-1.5 text-sm">
          <span>مرجع: <strong>{referenceIdFilter}</strong></span>
          <button
            onClick={() => { setSearchParams({}); setPage(0); setPageCursors({}); }}
            className="text-xs text-primary hover:underline"
          >
            إزالة الفلتر
          </button>
        </div>
      )}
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
        title="تسجيل حركة مخزون"
        onSave={handleSave}
        isLoading={createMutation.isPending}
      >
        <TextField label="رقم المنتج" error={form.formState.errors.productId?.message} {...form.register('productId')} placeholder="مثال: رقم المنتج" />
        <TextField label="رقم المستودع" error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} placeholder="مثال: رقم المستودع" />
        <SelectField
          label="نوع الحركة"
          options={typeOptions}
          error={form.formState.errors.movementType?.message}
          {...form.register('movementType')}
        />
        <TextField label="الكمية" type="number" min={1} error={form.formState.errors.quantity?.message} {...form.register('quantity', registerNumber)} />
        <TextField label="نوع المرجع" error={form.formState.errors.referenceType?.message} {...form.register('referenceType')} placeholder="مثال: أمر_شراء" />
        <TextField label="رقم المرجع" error={form.formState.errors.referenceId?.message} {...form.register('referenceId')} placeholder="مثال: PO-123" />
        <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} />
      </FormDialog>
    </EntityPageLayout>
  );
}
