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
import { useSupplierList, useSupplier, useCreateSupplier, useUpdateSupplier, useDeleteSupplier } from '../../../hooks/useSuppliers';
import { supplierFormSchema, type SupplierFormData } from '../../../schemas/supplierSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import { toUserMessage } from '../../../lib/errorMessages';
import { registerNumber } from '../../../lib/formNumber';
import {
  canonicalSupplierPaymentTerms,
  supplierPaymentTermsForForm,
  supplierPaymentTermsLabel,
  type Supplier,
} from '../../../types/firebase/suppliers';

import { useToast } from '../../../components/feedback/toast/Toast';

const supplierPaymentTermTypeOptions = [
  { value: 'cash', label: 'نقدي' },
  { value: 'net', label: 'صافي' },
  { value: 'custom', label: 'أخرى' },
];

export default function SuppliersPage() {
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
  const canWrite = hasPermission('suppliers:write');

  const { data: listData, isLoading, error, refetch } = useSupplierList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsSupplier } = useSupplier(detailsId);

  const createMutation = useCreateSupplier();
  const updateMutation = useUpdateSupplier();
  const deleteMutation = useDeleteSupplier();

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

  const form = useForm<SupplierFormData>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: {
      code: '', name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', city: '', country: '' },
      taxId: '', paymentTerms: { type: '', days: 0 }, notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((s) => s.code), { prefix: 'SUP' });
    form.reset({
      code: autoCode, name: '', contactPerson: '', email: '', phone: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      taxId: '', paymentTerms: { type: '', days: 0 }, notes: '',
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
      paymentTerms: supplierPaymentTermsForForm(sup.paymentTerms ?? sup.paymentTermsText),
      notes: sup.notes ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const { toast } = useToast();

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const paymentTerms = canonicalSupplierPaymentTerms(values.paymentTerms);
    const hasPaymentTerms = Boolean(
      values.paymentTerms?.type?.trim()
      || (values.paymentTerms?.days ?? 0) > 0
      || values.paymentTerms?.discountPercent !== undefined,
    );
    const payload: Record<string, unknown> = { ...values };
    if (paymentTerms && hasPaymentTerms) payload.paymentTerms = paymentTerms;
    else delete payload.paymentTerms;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    if (editingId) {
      try {
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ المورد.' });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...payload, isActive: true }, userId, userEmail });
      } catch (e) {
        if (isCodeTakenError(e)) {
          form.setError('code', { message: toUserMessage(e, { fallback: 'الكود مستخدم بالفعل.' }) });
          return;
        }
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
    { accessorKey: 'contactPerson', header: 'جهة الاتصال', meta: { className: 'hidden md:table-cell' } as unknown as Record<string, unknown> },
    // E2/E5 column ladder. Identity (code) + name + status + actions are always
    // visible; everything else steps in as the viewport widens. The email used
    // to come BACK at `lg` (1024px) — exactly the width where this table is
    // still overflowing — while the phone only needed `md`, so the ladder was
    // INVERTED. Email is now `xl` and phone `lg`, which is also the ladder
    // `CustomersPage` converges on.
    {
      accessorKey: 'email',
      header: 'البريد الإلكتروني',
      meta: { className: 'hidden xl:table-cell' } as unknown as Record<string, unknown>,
      // C13/C15: a Latin address in an RTL cell. `dir="ltr"` anchors it against
      // the correct edge, and `truncate` only engages on a BLOCK element — a
      // `truncate`d inline `<span>` inside an auto-layout `<td>` is never given
      // a width constraint and never ellipsises, so the cell simply grew and the
      // `title` tooltip never had to appear. The inner `hidden lg:inline` that
      // used to sit here was redundant besides: the whole `<td>` is already
      // `display:none` below `xl`.
      cell: (info) => {
        const email = (info.getValue() as string | undefined) ?? '';
        if (!email) return '—';
        return <span dir="ltr" title={email} className="block max-w-[160px] truncate">{email}</span>;
      },
    },
    { accessorKey: 'phone', header: 'الهاتف', meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown> },
    {
      id: 'paymentTerms',
      header: 'شروط الدفع',
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      cell: ({ row }) => {
        return supplierPaymentTermsLabel(row.original.paymentTerms, row.original.paymentTermsText) || '-';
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
      // E3: three inline `h-8` text buttons in a non-wrapping `justify-end` row
      // are ≈150px of permanent actions column. The shared `ActionsMenu`
      // collapses that to one 40px trigger and is already portalled out of
      // `DataTable`'s `overflow-x-auto`, so the panel can never be clipped.
      cell: ({ row }) => {
        const supplier = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(supplier.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(supplier) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(supplier.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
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

  const detailsFields: DetailField[] = detailsSupplier ? [
    { label: 'الكود', value: detailsSupplier.code },
    { label: 'الاسم', value: detailsSupplier.name },
    { label: 'جهة الاتصال', value: detailsSupplier.contactPerson },
    { label: 'البريد الإلكتروني', value: detailsSupplier.email ?? '-' },
    { label: 'الهاتف', value: detailsSupplier.phone },
    { label: 'العنوان', value: formatAddress(detailsSupplier.address) },
    { label: 'الرقم الضريبي', value: detailsSupplier.taxId ?? '-' },
    { label: 'شروط الدفع', value: supplierPaymentTermsLabel(detailsSupplier.paymentTerms, detailsSupplier.paymentTermsText) || '-' },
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
            <SelectField
              label="شروط الدفع"
              placeholder="اختر شروط الدفع..."
              error={form.formState.errors.paymentTerms?.type?.message}
              options={supplierPaymentTermTypeOptions}
              {...form.register('paymentTerms.type')}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="عدد أيام السداد"
              type="number"
              min={0}
              step={1}
              error={form.formState.errors.paymentTerms?.days?.message}
              {...form.register('paymentTerms.days', registerNumber)}
            />
            <TextField
              label="نسبة الخصم المبكر %"
              type="number"
              min={0}
              max={100}
              step="any"
              error={form.formState.errors.paymentTerms?.discountPercent?.message}
              {...form.register('paymentTerms.discountPercent', registerNumber)}
            />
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
      onPageChange={(pageIndex) => table.setPageIndex(pageIndex)}
      onPageSizeChange={(size) => table.setPageSize(size)}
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
