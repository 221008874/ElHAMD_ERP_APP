import { useState, useEffect, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useSupplierList, useSupplier, useCreateSupplier, useUpdateSupplier, useDeleteSupplier } from '../../../hooks/useSuppliers';
import { supplierFormSchema, type SupplierFormData } from '../../../schemas/supplierSchema';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { Supplier } from '../../../types/firebase/suppliers';

export default function SuppliersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('suppliers:write');

  const { data: listData, isLoading, error, refetch } = useSupplierList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: _editingSupplier } = useSupplier(editingId);
  const { data: detailsSupplier } = useSupplier(detailsId);

  const createMutation = useCreateSupplier();
  const updateMutation = useUpdateSupplier();
  const deleteMutation = useDeleteSupplier();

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

  const form = useForm<SupplierFormData>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: {
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', city: '', country: '' },
      taxId: '', paymentTerms: '', notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', paymentTerms: '', notes: '',
    });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((sup: Supplier) => {
    setEditingId(sup.id);
    form.reset({
      code: sup.code,
      name: sup.name,
      contactPerson: sup.contactPerson,
      email: sup.email ?? '',
      phone: sup.phone,
      address: {
        line1: sup.address.line1,
        line2: sup.address.line2 ?? '',
        city: sup.address.city,
        state: sup.address.state ?? '',
        postalCode: sup.address.postalCode ?? '',
        country: sup.address.country,
      },
      taxId: sup.taxId ?? '',
      paymentTerms: sup.paymentTerms ?? '',
      notes: sup.notes ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    if (editingId) {
      await updateMutation.mutateAsync({ id: editingId, values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
    } else {
      await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
    }
    setFormOpen(false);
    setEditingId(null);
  }, [form, editingId, user, createMutation, updateMutation]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
    setDeleteId(null);
  }, [deleteId, user, deleteMutation]);

  const columns = useMemo<ColumnDef<Supplier>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    { accessorKey: 'contactPerson', header: 'جهة الاتصال' },
    { accessorKey: 'email', header: 'البريد الإلكتروني' },
    { accessorKey: 'phone', header: 'الهاتف' },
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

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const formatAddress = (a: { line1: string; city: string; country: string }) => `${a.line1}, ${a.city}, ${a.country}`;

  const detailsFields: DetailField[] = detailsSupplier ? [
    { label: 'الكود', value: detailsSupplier.code },
    { label: 'الاسم', value: detailsSupplier.name },
    { label: 'جهة الاتصال', value: detailsSupplier.contactPerson },
    { label: 'البريد الإلكتروني', value: detailsSupplier.email ?? '-' },
    { label: 'الهاتف', value: detailsSupplier.phone },
    { label: 'العنوان', value: formatAddress(detailsSupplier.address) },
    { label: 'الرقم الضريبي', value: detailsSupplier.taxId ?? '-' },
    { label: 'شروط الدفع', value: detailsSupplier.paymentTerms ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsSupplier.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <EntityPageLayout
      title="الموردون"
      description="إدارة الموردين"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">إضافة مورد</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الموردين..." />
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
        title={editingId ? 'تعديل مورد' : 'إضافة مورد'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <div className="grid grid-cols-2 gap-4">
          <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} />
          <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
        </div>
        <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
        <div className="grid grid-cols-2 gap-4">
          <TextField label="جهة الاتصال" error={form.formState.errors.contactPerson?.message} {...form.register('contactPerson')} />
          <TextField label="البريد الإلكتروني" error={form.formState.errors.email?.message} {...form.register('email')} />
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
        <div className="grid grid-cols-2 gap-4">
          <TextField label="الرقم الضريبي" {...form.register('taxId')} />
          <TextField label="شروط الدفع" {...form.register('paymentTerms')} />
        </div>
        <TextAreaField label="ملاحظات" {...form.register('notes')} />
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المورد"
        description="سيتم حذف هذا المورد. يمكن استعادته لاحقاً."
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsSupplier?.name ?? 'تفاصيل المورد'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
