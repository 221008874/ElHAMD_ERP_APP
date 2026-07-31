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
import { useWarehouseList, useWarehouse, useCreateWarehouse, useUpdateWarehouse, useDeleteWarehouse } from '../../../hooks/useWarehouses';
import { warehouseFormSchema, type WarehouseFormData } from '../../../schemas/warehouseSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { Warehouse } from '../../../types/firebase/warehouses';

export default function WarehousesPage() {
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
  const canWrite = hasPermission('warehouses:write');

  const { data: listData, isLoading, error, refetch } = useWarehouseList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: _editingWarehouse } = useWarehouse(editingId);
  const { data: detailsWarehouse } = useWarehouse(detailsId);

  const createMutation = useCreateWarehouse();
  const updateMutation = useUpdateWarehouse();
  const deleteMutation = useDeleteWarehouse();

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

  const form = useForm<WarehouseFormData>({
    resolver: zodResolver(warehouseFormSchema),
    defaultValues: {
      code: '', name: '',
      address: { line1: '', city: '', country: '' },
      notes: '',
    },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({
      code: '', name: '',
      address: { line1: '', line2: '', city: '', state: '', postalCode: '', country: '' },
      notes: '',
    });
    setFormOpen(true);
  }, [form]);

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

  const columns = useMemo<ColumnDef<Warehouse>[]>(() => [
    { accessorKey: 'code', header: 'ط§ظ„ظƒظˆط¯', enableSorting: true },
    { accessorKey: 'name', header: 'ط§ظ„ط§ط³ظ…', enableSorting: true },
    {
      id: 'city',
      header: 'ط§ظ„ظ…ط¯ظٹظ†ط©',
      cell: ({ row }) => row.original.address.city,
    },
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

  const detailsFields: DetailField[] = detailsWarehouse ? [
    { label: 'ط§ظ„ظƒظˆط¯', value: detailsWarehouse.code },
    { label: 'ط§ظ„ط§ط³ظ…', value: detailsWarehouse.name },
    { label: 'ط§ظ„ط¹ظ†ظˆط§ظ†', value: formatAddress(detailsWarehouse.address) },
    { label: 'ظ…ظ„ط§ط­ط¸ط§طھ', value: detailsWarehouse.notes ?? '-' },
    { label: 'ط§ظ„ط­ط§ظ„ط©', value: <StatusBadge status={detailsWarehouse.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <PageTemplate<Warehouse>
      title="ط§ظ„ظ…ط³طھظˆط¯ط¹ط§طھ"
      description="ط¥ط¯ط§ط±ط© ظ…ظˆط§ظ‚ط¹ ط§ظ„ظ…ط³طھظˆط¯ط¹ط§طھ"
      createLabel="ط¥ط¶ط§ظپط© ظ…ط³طھظˆط¯ط¹"
      dialogTitle={editingId ? 'طھط¹ط¯ظٹظ„ ظ…ط³طھظˆط¯ط¹' : 'ط¥ط¶ط§ظپط© ظ…ط³طھظˆط¯ط¹'}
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
            <TextField label="ط§ظ„ط§ط³ظ…" error={form.formState.errors.name?.message} {...form.register('name')} />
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
          <TextAreaField label="ظ…ظ„ط§ط­ط¸ط§طھ" {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="ط­ط°ظپ ط§ظ„ظ…ط³طھظˆط¯ط¹"
      confirmDescription="ط³ظٹطھظ… ط­ط°ظپ ظ‡ط°ط§ ط§ظ„ظ…ط³طھظˆط¯ط¹. ظٹظ…ظƒظ† ط§ط³طھط¹ط§ط¯طھظ‡ ظ„ط§ط­ظ‚ط§ظ‹."
      confirmLabel="ط­ط°ظپ"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="ط¨ط­ط« ظپظٹ ط§ظ„ظ…ط³طھظˆط¯ط¹ط§طھ..."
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
          title={detailsWarehouse?.name ?? 'طھظپط§طµظٹظ„ ط§ظ„ظ…ط³طھظˆط¯ط¹'}
          fields={detailsFields}
        />
      }
    />
  );
}
