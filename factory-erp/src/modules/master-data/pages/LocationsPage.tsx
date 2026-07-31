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
import { useLocationList, useLocation, useCreateLocation, useUpdateLocation, useDeleteLocation } from '../../../hooks/useLocations';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { locationFormSchema, type LocationFormData } from '../../../schemas/locationSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { Location } from '../../../types/firebase/locations';

export default function LocationsPage() {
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
  const canWrite = hasPermission('locations:write');

  const { data: listData, isLoading, error, refetch } = useLocationList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: _editingLocation } = useLocation(editingId);
  const { data: detailsLocation } = useLocation(detailsId);
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });

  const createMutation = useCreateLocation();
  const updateMutation = useUpdateLocation();
  const deleteMutation = useDeleteLocation();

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

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => ({
    value: w.id,
    label: `${w.code} - ${w.name}`,
  })), [warehousesData]);

  const form = useForm<LocationFormData>({
    resolver: zodResolver(locationFormSchema),
    defaultValues: { warehouseId: '', code: '', name: '', notes: '' },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({ warehouseId: '', code: '', name: '', notes: '' });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((loc: Location) => {
    setEditingId(loc.id);
    form.reset({ warehouseId: loc.warehouseId, code: loc.code, name: loc.name, notes: loc.notes ?? '' });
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

  const warehouseMap = useMemo(() => {
    const map: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { map[w.id] = w.name; });
    return map;
  }, [warehousesData]);

  const columns = useMemo<ColumnDef<Location>[]>(() => [
    { accessorKey: 'code', header: 'ط§ظ„ظƒظˆط¯', enableSorting: true },
    { accessorKey: 'name', header: 'ط§ظ„ط§ط³ظ…', enableSorting: true },
    {
      id: 'warehouse',
      header: 'ط§ظ„ظ…ط³طھظˆط¯ط¹',
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? row.original.warehouseId,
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
  ], [canWrite, openEdit, warehouseMap]);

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

  const detailsFields: DetailField[] = detailsLocation ? [
    { label: 'ط§ظ„ظƒظˆط¯', value: detailsLocation.code },
    { label: 'ط§ظ„ط§ط³ظ…', value: detailsLocation.name },
    { label: 'ط§ظ„ظ…ط³طھظˆط¯ط¹', value: warehouseMap[detailsLocation.warehouseId] ?? detailsLocation.warehouseId },
    { label: 'ظ…ظ„ط§ط­ط¸ط§طھ', value: detailsLocation.notes ?? '-' },
    { label: 'ط§ظ„ط­ط§ظ„ط©', value: <StatusBadge status={detailsLocation.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <PageTemplate<Location>
      title="ط§ظ„ط£ظ…ط§ظƒظ†"
      description="ط¥ط¯ط§ط±ط© ط£ظ…ط§ظƒظ† ط§ظ„طھط®ط²ظٹظ† ط¯ط§ط®ظ„ ط§ظ„ظ…ط³طھظˆط¯ط¹ط§طھ"
      createLabel="ط¥ط¶ط§ظپط© ظ…ظƒط§ظ†"
      dialogTitle={editingId ? 'طھط¹ط¯ظٹظ„ ظ…ظƒط§ظ†' : 'ط¥ط¶ط§ظپط© ظ…ظƒط§ظ†'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <SelectField label="ط§ظ„ظ…ط³طھظˆط¯ط¹" options={warehouseOptions} placeholder="ط§ط®طھط± ط§ظ„ظ…ط³طھظˆط¯ط¹..." error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} />
          <TextField label="ط§ظ„ظƒظˆط¯" error={form.formState.errors.code?.message} {...form.register('code')} />
          <TextField label="ط§ظ„ط§ط³ظ…" error={form.formState.errors.name?.message} {...form.register('name')} />
          <TextAreaField label="ظ…ظ„ط§ط­ط¸ط§طھ" error={form.formState.errors.notes?.message} {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="ط­ط°ظپ ط§ظ„ظ…ظƒط§ظ†"
      confirmDescription="ط³ظٹطھظ… ط­ط°ظپ ظ‡ط°ط§ ط§ظ„ظ…ظƒط§ظ†. ظٹظ…ظƒظ† ط§ط³طھط¹ط§ط¯طھظ‡ ظ„ط§ط­ظ‚ط§ظ‹."
      confirmLabel="ط­ط°ظپ"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="ط¨ط­ط« ظپظٹ ط§ظ„ط£ظ…ط§ظƒظ†..."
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
          title={detailsLocation?.name ?? 'طھظپط§طµظٹظ„ ط§ظ„ظ…ظƒط§ظ†'}
          fields={detailsFields}
        />
      }
    />
  );
}
