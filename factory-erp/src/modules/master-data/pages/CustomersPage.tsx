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
import { useCustomerList, useCustomer, useCreateCustomer, useUpdateCustomer, useDeleteCustomer } from '../../../hooks/useCustomers';
import { customerFormSchema, type CustomerFormData } from '../../../schemas/customerSchema';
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
import type { Customer } from '../../../types/firebase/customers';

export default function CustomersPage() {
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
  const canWrite = hasPermission('customers:write');

  const { data: listData, isLoading, error, refetch } = useCustomerList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: _editingCustomer } = useCustomer(editingId);
  const { data: detailsCustomer } = useCustomer(detailsId);

  const createMutation = useCreateCustomer();
  const updateMutation = useUpdateCustomer();
  const deleteMutation = useDeleteCustomer();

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

  const form = useForm<CustomerFormData>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(customerFormSchema) as any,
    defaultValues: {
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', city: '', country: '' },
      taxId: '', creditLimit: undefined, paymentTerms: '', notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', creditLimit: undefined, paymentTerms: '', notes: '',
    });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((cust: Customer) => {
    setEditingId(cust.id);
    form.reset({
      code: cust.code,
      name: cust.name,
      contactPerson: cust.contactPerson,
      email: cust.email ?? '',
      phone: cust.phone,
      address: {
        line1: cust.address.line1,
        line2: cust.address.line2 ?? '',
        city: cust.address.city,
        state: cust.address.state ?? '',
        postalCode: cust.address.postalCode ?? '',
        country: cust.address.country,
      },
      taxId: cust.taxId ?? '',
      creditLimit: cust.creditLimit,
      paymentTerms: cust.paymentTerms ?? '',
      notes: cust.notes ?? '',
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

  const columns = useMemo<ColumnDef<Customer>[]>(() => [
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

  const detailsFields: DetailField[] = detailsCustomer ? [
    { label: 'الكود', value: detailsCustomer.code },
    { label: 'الاسم', value: detailsCustomer.name },
    { label: 'جهة الاتصال', value: detailsCustomer.contactPerson },
    { label: 'البريد الإلكتروني', value: detailsCustomer.email ?? '-' },
    { label: 'الهاتف', value: detailsCustomer.phone },
    { label: 'العنوان', value: formatAddress(detailsCustomer.address) },
    { label: 'الرقم الضريبي', value: detailsCustomer.taxId ?? '-' },
    { label: 'حد الائتمان', value: detailsCustomer.creditLimit ? `$${detailsCustomer.creditLimit}` : '-' },
    { label: 'شروط الدفع', value: detailsCustomer.paymentTerms ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsCustomer.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <EntityPageLayout
      title="العملاء"
      description="إدارة العملاء"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">إضافة عميل</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في العملاء..." />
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
        title={editingId ? 'تعديل عميل' : 'إضافة عميل'}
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
        <TextField label="حد الائتمان" type="number" error={form.formState.errors.creditLimit?.message} {...form.register('creditLimit')} />
        <TextAreaField label="ملاحظات" {...form.register('notes')} />
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف العميل"
        description="سيتم حذف هذا العميل. يمكن استعادته لاحقاً."
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsCustomer?.name ?? 'تفاصيل العميل'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
