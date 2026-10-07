import { useState, useMemo, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useRoutingList, useCreateRouting, useActivateRouting, useAvailableWorkCenters } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useToast } from '../../../components/feedback/toast/Toast';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { productOption, workCenterOption, warehouseOption } from '../../../lib/selectLabels';
import { fmtCurrency as fmtCurrencyAr, fmtTimestamp } from '../../../lib/arLocale';
import type { ProductionRouting, ProductionRoutingListParams, RoutingStep } from '../../../types/firebase';
import { toUserMessage } from '../../../lib/errorMessages';

const statusOptions = [
  { value: '', label: 'جميع الحالات' },
  { value: 'draft', label: 'مسودة' },
  { value: 'active', label: 'نشط' },
  { value: 'archived', label: 'مؤرشف' },
];

const emptyForm = () => ({
  productId: '', name: '', version: '1.0', notes: '', plantId: '', effectiveFrom: '', effectiveTo: '',
  standardMaterialCostPerUnit: '', standardLaborCostPerUnit: '', standardOverheadCostPerUnit: '', estimatedCostPerUnit: '',
});

function parseCostField(label: string, raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} يجب أن تكون رقماً غير سالب`);
  }
  return value;
}

export default function RoutingsPage() {
  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only; absent param keeps the default.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [status, setStatus] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [stepsFormOpen, setStepsFormOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form, setForm] = useState({
    productId: '', name: '', version: '1.0', notes: '', plantId: '', effectiveFrom: '', effectiveTo: '',
    standardMaterialCostPerUnit: '', standardLaborCostPerUnit: '', standardOverheadCostPerUnit: '', estimatedCostPerUnit: '',
  });
  const [steps, setSteps] = useState<Array<{ name: string; workCenterId: string; setupTimeMinutes: string; runTimeMinutes: string }>>([]);
  const [formError, setFormError] = useState('');

  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const fmtCurrency = useFormatCurrency();
  const { toast } = useToast();
  const { warehousesMap } = useReferenceData();

  // The cursor for the page being shown. Without it the service could only ever
  // return the FIRST `limit` rows, so every page rendered identical rows and
  // routing #21 was unreachable.
  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useRoutingList({
    search: search || undefined,
    status: (status || undefined) as ProductionRoutingListParams['status'],
    limit: pageSize,
    cursor,
  });

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: workCentersData } = useAvailableWorkCenters();
  const createMutation = useCreateRouting();
  const activateMutation = useActivateRouting();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
    setExpandedId(null);
  }, []);

  const handleStatusChange = useCallback((value: string) => {
    setStatus(value);
    setPage(0);
    setPageCursors({});
    setExpandedId(null);
  }, []);

  const handleActivate = useCallback(async (routing: ProductionRouting) => {
    try {
      await activateMutation.mutateAsync(routing.id);
      toast({ type: 'success', title: 'تم', description: `تم تفعيل المسار «${routing.name}».` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تفعيل المسار.' }) });
    }
  }, [activateMutation, toast]);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const workCenterOptions = useMemo(() => (workCentersData ?? []).map((wc) => workCenterOption(wc)), [workCentersData]);

  const handleCreateBasic = () => {
    if (!form.productId || !form.name || !form.version) {
      setFormError('المنتج والاسم والإصدار مطلوبة');
      return;
    }
    setFormError('');
    setSteps([{ name: '', workCenterId: '', setupTimeMinutes: '', runTimeMinutes: '' }]);
    setFormOpen(false);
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
    let standardMaterialCostPerUnit: number | undefined;
    let standardLaborCostPerUnit: number | undefined;
    let standardOverheadCostPerUnit: number | undefined;
    let estimatedCostPerUnit: number | undefined;
    try {
      standardMaterialCostPerUnit = parseCostField('تكلفة المواد القياسية', form.standardMaterialCostPerUnit);
      standardLaborCostPerUnit = parseCostField('تكلفة الأجور القياسية', form.standardLaborCostPerUnit);
      standardOverheadCostPerUnit = parseCostField('تكلفة النفقات العامة القياسية', form.standardOverheadCostPerUnit);
      estimatedCostPerUnit = parseCostField('التكلفة التقديرية للوحدة', form.estimatedCostPerUnit);
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'قيمة تكلفة غير صالحة' }));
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
        standardMaterialCostPerUnit,
        standardLaborCostPerUnit,
        standardOverheadCostPerUnit,
        estimatedCostPerUnit,
        notes: form.notes || undefined,
        plantId: form.plantId || undefined,
        effectiveFrom: form.effectiveFrom ? new Date(form.effectiveFrom) : undefined,
        effectiveTo: form.effectiveTo ? new Date(form.effectiveTo) : undefined,
      });
      setFormOpen(false);
      setStepsFormOpen(false);
      setForm(emptyForm());
      setSteps([]);
      setFormError('');
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء المسار' }));
    }
  };

  const prodMap = useMemo(() => {
    const m: Record<string, { name: string; code: string }> = {};
    (productsData?.data ?? []).forEach((p) => { m[p.id] = { name: p.name, code: p.code }; });
    return m;
  }, [productsData]);
  const wcById = useMemo(() => {
    const m = new Map((workCentersData ?? []).map((wc) => [wc.id, wc] as const));
    return m;
  }, [workCentersData]);
  const expandedRouting = useMemo(
    () => (listData?.data ?? []).find((r) => r.id === expandedId) ?? null,
    [listData, expandedId],
  );
  const stepTotals = useMemo(() => {
    const setup = steps.reduce((s, x) => s + (Number(x.setupTimeMinutes) || 0), 0);
    const run = steps.reduce((s, x) => s + (Number(x.runTimeMinutes) || 0), 0);
    return { setup, run, total: setup + run };
  }, [steps]);
  const columns = useMemo<ColumnDef<ProductionRouting>[]>(() => [
    {
      id: 'expand', header: 'التفاصيل',
      cell: ({ row }) => {
        const isOpen = expandedId === row.original.id;
        return (
          <button
            type="button"
            onClick={() => setExpandedId(isOpen ? null : row.original.id)}
            aria-expanded={isOpen}
            aria-label={isOpen ? 'إخفاء الخطوات' : 'عرض الخطوات'}
            className="rounded-md border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            {isOpen ? 'إخفاء' : 'عرض'}
          </button>
        );
      },
    },
    { accessorKey: 'name', header: 'الاسم' },
    {
      accessorKey: 'productId', header: 'المنتج',
      cell: ({ row }) => {
        const info = prodMap[row.original.productId];
        if (!info) return <span title={row.original.productId}>—</span>;
        return <span title={row.original.productId}>{info.name} <span className="text-xs text-muted-foreground"><bdi dir="ltr">{info.code}</bdi></span></span>;
      },
    },
    { accessorKey: 'version', header: 'الإصدار', meta: { className: 'hidden md:table-cell' } },
    {
      id: 'plant' as const, header: 'المصنع',
      cell: ({ row }) => {
        const pid = (row.original as { plantId?: string }).plantId;
        return pid ? (warehousesMap.get(pid)?.name ?? pid) : 'عام';
      },
      meta: { className: 'hidden lg:table-cell' },
    },
    {
      id: 'window', header: 'النافذة',
      cell: ({ row }) => {
        const r = row.original as { effectiveFrom?: { toDate?: () => Date }; effectiveTo?: { toDate?: () => Date } };
        // `fmtTimestamp` pins the locale to ar-EG (C15): the bare
        // `toDate?.()?.toLocaleDateString()` it replaced followed the *browser*
        // locale, so the same window printed Latin digits on one machine and
        // Arabic-Indic on another.
        const from = r.effectiveFrom ? fmtTimestamp(r.effectiveFrom) : '—';
        const to = r.effectiveTo ? fmtTimestamp(r.effectiveTo) : '—';
        if (from === '—' && to === '—') return 'دائم';
        // C12: `←` (U+2190) is bidi-NEUTRAL, so inside an RTL run it is mirrored
        // and points the wrong way. An explicit flex row keeps `from` on the
        // reading-origin side and the chevron between the operands, in both
        // directions.
        return (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <bdi dir="ltr">{from}</bdi>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="inline-block shrink-0 rtl:scale-x-[-1]"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
            <bdi dir="ltr">{to}</bdi>
          </span>
        );
      },
      // Both operands are dates and the pair must never split across lines.
      meta: { className: 'whitespace-nowrap' },
    },
    {
      id: 'steps', header: 'الخطوات',
      cell: ({ row }) => `${row.original.steps.length} خطوات`,
      meta: { className: 'hidden md:table-cell' },
    },
    {
      id: 'totalTime', header: 'الوقت الكلي',
      cell: ({ row }) => (
        <span title={`تجهيز ${row.original.totalSetupTime} + تشغيل ${row.original.totalRunTime}`}>
          {row.original.totalSetupTime + row.original.totalRunTime} دقيقة
          <span className="ms-1 hidden text-xs text-muted-foreground xl:inline">(تجهيز {row.original.totalSetupTime} + تشغيل {row.original.totalRunTime})</span>
        </span>
      ),
      meta: { className: 'whitespace-nowrap' },
    },
    {
      id: 'estCost', header: 'التكلفة التقديرية/وحدة',
      cell: ({ row }) => row.original.estimatedCostPerUnit > 0 ? <bdi dir="ltr">{fmtCurrency(row.original.estimatedCostPerUnit)}</bdi> : '—',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    },
    {
      id: 'standardCosts', header: 'التكاليف القياسية/وحدة',
      cell: ({ row }) => {
        const r = row.original;
        const parts: string[] = [];
        if (r.standardMaterialCostPerUnit != null) parts.push(`مواد ${fmtCurrency(r.standardMaterialCostPerUnit)}`);
        if (r.standardLaborCostPerUnit != null) parts.push(`أجور ${fmtCurrency(r.standardLaborCostPerUnit)}`);
        if (r.standardOverheadCostPerUnit != null) parts.push(`نفقات ${fmtCurrency(r.standardOverheadCostPerUnit)}`);
        return parts.length > 0 ? parts.join(' · ') : '—';
      },
      meta: { className: 'hidden xl:table-cell' },
    },
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <StatusBadge status={row.original.status} /> },
    {
      id: 'actions', header: 'إجراءات',
      cell: ({ row }) => {
        const r = row.original;
        return (
          // `flex-wrap` so a second inline action can never widen the cell
          // (E11), and the bare text button becomes a 44px touch target
          // instead of ~14px of underlined text.
          <div className="flex flex-wrap items-center gap-2">
            {r.status === 'draft' && canWrite && (
              <button
                type="button"
                onClick={() => handleActivate(r)}
                disabled={activateMutation.isPending}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:underline hover:bg-green-500/10 disabled:opacity-50 dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8"
              >
                تفعيل
              </button>
            )}
          </div>
        );
      },
    },
  ], [prodMap, warehousesMap, fmtCurrency, expandedId, canWrite, activateMutation.isPending, handleActivate]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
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
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المسارات...">
        <select
          value={status}
          onChange={(e) => handleStatusChange(e.target.value)}
          aria-label="تصفية حسب الحالة"
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          {statusOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </TableToolbar>
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      {expandedRouting && (
        <div className="rounded-xl border bg-card shadow-sm" aria-label={`خطوات المسار ${expandedRouting.name}`}>
          <div className="border-b px-4 py-3 text-sm font-semibold">خطوات المسار: {expandedRouting.name}</div>
          {expandedRouting.steps.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">لا توجد خطوات مسجلة لهذا المسار</p>
          ) : (
            <div className="overflow-x-auto">
              {/* `min-w-[760px]`: with only `w-full` the browser COMPRESSES the
                  columns to fit instead of engaging the horizontal scroller. */}
              <table className="w-full min-w-[760px] caption-bottom text-sm" aria-label="جدول خطوات المسار">
                <caption className="sr-only">جدول خطوات المسار</caption>
                <thead>
                  <tr className="border-b bg-muted/50">
                    {/* E9: `px-4 py-4`, not `h-12`. A fixed 48px header band
                        against `p-4` (≈52px) body cells is the exact
                        misalignment the shared DataTable removed; it was still
                        present in this hand-rolled table. `whitespace-nowrap`
                        keeps long Arabic headers on one line (D3). */}
                    <th scope="col" className="px-4 py-4 whitespace-nowrap text-start align-middle font-semibold text-muted-foreground">رقم الخطوة</th>
                    <th scope="col" className="px-4 py-4 whitespace-nowrap text-start align-middle font-semibold text-muted-foreground">اسم الخطوة</th>
                    <th scope="col" className="px-4 py-4 whitespace-nowrap text-start align-middle font-semibold text-muted-foreground">مركز العمل</th>
                    <th scope="col" className="px-4 py-4 whitespace-nowrap text-end align-middle font-semibold text-muted-foreground">وقت الإعداد (دقيقة)</th>
                    <th scope="col" className="px-4 py-4 whitespace-nowrap text-end align-middle font-semibold text-muted-foreground">وقت التشغيل (دقيقة)</th>
                  </tr>
                </thead>
                <tbody>
                  {expandedRouting.steps.map((s) => (
                    <tr key={s.stepNumber} className="border-b transition-colors last:border-b-0">
                      <td className="p-4 align-middle text-end tabular-nums">{s.stepNumber}</td>
                      <td className="p-4 align-middle">{s.name}</td>
                      <td className="p-4 align-middle">{s.workCenterName ?? wcById.get(s.workCenterId)?.name ?? '—'}</td>
                      <td className="p-4 align-middle text-end tabular-nums whitespace-nowrap">{s.setupTimeMinutes}</td>
                      <td className="p-4 align-middle text-end tabular-nums whitespace-nowrap">{s.runTimeMinutes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={(p) => { setExpandedId(null); setPage(p); }}
        onPageSizeChange={(n) => {
          setPageSize(n);
          setPage(0);
          // Stored cursors point into the OLD page boundaries; keeping them would
          // silently skip or repeat rows under the new size.
          setPageCursors({});
          setExpandedId(null);
        }}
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="ساري من" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
          <TextField label="ساري حتى" type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="تكلفة المواد القياسية للوحدة" type="number" step="any" value={form.standardMaterialCostPerUnit} onChange={(e) => setForm({ ...form, standardMaterialCostPerUnit: e.target.value })} placeholder="0.00" />
          <TextField label="تكلفة الأجور القياسية للوحدة" type="number" step="any" value={form.standardLaborCostPerUnit} onChange={(e) => setForm({ ...form, standardLaborCostPerUnit: e.target.value })} placeholder="0.00" />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="تكلفة النفقات العامة القياسية للوحدة" type="number" step="any" value={form.standardOverheadCostPerUnit} onChange={(e) => setForm({ ...form, standardOverheadCostPerUnit: e.target.value })} placeholder="0.00" />
          <TextField label="التكلفة التقديرية للوحدة (اختياري)" type="number" step="any" value={form.estimatedCostPerUnit} onChange={(e) => setForm({ ...form, estimatedCostPerUnit: e.target.value })} placeholder="تُحسب من التكاليف القياسية" />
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
          <p className="text-xs text-muted-foreground">الكمية لكل خطوة ثابتة = 1 (لا تُحرَّر هنا).</p>
          {steps.map((step, index) => {
            const wc = step.workCenterId ? wcById.get(step.workCenterId) : undefined;
            const mins = (Number(step.setupTimeMinutes) || 0) + (Number(step.runTimeMinutes) || 0);
            const estCost = wc && mins > 0 ? (mins / 60) * (wc.costPerHour + (wc.overheadRate ?? 0)) : null;
            return (
            <div key={index} className="rounded-md border p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">خطوة {index + 1}</span>
                {steps.length > 1 && (
                  <button type="button" onClick={() => handleRemoveStep(index)} className="text-sm text-destructive hover:underline">إزالة</button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField label="اسم الخطوة" value={step.name} onChange={(e) => handleStepChange(index, 'name', e.target.value)} placeholder="مثال: القطع" />
                <SelectField label="مركز العمل" options={workCenterOptions} value={step.workCenterId} onChange={(e) => handleStepChange(index, 'workCenterId', e.target.value)} placeholder="اختر مركز العمل" />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField label="وقت الإعداد (دقيقة)" type="number" value={step.setupTimeMinutes} onChange={(e) => handleStepChange(index, 'setupTimeMinutes', e.target.value)} placeholder="10" />
                <TextField label="وقت التشغيل (دقيقة)" type="number" value={step.runTimeMinutes} onChange={(e) => handleStepChange(index, 'runTimeMinutes', e.target.value)} placeholder="30" />
              </div>
              {wc && (
                <p className="text-xs text-muted-foreground">
                  {wc.name} — السعة: {wc.capacity} {wc.capacityUnit} • التكلفة: {wc.costPerHour}/ساعة{wc.overheadRate ? ` + ${wc.overheadRate} نفقات` : ''} ({wc.costCurrency})
                  {estCost != null && (
                    // `fmtCurrencyAr` pins the locale (C15); the bare
                    // `toLocaleString(undefined, …)` it replaced followed the
                    // browser locale and mixed numeral systems on one screen.
                    <> • تكلفة الخطوة التقديرية: <bdi dir="ltr" className="font-mono">≈ {fmtCurrencyAr(estCost)} {wc.costCurrency}</bdi></>
                  )}
                </p>
              )}
            </div>
            );
          })}
          <button
            type="button"
            onClick={handleAddStep}
            className="w-full rounded-md border border-dashed p-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            + إضافة خطوة
          </button>
          <div className="flex items-center justify-between rounded-md bg-muted/30 px-3 py-2 text-sm">
            <span className="text-muted-foreground">إجمالي زمن المسار</span>
            <span className="font-mono">تجهيز {stepTotals.setup} + تشغيل {stepTotals.run} = {stepTotals.total} دقيقة</span>
          </div>
        </div>
        {formError && <p className="text-sm text-destructive">{formError}</p>}
      </FormDialog>
    </EntityPageLayout>
  );

  function resetForm() {
    setForm(emptyForm());
    setFormError('');
  }
}
