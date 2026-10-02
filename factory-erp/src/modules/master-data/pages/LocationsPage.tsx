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
import { useLocationList, useLocation, useCreateLocation, useUpdateLocation, useDeleteLocation } from '../../../hooks/useLocations';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { locationFormSchema, type LocationFormData } from '../../../schemas/locationSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import { toUserMessage } from '../../../lib/errorMessages';
import { warehouseOption } from '../../../lib/selectLabels';
import type { Location } from '../../../types/firebase/locations';

import { useToast } from '../../../components/feedback/toast/Toast';

export default function LocationsPage() {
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
  const canWrite = hasPermission('locations:write');

  const { data: listData, isLoading, error, refetch } = useLocationList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsLocation } = useLocation(detailsId);
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });

  const createMutation = useCreateLocation();
  const updateMutation = useUpdateLocation();
  const deleteMutation = useDeleteLocation();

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

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const form = useForm<LocationFormData>({
    resolver: zodResolver(locationFormSchema),
    defaultValues: { warehouseId: '', code: '', name: '', notes: '' },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((l) => l.code), { prefix: 'LOC' });
    form.reset({ warehouseId: '', code: autoCode, name: '', notes: '' });
    setFormOpen(true);
  }, [form, listData]);

  const openEdit = useCallback((loc: Location) => {
    setEditingId(loc.id);
    form.reset({ warehouseId: loc.warehouseId, code: loc.code, name: loc.name, notes: loc.notes ?? '' });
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
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ الموقع.' });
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
        toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حفظ الموقع.' });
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حذف الموقع.' });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const warehouseMap = useMemo(() => {
    const map: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { map[w.id] = w.name; });
    return map;
  }, [warehousesData]);

  /**
   * C14 — never show a raw Firestore document id as cell content.
   *
   * `warehouseMap` is built from a single 200-row page, so a location pointing
   * at a warehouse outside it used to render the raw 20-character id where the
   * warehouse NAME belongs — and that same fallback leaked the id into the
   * delete-confirmation prose. The name is shown when known, `—` when not, and
   * the id stays recoverable in the `title` tooltip.
   */
  const warehouseLabelOf = useCallback(
    (id: string | undefined | null): { label: string; title: string | undefined } => {
      const known = id ? warehouseMap[id] : undefined;
      if (known) return { label: known, title: undefined };
      return { label: '—', title: id || undefined };
    },
    [warehouseMap],
  );

  const columns = useMemo<ColumnDef<Location>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    {
      id: 'warehouse',
      header: 'المستودع',
      cell: ({ row }) => {
        const { label, title } = warehouseLabelOf(row.original.warehouseId);
        return title
          ? <span title={title} className="block max-w-[180px] truncate">{label}</span>
          : label;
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
      // E3: three inline `h-8` text buttons ≈150px in a non-wrapping row → the
      // shared, portalled `ActionsMenu` (one 40px trigger, one menu item each).
      cell: ({ row }) => {
        const location = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(location.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(location) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(location.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, warehouseLabelOf]);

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

  const detailsFields: DetailField[] = detailsLocation ? [
    { label: 'الكود', value: detailsLocation.code },
    { label: 'الاسم', value: detailsLocation.name },
    { label: 'المستودع', value: warehouseLabelOf(detailsLocation.warehouseId).label },
    { label: 'ملاحظات', value: detailsLocation.notes ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsLocation.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // Display-only: name + warehouse context + consequence. Stock/zone usage is
  // NOT loaded on this page (blocked: no stock or zone query here), so the
  // dialog states that explicitly instead of implying a check.
  const deleteLocation = (listData?.data ?? []).find((l) => l.id === deleteId) ?? null;
  const deleteDescription = deleteLocation
    ? `سيتم حذف المكان "${deleteLocation.name}" (${deleteLocation.code}) في مستودع "${warehouseLabelOf(deleteLocation.warehouseId).label}". قد يحتوي على مخزون أو مناطق مرتبطة — تحقق قبل الحذف (غير معروض هنا). يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المكان. يمكن استعادته لاحقاً.';

  return (
    <PageTemplate<Location>
      title="الأماكن"
      description="إدارة أماكن التخزين داخل المستودعات"
      createLabel="إضافة مكان"
      dialogTitle={editingId ? 'تعديل مكان' : 'إضافة مكان'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <SelectField label="المستودع" options={warehouseOptions} placeholder="اختر المستودع..." error={form.formState.errors.warehouseId?.message} {...form.register('warehouseId')} />
          <TextField label="الكود" error={form.formState.errors.code?.message} {...form.register('code')} title="يُنشأ تلقائياً، ويمكنك تعديله" />
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف المكان"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في الأماكن..."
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
          title={detailsLocation?.name ?? 'تفاصيل المكان'}
          fields={detailsFields}
        />
      }
    />
  );
}
