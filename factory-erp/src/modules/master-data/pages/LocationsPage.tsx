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
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    {
      id: 'warehouse',
      header: 'المستودع',
      cell: ({ row }) => warehouseMap[row.original.warehouseId] ?? row.original.warehouseId,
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
    { label: 'الكود', value: detailsLocation.code },
    { label: 'الاسم', value: detailsLocation.name },
    { label: 'المستودع', value: warehouseMap[detailsLocation.warehouseId] ?? detailsLocation.warehouseId },
    { label: 'ملاحظات', value: detailsLocation.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsLocation.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <EntityPageLayout
      title="الأماكن"
      description="إدارة أماكن التخزين داخل المستودعات"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">إضافة مكان</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الأماكن..." />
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
        title={editingId ? 'تعديل مكان' : 'إضافة مكان'}
        onSave={handleSave}
        isLoading={mutationLoading}
      >
        <SelectField label="المستودع" options={warehouseOptions} placeholder="اختر المستودع..." error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} />
        <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} />
        <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
        <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} />
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المكان"
        description="سيتم حذف هذا المكان. يمكن استعادته لاحقاً."
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsLocation?.name ?? 'تفاصيل المكان'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
