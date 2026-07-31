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
    { accessorKey: 'code', header: 'ط§ظ„ظƒظˆط¯', enableSorting: true },
    { accessorKey: 'name', header: 'ط§ظ„ط§ط³ظ…', enableSorting: true },
    { accessorKey: 'contactPerson', header: 'ط¬ظ‡ط© ط§ظ„ط§طھطµط§ظ„' },
    { accessorKey: 'email', header: 'ط§ظ„ط¨ط±ظٹط¯ ط§ظ„ط¥ظ„ظƒطھط±ظˆظ†ظٹ' },
    { accessorKey: 'phone', header: 'ط§ظ„ظ‡ط§طھظپ' },
    {
      id: 'status',
      header: 'ط§ظ„ط­ط§ظ„ط©',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <button onClick={() => setDetailsId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">ط¹ط±ط¶</button>
          {canWrite && (
            <>
              <button onClick={() => openEdit(row.original)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">طھط¹ط¯ظٹظ„</button>
              <button onClick={() => setDeleteId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">ط­ط°ظپ</button>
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
    { label: 'ط§ظ„ظƒظˆط¯', value: detailsSupplier.code },
    { label: 'ط§ظ„ط§ط³ظ…', value: detailsSupplier.name },
    { label: 'ط¬ظ‡ط© ط§ظ„ط§طھطµط§ظ„', value: detailsSupplier.contactPerson },
    { label: 'ط§ظ„ط¨ط±ظٹط¯ ط§ظ„ط¥ظ„ظƒطھط±ظˆظ†ظٹ', value: detailsSupplier.email ?? '-' },
    { label: 'ط§ظ„ظ‡ط§طھظپ', value: detailsSupplier.phone },
    { label: 'ط§ظ„ط¹ظ†ظˆط§ظ†', value: formatAddress(detailsSupplier.address) },
    { label: 'ط§ظ„ط±ظ‚ظ… ط§ظ„ط¶ط±ظٹط¨ظٹ', value: detailsSupplier.taxId ?? '-' },
    { label: 'ط´ط±ظˆط· ط§ظ„ط¯ظپط¹', value: detailsSupplier.paymentTerms ?? '-' },
    { label: 'ط§ظ„ط­ط§ظ„ط©', value: <StatusBadge status={detailsSupplier.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <PageTemplate<Supplier>
      title="ط§ظ„ظ…ظˆط±ط¯ظˆظ†"
      description="ط¥ط¯ط§ط±ط© ط§ظ„ظ…ظˆط±ط¯ظٹظ†"
      createLabel="ط¥ط¶ط§ظپط© ظ…ظˆط±ط¯"
      dialogTitle={editingId ? 'طھط¹ط¯ظٹظ„ ظ…ظˆط±ط¯' : 'ط¥ط¶ط§ظپط© ظ…ظˆط±ط¯'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <div className="grid grid-cols-2 gap-4">
            <TextField label="ط§ظ„ظƒظˆط¯" error={form.formState.errors.code?.message} {...form.register('code')} />
            <TextField label="ط§ظ„ظ‡ط§طھظپ" error={form.formState.errors.phone?.message} {...form.register('phone')} />
          </div>
          <TextField label="ط§ظ„ط§ط³ظ…" error={form.formState.errors.name?.message} {...form.register('name')} />
          <div className="grid grid-cols-2 gap-4">
            <TextField label="ط¬ظ‡ط© ط§ظ„ط§طھطµط§ظ„" error={form.formState.errors.contactPerson?.message} {...form.register('contactPerson')} />
            <TextField label="ط§ظ„ط¨ط±ظٹط¯ ط§ظ„ط¥ظ„ظƒطھط±ظˆظ†ظٹ" error={form.formState.errors.email?.message} {...form.register('email')} />
          </div>
          <fieldset className="space-y-4 rounded-md border p-4">
            <legend className="text-sm font-medium">ط§ظ„ط¹ظ†ظˆط§ظ†</legend>
            <TextField label="ط§ظ„ط¹ظ†ظˆط§ظ† ط³ط·ط± 1" error={form.formState.errors.address?.line1?.message} {...form.register('address.line1')} />
            <TextField label="ط§ظ„ط¹ظ†ظˆط§ظ† ط³ط·ط± 2" {...form.register('address.line2')} />
            <div className="grid grid-cols-2 gap-4">
              <TextField label="ط§ظ„ظ…ط¯ظٹظ†ط©" error={form.formState.errors.address?.city?.message} {...form.register('address.city')} />
              <TextField label="ط§ظ„ظ…ظ†ط·ظ‚ط©" {...form.register('address.state')} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <TextField label="ط§ظ„ط±ظ…ط² ط§ظ„ط¨ط±ظٹط¯ظٹ" {...form.register('address.postalCode')} />
              <TextField label="ط§ظ„ط¯ظˆظ„ط©" error={form.formState.errors.address?.country?.message} {...form.register('address.country')} />
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-4">
            <TextField label="ط§ظ„ط±ظ‚ظ… ط§ظ„ط¶ط±ظٹط¨ظٹ" {...form.register('taxId')} />
            <TextField label="ط´ط±ظˆط· ط§ظ„ط¯ظپط¹" {...form.register('paymentTerms')} />
          </div>
          <TextAreaField label="ظ…ظ„ط§ط­ط¸ط§طھ" {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="ط­ط°ظپ ط§ظ„ظ…ظˆط±ط¯"
      confirmDescription="ط³ظٹطھظ… ط­ط°ظپ ظ‡ط°ط§ ط§ظ„ظ…ظˆط±ط¯. ظٹظ…ظƒظ† ط§ط³طھط¹ط§ط¯طھظ‡ ظ„ط§ط­ظ‚ط§ظ‹."
      confirmLabel="ط­ط°ظپ"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="ط¨ط­ط« ظپظٹ ط§ظ„ظ…ظˆط±ط¯ظٹظ†..."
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
          title={detailsSupplier?.name ?? 'طھظپط§طµظٹظ„ ط§ظ„ظ…ظˆط±ط¯'}
          fields={detailsFields}
        />
      }
    />
  );
}
