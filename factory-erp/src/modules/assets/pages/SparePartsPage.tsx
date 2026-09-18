import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useSparePartList, useCreateSparePart, useSparePartUsageList } from '../hooks/useAsset';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { unitOptions } from '../../../components/forms/unitOptions';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { supplierOption } from '../../../lib/selectLabels';
import type { SparePart } from '../../../types/firebase';

const sparePartColumnHelper = createColumnHelper<SparePart>();

const categoryOptions = [
  { value: 'mechanical', label: 'ميكانيكي' },
  { value: 'electrical', label: 'كهربائي' },
  { value: 'hydraulic', label: 'هيدروليكي' },
  { value: 'pneumatic', label: 'هوائي' },
  { value: 'electronic', label: 'إلكتروني' },
  { value: 'consumable', label: 'مستهلك' },
  { value: 'other', label: 'أخرى' },
];

export default function SparePartsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('assets:write');
  const [showLowStock, setShowLowStock] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [form, setForm] = useState({
    code: '', name: '', description: '', category: 'mechanical',
    stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs',
    unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '',
  });
  const [formError, setFormError] = useState('');

  const { data: parts, isLoading } = useSparePartList({ lowStock: showLowStock || undefined });
  const { data: supplierList } = useSupplierList({ pageSize: 500 });

  const supplierOptions = useMemo(() => {
    const rows = supplierList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((s) => supplierOption(s))];
  }, [supplierList]);

  const handleSupplierPick = (supplierId: string) => {
    const s = (supplierList?.data ?? []).find((x) => x.id === supplierId);
    setForm((f) => ({ ...f, supplierId, supplierName: s?.name ?? '' }));
  };
  const { data: allUsage } = useSparePartUsageList({ limit: 1000 });
  const createMutation = useCreateSparePart();

  const usageStats = useMemo(() => {
    const stats: Record<string, { totalUsed: number; workOrderCount: number }> = {};
    for (const u of allUsage ?? []) {
      const entry = stats[u.sparePartId] ?? (stats[u.sparePartId] = { totalUsed: 0, workOrderCount: 0 });
      entry.totalUsed += u.quantityUsed;
      entry.workOrderCount += 1;
    }
    return stats;
  }, [allUsage]);

  const openCreate = () => {
    const autoCode = nextCode((parts ?? []).map((p) => p.code), { prefix: 'SP' });
    setForm({ code: autoCode, name: '', description: '', category: 'mechanical', stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs', unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '' });
    setFormError('');
    setFormOpen(true);
  };

  const handleCreate = async () => {
    if (!form.code || !form.name || !form.stockQuantity || !form.unitCost) {
      setFormError('الكود والاسم والكمية والتكلفة مطلوبة');
      return;
    }
    try {
      await createMutation.mutateAsync({
        code: form.code, name: form.name, description: form.description || undefined,
        category: form.category as SparePart['category'],
        stockQuantity: Number(form.stockQuantity), minimumStock: Number(form.minimumStock) || 0,
        reorderQuantity: Number(form.reorderQuantity) || 0, unit: form.unit,
        unitCost: Number(form.unitCost),
        supplierId: form.supplierId || undefined,
        supplierName: form.supplierName || undefined,
        leadTimeDays: form.leadTimeDays ? Number(form.leadTimeDays) : undefined,
        storageLocation: form.storageLocation || undefined,
      });
      setFormOpen(false);
      setForm({ code: '', name: '', description: '', category: 'mechanical', stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs', unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '' });
    } catch { setFormError('فشل في إنشاء قطعة غيار'); }
  };

  const isLowStock = (p: SparePart) => p.stockQuantity <= p.minimumStock;

  const columns = [
    sparePartColumnHelper.accessor('code', {
      header: 'الكود',
      cell: (info) => <span className="font-medium">{info.getValue()}</span>,
    }),
    sparePartColumnHelper.accessor('name', {
      header: 'الاسم',
      cell: (info) => info.getValue(),
    }),
    sparePartColumnHelper.accessor('category', {
      header: 'الفئة',
      cell: (info) => <span className="capitalize">{info.getValue()}</span>,
    }),
    sparePartColumnHelper.accessor('stockQuantity', {
      header: 'المخزون',
      cell: (info) => {
        const p = info.row.original;
        return (
          <span className={`font-medium ${isLowStock(p) ? 'text-red-600' : ''}`}>{info.getValue()} {p.unit}</span>
        );
      },
    }),
    sparePartColumnHelper.accessor('minimumStock', {
      header: 'الحد الأدنى',
      cell: (info) => <span>{info.getValue()} {info.row.original.unit}</span>,
    }),
    sparePartColumnHelper.accessor('reorderQuantity', {
      header: 'إعادة الطلب',
      cell: (info) => <span>{info.getValue()} {info.row.original.unit}</span>,
    }),
    sparePartColumnHelper.accessor('unitCost', {
      header: 'تكلفة الوحدة',
      cell: (info) => info.getValue().toLocaleString(),
    }),
    sparePartColumnHelper.accessor((p) => p.supplierName ?? '', {
      id: 'supplier',
      header: 'المورد',
      cell: (info) => info.getValue() || '-',
    }),
    sparePartColumnHelper.accessor((p) => p.storageLocation ?? '', {
      id: 'storageLocation',
      header: 'الموقع',
      cell: (info) => info.getValue() || '-',
    }),
    sparePartColumnHelper.display({
      id: 'usage',
      header: 'الاستهلاك',
      cell: (info) => {
        const p = info.row.original;
        const usage = usageStats[p.id];
        return usage ? (
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{usage.totalUsed} {p.unit}</span>
            <Link
              to="/assets/work-orders"
              className="text-xs text-blue-600 hover:underline dark:text-blue-400"
              title={`${usage.workOrderCount} أوامر عمل`}
            >
              {usage.workOrderCount} أمر عمل
            </Link>
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    }),
    sparePartColumnHelper.display({
      id: 'generalStock',
      header: 'المخزون العام',
      cell: (info) => {
        const p = info.row.original;
        return p.linkedProductId ? (
          <Link
            to={`/inventory/stock-levels`}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 dark:hover:bg-emerald-900"
          >
            عرض المخزون
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: parts ?? [],
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  return (
    <EntityPageLayout
      title="مخزون قطع الغيار"
      description="إدارة قطع الغيار وتتبع مستويات المخزون"
      actions={canWrite && (
        <button onClick={openCreate} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">قطعة جديدة</button>
      )}
    >
      <div className="space-y-4">
        <div className="flex gap-3 items-center">
          <button
            onClick={() => setShowLowStock(!showLowStock)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium border ${showLowStock ? 'bg-red-50 border-red-300 text-red-700 dark:bg-red-950 dark:border-red-700 dark:text-red-300' : 'bg-card hover:bg-accent'}`}
          >
            {showLowStock ? 'عرض المخزون المنخفض' : 'عرض المخزون المنخفض'}
          </button>
        </div>

        <DataTable
          table={table}
          isLoading={isLoading}
          ariaLabel="جدول مخزون قطع الغيار"
          emptyMessage="لم يتم العثور على قطع غيار."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={(parts ?? []).length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      </div>

      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="قطعة غيار جديدة" onSave={handleCreate} saveLabel="إنشاء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="كود القطعة" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} required disabled title="يُنشأ تلقائياً" />
        <TextField label="الاسم" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        <TextField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="الفئة" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} options={categoryOptions} />
        <TextField label="كمية المخزون" type="number" value={form.stockQuantity} onChange={(e) => setForm((f) => ({ ...f, stockQuantity: e.target.value }))} required />
        <TextField label="الحد الأدنى للمخزون" type="number" value={form.minimumStock} onChange={(e) => setForm((f) => ({ ...f, minimumStock: e.target.value }))} />
        <TextField label="كمية إعادة الطلب" type="number" value={form.reorderQuantity} onChange={(e) => setForm((f) => ({ ...f, reorderQuantity: e.target.value }))} />
        <SelectField label="الوحدة" options={unitOptions} value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} />
        <TextField label="تكلفة الوحدة" type="number" value={form.unitCost} onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))} required />
        <SelectField label="المورد" options={supplierOptions} value={form.supplierId} onChange={(e) => handleSupplierPick(e.target.value)} />
        <TextField label="مدة التسليم (أيام)" type="number" value={form.leadTimeDays} onChange={(e) => setForm((f) => ({ ...f, leadTimeDays: e.target.value }))} />
        <TextField label="موقع التخزين" value={form.storageLocation} onChange={(e) => setForm((f) => ({ ...f, storageLocation: e.target.value }))} />
      </FormDialog>
    </EntityPageLayout>
  );
}
