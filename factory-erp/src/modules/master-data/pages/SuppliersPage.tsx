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
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { paymentTermsOptions } from '../../../components/forms/unitOptions';
import { nextCode } from '../../../lib/codeGenerator';
import type { Supplier } from '../../../types/firebase/suppliers';

import { useToast } from '../../../components/feedback/toast/Toast';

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
    const autoCode = nextCode((listData?.data ?? []).map((s) => s.code), { prefix: 'SUP' });
    form.reset({
      code: autoCode, name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', paymentTerms: '', notes: '',
    });
    setFormOpen(true);
  }, [form, listData]);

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
      paymentTerms: sup.paymentTerms ? (typeof sup.paymentTerms === 'string' ? sup.paymentTerms : sup.paymentTermsText ?? `${sup.paymentTerms.days} يوم`) : '',
      notes: sup.notes ?? '',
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
    if (editingId) {
      try {
        await updateMutation.mutateAsync({ id: editingId, values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ المورد.' });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ المورد.' });
        return;
      }
    }
    setFormOpen(false);
    setEditingId(null);
  }, [form, editingId, user, createMutation, updateMutation, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حذف المورد.' });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const columns = useMemo<ColumnDef<Supplier>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    { accessorKey: 'contactPerson', header: 'جهة الاتصال' },
    { accessorKey: 'email', header: 'البريد الإلكتروني', meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: (info) => <span className="hidden lg:inline truncate max-w-[160px]" title={info.getValue() as string}>{info.getValue() as string}</span> },
    { accessorKey: 'phone', header: 'الهاتف', meta: { className: 'hidden md:table-cell' } as unknown as Record<string, unknown> },
    {
      id: 'paymentTerms',
      header: 'شروط الدفع',
      cell: ({ row }) => {
        const pt = row.original.paymentTerms;
        return typeof pt === 'string' ? (pt || '-') : (row.original.paymentTermsText ?? (pt ? `${pt.days} يوم` : '-'));
      },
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
    { label: 'شروط الدفع', value: detailsSupplier.paymentTerms ? (typeof detailsSupplier.paymentTerms === 'string' ? detailsSupplier.paymentTerms : detailsSupplier.paymentTermsText ?? `${detailsSupplier.paymentTerms.days} يوم`) : '-' },
    { label: 'ملاحظات', value: detailsSupplier.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsSupplier.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // Display-only: name + consequence. Open POs/invoices are NOT loaded on
  // this page (blocked: no purchase-order or invoice query here), so the
  // dialog states that explicitly instead of implying a check.
  const deleteSupplier = (listData?.data ?? []).find((s) => s.id === deleteId) ?? null;
  const deleteDescription = deleteSupplier
    ? `سيتم حذف المورد "${deleteSupplier.name}" (${deleteSupplier.code}). قد تكون له أوامر شراء أو فواتير مفتوحة — تحقق قبل الحذف (غير معروض هنا). يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المورد. يمكن استعادته لاحقاً.';

  return (
    <PageTemplate<Supplier>
      title="الموردون"
      description="إدارة الموردين"
      createLabel="إضافة مورد"
      dialogTitle={editingId ? 'تعديل مورد' : 'إضافة مورد'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} disabled title="يُنشأ تلقائياً" />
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
            <SelectField label="شروط الدفع" options={(() => {
              const cur = String(form.watch('paymentTerms') ?? '');
              const opts = [...paymentTermsOptions];
              if (cur && !opts.some((o) => o.value === cur)) opts.push({ value: cur, label: cur });
              return opts;
            })()} {...form.register('paymentTerms')} />
          </div>
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف المورد"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في الموردين..."
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={setPage}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title={detailsSupplier?.name ?? 'تفاصيل المورد'}
          fields={detailsFields}
        />
      }
    />
  );
}
