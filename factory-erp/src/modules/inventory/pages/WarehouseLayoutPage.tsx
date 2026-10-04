import { useState, useMemo, useEffect, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useWarehouseZoneList, useWarehouseBinList, useCreateWarehouseZone, useCreateWarehouseBin } from '../hooks/useInventory';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { warehouseOption, zoneOption } from '../../../lib/selectLabels';
import type { WarehouseZone, WarehouseBin, ZoneType } from '../../../types/firebase';

const zoneTypeOptions = [
  { value: 'storage', label: 'تخزين' },
  { value: 'receiving', label: 'استلام' },
  { value: 'shipping', label: 'شحن' },
  { value: 'quarantine', label: 'حجر صحي' },
  { value: 'picking', label: 'التقاط' },
  { value: 'staging', label: 'تحضير' },
];

export default function WarehouseLayoutPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [, setPageCursors] = useState<Record<number, unknown>>({});
  const [activeTab, setActiveTab] = useState<'zones' | 'bins'>('zones');
  const [zoneFormOpen, setZoneFormOpen] = useState(false);
  const [binFormOpen, setBinFormOpen] = useState(false);
  const [zoneForm, setZoneForm] = useState({ name: '', code: '', warehouseId: '', type: '', description: '' });
  const [binForm, setBinForm] = useState({ name: '', code: '', zoneId: '', warehouseId: '', aisle: '', rack: '', shelf: '' });
  const [formError, setFormError] = useState('');

  const [pageSize, setPageSize] = useState(20);
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('warehouses:write');

  const { data: zonesData, isLoading: zonesLoading, error: zonesError, refetch: refetchZones } = useWarehouseZoneList({
    search: search || undefined,
    limit: pageSize,
  });

  const { data: binsData, isLoading: binsLoading, error: binsError, refetch: refetchBins } = useWarehouseBinList({
    search: search || undefined,
    limit: pageSize,
  });

  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });

  const createZoneMutation = useCreateWarehouseZone();
  const createBinMutation = useCreateWarehouseBin();

  useEffect(() => {
    if (zonesData?.lastCursor && !zonesLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: zonesData.lastCursor }));
    }
  }, [zonesData?.lastCursor, page, zonesLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setPage(0);
    setPageCursors({});
  }, []);

  const handleCreateZone = async () => {
    if (!zoneForm.name || !zoneForm.code || !zoneForm.warehouseId || !zoneForm.type) {
      setFormError('الاسم والكود والمستودع والنوع مطلوبون');
      return;
    }
    try {
      await createZoneMutation.mutateAsync({
        name: zoneForm.name,
        code: zoneForm.code,
        warehouseId: zoneForm.warehouseId,
        type: zoneForm.type as ZoneType,
        description: zoneForm.description || undefined,
      });
      setZoneFormOpen(false);
      setZoneForm({ name: '', code: '', warehouseId: '', type: '', description: '' });
      setFormError('');
    } catch {
      setFormError('فشل في إنشاء المنطقة');
    }
  };

  const handleCreateBin = async () => {
    if (!binForm.name || !binForm.code || !binForm.zoneId || !binForm.warehouseId) {
      setFormError('الاسم والكود والمنطقة والمستودع مطلوبون');
      return;
    }
    try {
      await createBinMutation.mutateAsync({
        name: binForm.name,
        code: binForm.code,
        zoneId: binForm.zoneId,
        warehouseId: binForm.warehouseId,
        aisle: binForm.aisle || undefined,
        rack: binForm.rack || undefined,
        shelf: binForm.shelf || undefined,
      });
      setBinFormOpen(false);
      setBinForm({ name: '', code: '', zoneId: '', warehouseId: '', aisle: '', rack: '', shelf: '' });
      setFormError('');
    } catch {
      setFormError('فشل في إنشاء الرف');
    }
  };

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const zoneOptions = useMemo(() => (zonesData?.data ?? []).map((z) => zoneOption(z)), [zonesData]);

  const warehouseNameById = useMemo(() => new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const)), [warehousesData]);

  const zoneNameById = useMemo(() => new Map((zonesData?.data ?? []).map((z) => [z.id, z.name] as const)), [zonesData]);

  const zoneColumns = useMemo<ColumnDef<WarehouseZone>[]>(() => [
    { accessorKey: 'code', header: 'الكود' },
    { accessorKey: 'name', header: 'الاسم' },
    { accessorKey: 'warehouseId', header: 'المستودع', cell: ({ row }) => warehouseNameById.get(row.original.warehouseId) ?? '—' },
    { accessorKey: 'type', header: 'النوع', cell: ({ row }) => <StatusBadge status={row.original.type} /> },
    { accessorKey: 'capacity', header: 'السعة', cell: ({ row }) => row.original.capacity || 'غير محدود' },
    { accessorKey: 'isActive', header: 'الحالة', cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} /> },
  ], [warehouseNameById]);

  const binColumns = useMemo<ColumnDef<WarehouseBin>[]>(() => [
    { accessorKey: 'code', header: 'الكود' },
    { accessorKey: 'name', header: 'الاسم' },
    { accessorKey: 'warehouseId', header: 'المستودع', cell: ({ row }) => warehouseNameById.get(row.original.warehouseId) ?? '—' },
    { accessorKey: 'zoneId', header: 'المنطقة', cell: ({ row }) => zoneNameById.get(row.original.zoneId) ?? '—' },
    {
      id: 'location', header: 'الموقع',
      cell: ({ row }) => [row.original.aisle, row.original.rack, row.original.shelf].filter(Boolean).join(' / ') || 'غير متوفر',
    },
    { accessorKey: 'isActive', header: 'الحالة', cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} /> },
  ], [warehouseNameById, zoneNameById]);

  const zoneTable = useReactTable({
    data: zonesData?.data ?? [],
    columns: zoneColumns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: zonesData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const binTable = useReactTable({
    data: binsData?.data ?? [],
    columns: binColumns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: binsData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = (activeTab === 'zones' ? zonesData?.hasMore : binsData?.hasMore) ? page + 2 : page + 1;

  return (
    <EntityPageLayout
      title="تخطيط المستودع"
      description="عرض المناطق والأرفف داخل المستودعات"
      actions={canWrite ? (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => { const autoCode = nextCode((zonesData?.data ?? []).map((z) => z.code), { prefix: 'Z' }); setZoneForm({ name: '', code: autoCode, warehouseId: '', type: '', description: '' }); setFormError(''); setZoneFormOpen(true); }} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            إضافة منطقة
          </button>
          <button onClick={() => { const autoCode = nextCode((binsData?.data ?? []).map((b) => b.code), { prefix: 'BIN' }); setBinForm({ name: '', code: autoCode, zoneId: '', warehouseId: '', aisle: '', rack: '', shelf: '' }); setFormError(''); setBinFormOpen(true); }} className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground">
            إضافة رف
          </button>
        </div>
      ) : undefined}
    >
      {/* B38 — the zone/bin tab pair is a `flex gap-2` row that could not wrap;
          with a two-digit count appended to each label it overflowed a 272px
          content column. */}
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          onClick={() => setActiveTab('zones')}
          className={`inline-flex h-9 items-center justify-center rounded-md px-4 py-2 text-sm font-medium ${activeTab === 'zones' ? 'bg-primary text-primary-foreground' : 'border border-input bg-background hover:bg-accent hover:text-accent-foreground'}`}
        >
           المناطق ({zonesData?.data?.length ?? 0})
        </button>
        <button
          onClick={() => setActiveTab('bins')}
          className={`inline-flex h-9 items-center justify-center rounded-md px-4 py-2 text-sm font-medium ${activeTab === 'bins' ? 'bg-primary text-primary-foreground' : 'border border-input bg-background hover:bg-accent hover:text-accent-foreground'}`}
        >
           الأرفف ({binsData?.data?.length ?? 0})
        </button>
      </div>

      {activeTab === 'zones' ? (
        <>
          <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المناطق..." />
          <DataTable table={zoneTable} isLoading={zonesLoading} error={zonesError instanceof Error ? zonesError : null} onRefresh={refetchZones} />
        </>
      ) : (
        <>
          <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في الأرفف..." />
          <DataTable table={binTable} isLoading={binsLoading} error={binsError instanceof Error ? binsError : null} onRefresh={refetchBins} />
        </>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={handlePageSizeChange}
      />

      <FormDialog
        open={zoneFormOpen}
        onOpenChange={(open) => { setZoneFormOpen(open); if (!open) setFormError(''); }}
        title="إنشاء منطقة"
        onSave={handleCreateZone}
        isLoading={createZoneMutation.isPending}
      >
        <TextField label="اسم المنطقة" value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} placeholder="مثال: التخزين الرئيسي" />
        <TextField label="كود المنطقة" value={zoneForm.code} onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value })} placeholder="مثال: A" disabled title="يُنشأ تلقائياً" />
        <SelectField label="المستودع" options={warehouseOptions} value={zoneForm.warehouseId} onChange={(e) => setZoneForm({ ...zoneForm, warehouseId: e.target.value })} placeholder="اختر المستودع" />
        <SelectField label="نوع المنطقة" options={zoneTypeOptions} value={zoneForm.type} onChange={(e) => setZoneForm({ ...zoneForm, type: e.target.value })} placeholder="اختر النوع" />
        <TextField label="الوصف" value={zoneForm.description} onChange={(e) => setZoneForm({ ...zoneForm, description: e.target.value })} placeholder="الوصف (اختياري)" />
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>

      <FormDialog
        open={binFormOpen}
        onOpenChange={(open) => { setBinFormOpen(open); if (!open) setFormError(''); }}
        title="إنشاء رف"
        onSave={handleCreateBin}
        isLoading={createBinMutation.isPending}
      >
        <TextField label="اسم الرف" value={binForm.name} onChange={(e) => setBinForm({ ...binForm, name: e.target.value })} placeholder="مثال: A-01-03" />
        <TextField label="كود الرف" value={binForm.code} onChange={(e) => setBinForm({ ...binForm, code: e.target.value })} placeholder="مثال: A0103" disabled title="يُنشأ تلقائياً" />
        <SelectField label="المنطقة" options={zoneOptions} value={binForm.zoneId} onChange={(e) => setBinForm({ ...binForm, zoneId: e.target.value })} placeholder="اختر المنطقة" />
        <SelectField label="المستودع" options={warehouseOptions} value={binForm.warehouseId} onChange={(e) => setBinForm({ ...binForm, warehouseId: e.target.value })} placeholder="اختر المستودع" />
        {/*
          B38 — `grid-cols-3` (الممر / الرف / السلة) had no responsive variant.
          Inside a `max-w-lg` FormDialog at a 320px viewport each track was 69px,
          leaving ~45px of usable typing space per field, and the native text
          input clipped its own value. One column per field below `sm`.
        */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label="الممر" value={binForm.aisle} onChange={(e) => setBinForm({ ...binForm, aisle: e.target.value })} placeholder="الممر" />
          <TextField label="الرف" value={binForm.rack} onChange={(e) => setBinForm({ ...binForm, rack: e.target.value })} placeholder="الرف" />
          <TextField label="السلة" value={binForm.shelf} onChange={(e) => setBinForm({ ...binForm, shelf: e.target.value })} placeholder="السلة" />
        </div>
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>
    </EntityPageLayout>
  );
}
