import { useState, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { customerInvoiceService } from '../../../services/CustomerInvoiceService';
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
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useCustomerList, useCustomer, useCreateCustomer, useUpdateCustomer, useDeleteCustomer } from '../../../hooks/useCustomers';
import { customerFormSchema, type CustomerFormData } from '../../../schemas/customerSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { paymentTermsOptions } from '../../../components/forms/unitOptions';
import { registerNumber } from '../../../lib/formNumber';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import { toUserMessage } from '../../../lib/errorMessages';
import type { Customer } from '../../../types/firebase/customers';

import { useToast } from '../../../components/feedback/toast/Toast';

export default function CustomersPage() {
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
  const canWrite = hasPermission('customers:write');
  const fmtCurrency = useFormatCurrency();

  const { data: listData, isLoading, error, refetch } = useCustomerList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsCustomer } = useCustomer(detailsId);
  const { data: exposure } = useQuery({
    queryKey: ['customerExposure', detailsId],
    queryFn: () => customerInvoiceService.getCustomerExposure(detailsId!),
    enabled: !!detailsId,
    staleTime: 30_000,
  });

  // Display-only: the record pending deletion + its open exposure (same
  // getCustomerExposure read already used for the details drawer).
  const deleteCustomer = (listData?.data ?? []).find((c) => c.id === deleteId) ?? null;
  const { data: deleteExposure } = useQuery({
    queryKey: ['customerExposure', deleteId],
    queryFn: () => customerInvoiceService.getCustomerExposure(deleteId!),
    enabled: !!deleteId,
    staleTime: 30_000,
  });
  const deleteDescription = deleteCustomer
    ? deleteExposure && deleteExposure.total > 0
      ? `سيتم حذف العميل "${deleteCustomer.name}" (${deleteCustomer.code}). عليه رصيد مفتوح ${fmtCurrency(deleteExposure.total)} (ذمم ${fmtCurrency(deleteExposure.arOpen)} + طلبات ${fmtCurrency(deleteExposure.ordersOpen)}) — سيبقى هذا الرصيد بلا طرف بعد الحذف. يمكن استعادته لاحقاً.`
      : `سيتم حذف العميل "${deleteCustomer.name}" (${deleteCustomer.code}).${deleteExposure ? ' لا يوجد عليه رصيد مفتوح حالياً.' : ' جارٍ التحقق من الرصيد المفتوح…'} يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا العميل. يمكن استعادته لاحقاً.';

  const createMutation = useCreateCustomer();
  const updateMutation = useUpdateCustomer();
  const deleteMutation = useDeleteCustomer();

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

  const form = useForm<CustomerFormData>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: {
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', city: '', country: '' },
      taxId: '', creditLimit: undefined, paymentTerms: '', notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((c) => c.code), { prefix: 'CUS' });
    form.reset({
      code: autoCode, name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', creditLimit: undefined, paymentTerms: '', notes: '',
    });
    setFormOpen(true);
  }, [form, listData]);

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

  const { toast } = useToast();

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    if (editingId) {
      try {
        await updateMutation.mutateAsync({ id: editingId, values: values as unknown as Record<string, unknown>, userId, userEmail });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ العميل.' });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
      } catch (e) {
        if (isCodeTakenError(e)) {
          form.setError('code', { message: toUserMessage(e, { fallback: 'الكود مستخدم بالفعل.' }) });
          return;
        }
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ العميل.' });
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حذف العميل.' });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const columns = useMemo<ColumnDef<Customer>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    { accessorKey: 'contactPerson', header: 'جهة الاتصال', meta: { className: 'hidden md:table-cell' } as unknown as Record<string, unknown> },
    // E6: this page did not hide the email at all while the structurally
    // identical `SuppliersPage` did — two master-data lists over the same data
    // behaving differently at 320–1023px, one of them necessarily wrong.
    // Converged on the SuppliersPage ladder (identity + name + status + actions
    // always visible; email at `xl`, phone/credit/terms at `lg`).
    {
      accessorKey: 'email',
      header: 'البريد الإلكتروني',
      meta: { className: 'hidden xl:table-cell' } as unknown as Record<string, unknown>,
      // C13: Latin identifier in an RTL cell — `dir="ltr"` + BLOCK `truncate`
      // + `max-w` + `title`. `truncate` on an inline span inside an auto-layout
      // cell never engages, so the cell grew instead of ellipsising.
      cell: (info) => {
        const email = (info.getValue() as string | undefined) ?? '';
        if (!email) return '—';
        return <span dir="ltr" title={email} className="block max-w-[160px] truncate">{email}</span>;
      },
    },
    {
      accessorKey: 'phone',
      header: 'الهاتف',
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: (info) => {
        const phone = (info.getValue() as string | undefined) ?? '';
        if (!phone) return '—';
        return <span dir="ltr" title={phone} className="block max-w-[140px] truncate">{phone}</span>;
      },
    },
    {
      id: 'creditLimit',
      header: 'حد الائتمان',
      // D21: money column — `text-end tabular-nums whitespace-nowrap`.
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' } as unknown as Record<string, unknown>,
      cell: ({ row }) => (row.original.creditLimit != null ? fmtCurrency(row.original.creditLimit) : '-'),
    },
    {
      id: 'paymentTerms',
      header: 'شروط الدفع',
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: ({ row }) => row.original.paymentTerms ?? '-',
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      // E3: three inline `h-8` text buttons ≈150px of permanent actions column
      // in a non-wrapping row → the shared, portalled `ActionsMenu`.
      cell: ({ row }) => {
        const customer = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(customer.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(customer) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(customer.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, fmtCurrency]);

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

  const detailsFields: DetailField[] = detailsCustomer ? [
    { label: 'الكود', value: detailsCustomer.code },
    { label: 'الاسم', value: detailsCustomer.name },
    { label: 'جهة الاتصال', value: detailsCustomer.contactPerson },
    { label: 'البريد الإلكتروني', value: detailsCustomer.email ?? '-' },
    { label: 'الهاتف', value: detailsCustomer.phone },
    { label: 'العنوان', value: formatAddress(detailsCustomer.address) },
    { label: 'الرقم الضريبي', value: detailsCustomer.taxId ?? '-' },
    { label: 'حد الائتمان', value: detailsCustomer.creditLimit ? fmtCurrency(detailsCustomer.creditLimit) : '-' },
    {
      label: 'التعرض الائتماني',
      value: exposure
        ? `${fmtCurrency(exposure.total)} (ذمم ${fmtCurrency(exposure.arOpen)} + طلبات ${fmtCurrency(exposure.ordersOpen)})${exposure.limit != null && exposure.total > exposure.limit ? ' — متجاوز للحد!' : ''}`
        : 'جارٍ تحميل التعرض الائتماني…',
    },
    { label: 'شروط الدفع', value: detailsCustomer.paymentTerms ?? '-' },
    { label: 'ملاحظات', value: detailsCustomer.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsCustomer.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <PageTemplate<Customer>
      title="العملاء"
      description="إدارة العملاء"
      createLabel="إضافة عميل"
      dialogTitle={editingId ? 'تعديل عميل' : 'إضافة عميل'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} title="يُنشأ تلقائياً، ويمكنك تعديله" />
            <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
          </div>
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="جهة الاتصال" error={form.formState.errors.contactPerson?.message} {...form.register('contactPerson')} />
            <TextField label="البريد الإلكتروني" error={form.formState.errors.email?.message} {...form.register('email')} />
          </div>
          <fieldset className="space-y-4 rounded-md border p-4">
            <legend className="text-sm font-medium">العنوان</legend>
            <TextField label="العنوان سطر 1" error={form.formState.errors.address?.line1?.message} {...form.register('address.line1')} />
            <TextField label="العنوان سطر 2" {...form.register('address.line2')} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="المدينة" error={form.formState.errors.address?.city?.message} {...form.register('address.city')} />
              <TextField label="المنطقة" {...form.register('address.state')} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="الرمز البريدي" {...form.register('address.postalCode')} />
              <TextField label="الدولة" error={form.formState.errors.address?.country?.message} {...form.register('address.country')} />
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="الرقم الضريبي" {...form.register('taxId')} />
            <SelectField label="شروط الدفع" options={(() => {
              const cur = String(form.watch('paymentTerms') ?? '');
              const opts = [...paymentTermsOptions];
              if (cur && !opts.some((o) => o.value === cur)) opts.push({ value: cur, label: cur });
              return opts;
            })()} {...form.register('paymentTerms')} />
          </div>
          <TextField label="حد الائتمان" type="number" error={form.formState.errors.creditLimit?.message} {...form.register('creditLimit', registerNumber)} />
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف العميل"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في العملاء..."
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
          title={detailsCustomer?.name ?? 'تفاصيل العميل'}
          fields={detailsFields}
        />
      }
    />
  );
}
