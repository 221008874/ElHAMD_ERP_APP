import { useState, useMemo, useEffect, useCallback } from 'react';
import { useReactTable, getCoreRowModel, type ColumnDef } from '@tanstack/react-table';
import { useRoutingList, useCreateRouting, useAvailableWorkCenters } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { productOption, workCenterOption, warehouseOption } from '../../../lib/selectLabels';
import type { ProductionRouting, RoutingStep } from '../../../types/firebase';

export default function RoutingsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [, setPageCursors] = useState<Record<number, unknown>>({});
  const [formOpen, setFormOpen] = useState(false);
  const [stepsFormOpen, setStepsFormOpen] = useState(false);
  const [form, setForm] = useState({ productId: '', name: '', version: '1.0', notes: '', plantId: '', effectiveFrom: '', effectiveTo: '' });
  const [steps, setSteps] = useState<Array<{ name: string; workCenterId: string; setupTimeMinutes: string; runTimeMinutes: string }>>([]);
  const [formError, setFormError] = useState('');

  const pageSize = 20;
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const { warehousesMap } = useReferenceData();

  const { data: listData, isLoading, error, refetch } = useRoutingList({
    search: search || undefined,
    limit: pageSize,
  });

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: workCentersData } = useAvailableWorkCenters();
  const createMutation = useCreateRouting();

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

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const workCenterOptions = useMemo(() => (workCentersData ?? []).map((wc) => workCenterOption(wc)), [workCentersData]);

  const handleCreateBasic = () => {
    if (!form.productId || !form.name || !form.version) {
      setFormError('المنتج والاسم والإصدار مطلوبة');
      return;
    }
    setFormError('');
    setSteps([{ name: '', workCenterId: '', setupTimeMinutes: '', runTimeMinutes: '' }]);
    setStepsFormOpen(true);
  };

  const handleAddStep = () => {
    setSteps([...steps, { name: '', workCenterId: '', setupTimeMinutes: '', runTimeMinutes: '' }]);
  };

  const handleRemoveStep = (index: number) => {
    setSteps(steps.filter((_, i) => i !== index));
  };

  const handleStepChange = (index: number, field: string, value: string) => {
    const newSteps = [...steps];
    newSteps[index] = { ...newSteps[index], [field]: value } as typeof steps[number];
    setSteps(newSteps);
  };

  const handleCreateRouting = async () => {
    if (steps.length === 0 || steps.some((s) => !s.name || !s.workCenterId)) {
      setFormError('يجب أن يكون لكل خطوة اسم ومركز عمل');
      return;
    }
    try {
      const routingSteps: RoutingStep[] = steps.map((s, i) => ({
        stepNumber: i + 1,
        name: s.name,
        workCenterId: s.workCenterId,
        setupTimeMinutes: Number(s.setupTimeMinutes) || 0,
        runTimeMinutes: Number(s.runTimeMinutes) || 0,
        quantityPerStep: 1,
      }));

      if (form.effectiveFrom && form.effectiveTo && new Date(form.effectiveTo) <= new Date(form.effectiveFrom)) {
        setFormError('تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية');
        return;
      }
      await createMutation.mutateAsync({
        productId: form.productId,
        name: form.name,
        version: form.version,
        steps: routingSteps,
        notes: form.notes || undefined,
        plantId: form.plantId || undefined,
        effectiveFrom: form.effectiveFrom ? new Date(form.effectiveFrom) : undefined,
        effectiveTo: form.effectiveTo ? new Date(form.effectiveTo) : undefined,
      });
      setFormOpen(false);
      setStepsFormOpen(false);
      setForm({ productId: '', name: '', version: '1.0', notes: '', plantId: '', effectiveFrom: '', effectiveTo: '' });
      setSteps([]);
      setFormError('');
    } catch {
      setFormError('فشل في إنشاء المسار');
    }
  };

  const prodMap = useMemo(() => {
    const m: Record<string, string> = {};
    (productsData?.data ?? []).forEach((p) => { m[p.id] = p.name; });
    return m;
  }, [productsData]);
  const columns = useMemo<ColumnDef<ProductionRouting>[]>(() => [
    { accessorKey: 'name', header: 'الاسم' },
    { accessorKey: 'productId', header: 'المنتج', cell: ({ row }) => prodMap[row.original.productId] ?? row.original.productId.slice(0, 8) },
    { accessorKey: 'version', header: 'الإصدار' },
    {
      id: 'plant' as const, header: 'المصنع',
      cell: ({ row }) => {
        const pid = (row.original as { plantId?: string }).plantId;
        return pid ? (warehousesMap.get(pid)?.name ?? pid) : 'عام';
      },
    },
    {
      id: 'window', header: 'النافذة',
      cell: ({ row }) => {
        const r = row.original as { effectiveFrom?: { toDate?: () => Date }; effectiveTo?: { toDate?: () => Date } };
        const from = r.effectiveFrom?.toDate?.()?.toLocaleDateString() ?? '—';
        const to = r.effectiveTo?.toDate?.()?.toLocaleDateString() ?? '—';
        return from === '—' && to === '—' ? 'دائم' : `${from} ← ${to}`;
      },
    },
    {
      id: 'steps', header: 'الخطوات',
      cell: ({ row }) => `${row.original.steps.length} خطوات`,
    },
    {
      id: 'totalTime', header: 'الوقت الكلي',
      cell: ({ row }) => `${row.original.totalSetupTime + row.original.totalRunTime} دقيقة`,
    },
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <StatusBadge status={row.original.status} /> },
  ], [prodMap, warehousesMap]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <EntityPageLayout
      title="مسارات الإنتاج"
      description="تحديد خطوات وخطوات التصنيع"
      actions={canWrite ? (
        <button onClick={() => { resetForm(); setFormOpen(true); }} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          مسار جديد
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المسارات..." />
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
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title="مسار جديد - معلومات أساسية"
        onSave={handleCreateBasic}
        isLoading={false}
      >
        <SelectField label="المنتج" options={productOptions} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} placeholder="اختر المنتج" />
        <TextField label="اسم المسار" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: عملية التجميع" />
        <TextField label="الإصدار" value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} placeholder="مثال: 1.0" />
        <SelectField label="المصنع (اختياري)" options={[{ value: '', label: 'عام — كل المصانع' }, ...[...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name }))]} value={form.plantId} onChange={(e) => setForm({ ...form, plantId: e.target.value })} />
        <div className="grid grid-cols-2 gap-4">
          <TextField label="ساري من" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
          <TextField label="ساري حتى" type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} />
        </div>
        <TextField label="ملاحظات" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="ملاحظات اختيارية" />
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>

      <FormDialog
        open={stepsFormOpen}
        onOpenChange={(open) => { setStepsFormOpen(open); if (!open) { setFormError(''); setSteps([]); } }}
        title="تحديد خطوات المسار"
        onSave={handleCreateRouting}
        isLoading={createMutation.isPending}
        size="lg"
      >
        <div className="space-y-4">
          {steps.map((step, index) => (
            <div key={index} className="rounded-md border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">خطوة {index + 1}</span>
                {steps.length > 1 && (
                  <button type="button" onClick={() => handleRemoveStep(index)} className="text-sm text-destructive hover:underline">إزالة</button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-4">
                <TextField label="اسم الخطوة" value={step.name} onChange={(e) => handleStepChange(index, 'name', e.target.value)} placeholder="مثال: القطع" />
                <SelectField label="مركز العمل" options={workCenterOptions} value={step.workCenterId} onChange={(e) => handleStepChange(index, 'workCenterId', e.target.value)} placeholder="اختر مركز العمل" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <TextField label="وقت الإعداد (دقيقة)" type="number" value={step.setupTimeMinutes} onChange={(e) => handleStepChange(index, 'setupTimeMinutes', e.target.value)} placeholder="10" />
                <TextField label="وقت التشغيل (دقيقة)" type="number" value={step.runTimeMinutes} onChange={(e) => handleStepChange(index, 'runTimeMinutes', e.target.value)} placeholder="30" />
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={handleAddStep}
            className="w-full rounded-md border border-dashed p-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            + إضافة خطوة
          </button>
        </div>
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>
    </EntityPageLayout>
  );

  function resetForm() {
    setForm({ productId: '', name: '', version: '1.0', notes: '', plantId: '', effectiveFrom: '', effectiveTo: '' });
    setFormError('');
  }
}
