import { useState, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useWarehouseList, useWarehouse, useCreateWarehouse, useUpdateWarehouse, useDeleteWarehouse } from '../../../hooks/useWarehouses';
import { warehouseFormSchema, type WarehouseFormData } from '../../../schemas/warehouseSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import type { Warehouse } from '../../../types/firebase/warehouses';

import { useToast } from '../../../components/feedback/toast/Toast';

export default function WarehousesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('warehouses:write');

  const { data: listData, isLoading, error, refetch } = useWarehouseList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsWarehouse } = useWarehouse(detailsId);

  const createMutation = useCreateWarehouse();
  const updateMutation = useUpdateWarehouse();
  const deleteMutation = useDeleteWarehouse();

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePaginationChange = useCallback((updater: Updater<PaginationState>) => {
    const previous = { pageIndex: page, pageSize };
    const next = typeof updater === 'function' ? updater(previous) : updater;
    if (next.pageSize !== previous.pageSize) {
      setPageSize(next.pageSize);
      setPage(0);
      setPageCursors({});
      return;
    }
    if (next.pageIndex > previous.pageIndex && listData?.lastCursor) {
      setPageCursors((current) => ({ ...current, [previous.pageIndex]: listData.lastCursor }));
    }
    setPage(next.pageIndex);
  }, [listData?.lastCursor, page, pageSize]);

  const form = useForm<WarehouseFormData>({
    resolver: zodResolver(warehouseFormSchema),
    defaultValues: {
      code: '', name: '',
      address: { line1: '', city: '', country: '' },
      notes: '',
      negativeStockPolicy: 'inherit',
    },
  });

  const policyToForm = (wh: Pick<Warehouse, 'allowNegativeStock'>): 'inherit' | 'allow' | 'forbid' =>
    wh.allowNegativeStock === true ? 'allow' : wh.allowNegativeStock === false ? 'forbid' : 'inherit';
  const policyToPayload = (p: string | undefined): boolean | undefined =>
    p === 'allow' ? true : p === 'forbid' ? false : undefined;

  // Display-only: human label for the stored per-warehouse override
  // (undefined = inherit global). Used by the table indicator, the drawer,
  // and the delete dialog — all read the same stored field.
  const policyLabel = (wh: Pick<Warehouse, 'allowNegativeStock'>): string =>
    wh.allowNegativeStock === true ? 'السماح بالسالب' : wh.allowNegativeStock === false ? 'المنع' : 'وراثة الإعداد العام';

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((w) => w.code), { prefix: 'WH' });
    form.reset({
      code: autoCode, name: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      notes: '',
      negativeStockPolicy: 'inherit',
    });
    setFormOpen(true);
  }, [form, listData]);

  const openEdit = useCallback((wh: Warehouse) => {
    setEditingId(wh.id);
    form.reset({
      code: wh.code,
      name: wh.name,
      address: {
        line1: wh.address.line1,
        line2: wh.address.line2 ?? '',
        city: wh.address.city,
        state: wh.address.state ?? '',
        postalCode: wh.address.postalCode ?? '',
        country: wh.address.country,
      },
      notes: wh.notes ?? '',
      negativeStockPolicy: policyToForm(wh),
    });
    setFormOpen(true);
  }, [form]);

  const { toast } = useToast();

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    const payload = { ...values, allowNegativeStock: policyToPayload(values.negativeStockPolicy) } as unknown as Record<string, unknown>;
    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
      } else {
        await createMutation.mutateAsync({ values: { ...payload, isActive: true }, userId, userEmail });
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      if (!editingId && isCodeTakenError(e)) {
        form.setError('code', { message: e instanceof Error ? e.message : 'الكود مستخدم بالفعل.' });
        return;
      }
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ المخزن.' });
    }
  }, [form, editingId, user, createMutation, updateMutation, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حذف المخزن.' });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const columns = useMemo<ColumnDef<Warehouse>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    {
      id: 'city',
      header: 'المدينة',
      cell: ({ row }) => row.original.address.city,
    },
    {
      id: 'policy',
      header: 'سياسة السالب',
      cell: ({ row }) => (
        <span title={policyLabel(row.original)} className="inline-block rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {policyLabel(row.original)}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <button onClick={() => setDetailsId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">عرض</button>
          {canWrite && (
            <>
              <button onClick={() => openEdit(row.original)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">تعديل</button>
              <button onClick={() => setDeleteId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">حذف</button>
            </>
          )}
        </div>
      ),
    },
  ], [canWrite, openEdit]);

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting, pagination: { pageIndex: page, pageSize } },
    onSortingChange: setSorting,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount,
    manualPagination: true,
    autoResetPageIndex: false,
  });

  const formatAddress = (a: { line1: string; city: string; country: string }) => `${a.line1}, ${a.city}, ${a.country}`;

  const detailsFields: DetailField[] = detailsWarehouse ? [
    { label: 'الكود', value: detailsWarehouse.code },
    { label: 'الاسم', value: detailsWarehouse.name },
    { label: 'العنوان', value: formatAddress(detailsWarehouse.address) },
    { label: 'سياسة المخزون السالب', value: policyLabel(detailsWarehouse) },
    { label: 'ملاحظات', value: detailsWarehouse.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsWarehouse.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  // Display-only: name + stored policy + consequence. Stock/location usage is
  // NOT loaded on this page (blocked: no stock or location-count query here).
  const deleteWarehouse = (listData?.data ?? []).find((w) => w.id === deleteId) ?? null;
  const deleteDescription = deleteWarehouse
    ? `سيتم حذف المستودع "${deleteWarehouse.name}" (${deleteWarehouse.code}, سياسة السالب: ${policyLabel(deleteWarehouse)}). قد يحتوي على مخزون أو أماكن تخزين — تحقق قبل الحذف (غير معروض هنا). يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المستودع. يمكن استعادته لاحقاً.';

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <PageTemplate<Warehouse>
      title="المستودعات"
      description="إدارة مواقع المستودعات"
      createLabel="إضافة مستودع"
      dialogTitle={editingId ? 'تعديل مستودع' : 'إضافة مستودع'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} title="يُنشأ تلقائياً، ويمكنك تعديله" />
            <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          </div>
          <fieldset className="space-y-4 rounded-md border p-4">
            <legend className="text-sm font-medium">العنوان</legend>
            <TextField label="العنوان سطر 1" error={form.formState.errors.address?.line1?.message} {...form.register('address.line1')} />
            <TextField label="العنوان سطر 2" {...form.register('address.line2')} />
            <div className="grid grid-cols-2 gap-4">
              <TextField label="المدينة" error={form.formState.errors.address?.city?.message} {...form.register('address.city')} />
              <TextField label="المنطقة" {...form.register('address.state')} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextField label="الرمز البريدي" {...form.register('address.postalCode')} />
              <TextField label="الدولة" error={form.formState.errors.address?.country?.message} {...form.register('address.country')} />
            </div>
          </fieldset>
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
          <SelectField
            label="سياسة المخزون السالب"
            options={[
              { value: 'inherit', label: 'وراثة الإعداد العام' },
              { value: 'allow', label: 'السماح في هذا المستودع' },
              { value: 'forbid', label: 'المنع في هذا المستودع' },
            ]}
            value={form.watch('negativeStockPolicy') ?? 'inherit'}
            onChange={(e) => form.setValue('negativeStockPolicy', e.target.value as 'inherit' | 'allow' | 'forbid')}
          />
          <p className="text-xs text-muted-foreground">وراثة الإعداد العام تعني تطبيق سياسة السماح بالسالب من الإعدادات العامة على هذا المستودع؛ السماح يبيح الترحيل برصيد سالب هنا، والمنع يرفضه هنا مهما كان الإعداد العام.</p>
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف المستودع"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في المستودعات..."
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={(pageIndex) => table.setPageIndex(pageIndex)}
      onPageSizeChange={(size) => table.setPageSize(size)}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title={detailsWarehouse?.name ?? 'تفاصيل المستودع'}
          fields={detailsFields}
        />
      }
    />
  );
}
