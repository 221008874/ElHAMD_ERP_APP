import { Fragment, useState, useMemo, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { flexRender, useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { ChevronDown, ChevronUp, GitBranch, Plus, RefreshCw, Search, TriangleAlert, X } from 'lucide-react';
import { useRoutingList, useCreateRouting, useActivateRouting, useAvailableWorkCenters } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useToast } from '../../../components/feedback/toast/Toast';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { productOption, workCenterOption, warehouseOption } from '../../../lib/selectLabels';
import { fmtCurrency as fmtCurrencyAr, fmtTimestamp } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';
import type { ProductionRouting, ProductionRoutingListParams, RoutingStep } from '../../../types/firebase';
import { filterProductsForUse } from '../../../types/firebase/products';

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

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const ROUTING_STATUS_PILL: Record<string, string> = {
  active: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  draft: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  archived: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

/* ── Warm control classes ─────────────────────────────────────────────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const toolbarControl =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-gutter-md font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';
const toolbarLabel = 'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
/** Colour overrides for the shared form controls (their own behaviour stays). */
const warmField =
  'border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary';
const warmTrigger =
  'border-light-outline-variant bg-light-surface text-light-on-surface focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:ring-dark-primary';
const rowActionBase =
  'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm px-2.5 font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const rowActionSuccess =
  'bg-light-secondary text-light-on-secondary hover:opacity-90 dark:bg-dark-secondary dark:text-dark-on-secondary';
const tableHeadCell =
  'whitespace-nowrap px-gutter-sm py-gutter-md text-start align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const tableCell = 'px-gutter-sm py-gutter-md align-middle';

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return direction === 'asc'
    ? <ChevronUp className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />
    : <ChevronDown className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />;
}

function parseCostField(label: string, raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} يجب أن تكون رقماً غير سالب`);
  }
  return value;
}

/** A read that never resolves must not spin forever (shared DataTable contract). */
const LOADING_TIMEOUT_MS = 15_000;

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
  const [form, setForm] = useState(emptyForm);
  const [steps, setSteps] = useState<Array<{ name: string; workCenterId: string; setupTimeMinutes: string; runTimeMinutes: string }>>([]);
  const [formError, setFormError] = useState('');
  const [confirmActivate, setConfirmActivate] = useState<ProductionRouting | null>(null);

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

  // A read that never settles (offline + empty cache) would otherwise spin the
  // skeleton forever. After the timeout the page reports an error it can retry.
  const [stalled, setStalled] = useState(false);
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled && isLoading ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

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
      setConfirmActivate(null);
      toast({ type: 'success', title: 'تم', description: `تم تفعيل المسار «${routing.name}».` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تفعيل المسار.' }) });
    }
  }, [activateMutation, toast]);

  // A routing belongs to something the plant MAKES.
  const productOptions = useMemo(() => filterProductsForUse(productsData?.data ?? [], 'producible').map((p) => productOption(p)), [productsData]);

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
  const stepTotals = useMemo(() => {
    const setup = steps.reduce((s, x) => s + (Number(x.setupTimeMinutes) || 0), 0);
    const run = steps.reduce((s, x) => s + (Number(x.runTimeMinutes) || 0), 0);
    // Estimated cost uses the same per-step formula shown under each step card.
    const cost = steps.reduce((sum, x) => {
      const wc = x.workCenterId ? wcById.get(x.workCenterId) : undefined;
      const mins = (Number(x.setupTimeMinutes) || 0) + (Number(x.runTimeMinutes) || 0);
      return wc && mins > 0 ? sum + (mins / 60) * (wc.costPerHour + (wc.overheadRate ?? 0)) : sum;
    }, 0);
    return { setup, run, total: setup + run, cost };
  }, [steps, wcById]);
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
            className="inline-flex h-9 w-9 items-center justify-center rounded-warm border border-light-outline-variant text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            {isOpen ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </button>
        );
      },
      meta: { className: 'w-10' },
    },
    { accessorKey: 'name', header: 'الاسم', cell: (info) => <span className="font-warm-label text-warm-label-md">{info.getValue() as string}</span> },
    {
      accessorKey: 'productId', header: 'المنتج',
      cell: ({ row }) => {
        const info = prodMap[row.original.productId];
        if (!info) return <span title={row.original.productId}>—</span>;
        return <span title={row.original.productId}>{info.name} <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{info.code}</bdi></span></span>;
      },
    },
    { accessorKey: 'version', header: 'الإصدار', cell: (info) => <bdi dir="ltr" className="font-warm-mono">{(info.getValue() as string) || '—'}</bdi>, meta: { className: 'hidden md:table-cell' } },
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
      cell: ({ row }) => <span className="whitespace-nowrap"><bdi dir="ltr" className="font-warm-mono tabular-nums">{row.original.steps.length}</bdi> خطوات</span>,
      meta: { className: 'hidden md:table-cell' },
    },
    {
      id: 'totalTime', header: 'الوقت الكلي',
      cell: ({ row }) => (
        <span title={`تجهيز ${row.original.totalSetupTime} + تشغيل ${row.original.totalRunTime}`} className="whitespace-nowrap">
          <bdi dir="ltr" className="font-warm-mono tabular-nums">{row.original.totalSetupTime + row.original.totalRunTime}</bdi> دقيقة
          <span className="ms-1 hidden font-warm-body text-warm-body-sm text-light-on-surface-variant xl:inline dark:text-dark-on-surface-variant">(تجهيز {row.original.totalSetupTime} + تشغيل {row.original.totalRunTime})</span>
        </span>
      ),
      meta: { className: 'whitespace-nowrap' },
    },
    {
      id: 'estCost', header: 'التكلفة التقديرية/وحدة',
      cell: ({ row }) => row.original.estimatedCostPerUnit > 0
        ? <bdi dir="ltr" className="font-warm-mono tabular-nums">{fmtCurrency(row.original.estimatedCostPerUnit)}</bdi>
        : '—',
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
        return parts.length > 0 ? <span className="whitespace-nowrap">{parts.join(' · ')}</span> : '—';
      },
      meta: { className: 'hidden xl:table-cell' },
    },
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <StatusBadge status={row.original.status} className={ROUTING_STATUS_PILL[row.original.status] ?? ''} /> },
    {
      id: 'actions', header: 'إجراءات',
      cell: ({ row }) => {
        const r = row.original;
        return (
          // `flex-wrap` so a second inline action can never widen the cell
          // (E11), and the bare text button becomes a 44px touch target
          // instead of ~14px of underlined text.
          <div className="flex flex-wrap items-center gap-2">
            {r.status === 'draft' && (
              <button
                type="button"
                aria-label="تفعيل"
                title={!canWrite
                  ? 'تفعيل المسار يتطلب صلاحية «كتابة الإنتاج» (production:write)'
                  : activateMutation.isPending
                    ? 'جارٍ تفعيل المسار...'
                    : 'تفعيل'}
                onClick={() => { if (canWrite) setConfirmActivate(r); }}
                disabled={!canWrite || activateMutation.isPending}
                className={cn(rowActionBase, rowActionSuccess, 'disabled:cursor-not-allowed disabled:opacity-50')}
              >
                تفعيل
              </button>
            )}
            {r.status === 'active' && (
              <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">مفعّل</span>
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
  const rows = table.getRowModel().rows;
  const rowCount = rows.length;
  const hasFilters = Boolean(search || status);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">المسارات</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تحديد تسلسل العمليات التشغيلية ومراكز العمل والأزمنة والتكاليف القياسية لكل منتج
          </p>
        </div>
        <button
          type="button"
          onClick={() => { if (canWrite) { resetForm(); setFormOpen(true); } }}
          disabled={!canWrite}
          title={!canWrite ? 'إنشاء مسار يتطلب صلاحية «كتابة الإنتاج» (production:write)' : 'مسار جديد'}
          className={cn(headerPrimary, 'disabled:cursor-not-allowed disabled:opacity-50')}
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          مسار جديد
        </button>
      </header>

      {/* Search & filter */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-end justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
      >
        <div className="flex min-w-[240px] flex-1 flex-col gap-1">
          <label htmlFor="routing-search" className={toolbarLabel}>بحث</label>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <input
              id="routing-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث في المسارات..."
              className={cn(toolbarControl, 'ps-10 pe-gutter-md [&::-webkit-search-cancel-button]:appearance-none')}
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="flex min-w-[200px] flex-col gap-1">
          <label htmlFor="routing-status" className={toolbarLabel}>الحالة</label>
          <select
            id="routing-status"
            value={status}
            onChange={(e) => handleStatusChange(e.target.value)}
            aria-label="تصفية حسب الحالة"
            className={toolbarControl}
          >
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل المسارات"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-8 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : effectiveError ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <TriangleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">تعذّر تحميل المسارات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </section>
      ) : rows.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <GitBranch className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا توجد مسارات مطابقة</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {hasFilters
              ? 'جرّب تغيير عبارة البحث أو تصفية الحالة.'
              : 'لا توجد مسارات إنتاج بعد. أنشئ مساراً لتعريف خطوات التصنيع لكل منتج.'}
          </p>
          <div className="mt-gutter-xs flex flex-wrap items-center justify-center gap-gutter-sm">
            {hasFilters && (
              <button type="button" onClick={() => { handleSearch(''); handleStatusChange(''); }} className={headerButton}>
                إعادة تعيين التصفية
              </button>
            )}
            <button
              type="button"
              onClick={() => { if (canWrite) { resetForm(); setFormOpen(true); } }}
              disabled={!canWrite}
              title={!canWrite ? 'إنشاء مسار يتطلب صلاحية «كتابة الإنتاج» (production:write)' : 'مسار جديد'}
              className={cn(headerPrimary, 'disabled:cursor-not-allowed disabled:opacity-50')}
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              مسار جديد
            </button>
          </div>
        </section>
      ) : (
        <section
          aria-label="جدول المسارات"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1180px] border-collapse text-start" aria-label="جدول المسارات">
              <caption className="sr-only">جدول المسارات</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      // The actions column stays pinned to the inline-end edge
                      // (the shared DataTable did this): in this RTL app the last
                      // column renders on the LEFT, so on a wide scrolling table
                      // it was the first thing pushed out of reach.
                      const sticky = header.column.id === 'actions';
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            tableHeadCell,
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container text-start dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {rows.map((row) => {
                  const isExpanded = expandedId === row.original.id;
                  return (
                    <Fragment key={row.id}>
                      <tr className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container">
                        {row.getVisibleCells().map((cell) => {
                          const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                          const sticky = cell.column.id === 'actions';
                          return (
                            <td
                              key={cell.id}
                              className={cn(
                                tableCell,
                                metaClass,
                                sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                              )}
                            >
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </td>
                          );
                        })}
                      </tr>
                      {isExpanded && (
                        <tr className="bg-light-surface-container-low/60 dark:bg-dark-surface-container/40">
                          <td colSpan={row.getVisibleCells().length} className="p-gutter-md">
                            <div
                              aria-label={`خطوات المسار ${row.original.name}`}
                              className="overflow-hidden rounded-warm border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
                            >
                              <div className="border-b border-light-outline-variant px-gutter-md py-gutter-sm font-warm-label text-warm-label-md dark:border-dark-outline-variant">
                                خطوات المسار: {row.original.name}
                              </div>
                              {row.original.steps.length === 0 ? (
                                <p className="px-gutter-md py-gutter-lg font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  لا توجد خطوات مسجلة لهذا المسار
                                </p>
                              ) : (
                                <div className="overflow-x-auto">
                                  {/* `min-w-[760px]`: with only `w-full` the browser
                                      COMPRESSES the columns to fit instead of
                                      engaging the horizontal scroller. */}
                                  <table className="w-full min-w-[760px] border-collapse text-start" aria-label="جدول خطوات المسار">
                                    <caption className="sr-only">جدول خطوات المسار</caption>
                                    <thead>
                                      <tr className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                                        <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-sm text-start align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الخطوة</th>
                                        <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-sm text-start align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">اسم الخطوة</th>
                                        <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-sm text-start align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">مركز العمل</th>
                                        <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-sm text-end align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">وقت الإعداد (دقيقة)</th>
                                        <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-sm text-end align-middle font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">وقت التشغيل (دقيقة)</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {row.original.steps.map((s) => (
                                        <tr key={s.stepNumber} className="border-b border-light-outline-variant transition-colors last:border-b-0 dark:border-dark-outline-variant">
                                          <td className="px-gutter-md py-gutter-sm align-middle text-end">
                                            <bdi dir="ltr" className="font-warm-mono tabular-nums">{s.stepNumber}</bdi>
                                          </td>
                                          <td className="px-gutter-md py-gutter-sm align-middle">{s.name}</td>
                                          <td className="px-gutter-md py-gutter-sm align-middle">{s.workCenterName ?? wcById.get(s.workCenterId)?.name ?? '—'}</td>
                                          <td className="px-gutter-md py-gutter-sm align-middle text-end">
                                            <bdi dir="ltr" className="font-warm-mono tabular-nums">{s.setupTimeMinutes}</bdi>
                                          </td>
                                          <td className="px-gutter-md py-gutter-sm align-middle text-end">
                                            <bdi dir="ltr" className="font-warm-mono tabular-nums">{s.runTimeMinutes}</bdi>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <span>
              عرض <bdi dir="ltr" className="font-warm-mono tabular-nums">{rowCount}</bdi> مسار في هذه الصفحة
            </span>
            <span>
              الصفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi> من <bdi dir="ltr" className="font-warm-mono">{pageCount}</bdi>
            </span>
          </footer>
        </section>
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

      {/* Step 1 of the wizard: basic information. */}
      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title="مسار جديد - معلومات أساسية"
        description="الخطوة 1 من 2: البيانات الأساسية"
        onSave={handleCreateBasic}
        isLoading={false}
      >
        <SelectField label="المنتج" options={productOptions} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} placeholder="اختر المنتج" triggerClassName={warmTrigger} />
        <TextField label="اسم المسار" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: عملية التجميع" className={warmField} />
        <TextField label="الإصدار" value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} placeholder="مثال: 1.0" className={warmField} />
        <SelectField label="المصنع (اختياري)" options={[{ value: '', label: 'عام — كل المصانع' }, ...[...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name }))]} value={form.plantId} onChange={(e) => setForm({ ...form, plantId: e.target.value })} triggerClassName={warmTrigger} />
        <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
          <TextField label="ساري من" type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} className={warmField} />
          <TextField label="ساري حتى" type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} className={warmField} />
        </div>
        <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
          <TextField label="تكلفة المواد القياسية للوحدة" type="number" step="any" value={form.standardMaterialCostPerUnit} onChange={(e) => setForm({ ...form, standardMaterialCostPerUnit: e.target.value })} placeholder="0.00" className={warmField} />
          <TextField label="تكلفة الأجور القياسية للوحدة" type="number" step="any" value={form.standardLaborCostPerUnit} onChange={(e) => setForm({ ...form, standardLaborCostPerUnit: e.target.value })} placeholder="0.00" className={warmField} />
        </div>
        <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
          <TextField label="تكلفة النفقات العامة القياسية للوحدة" type="number" step="any" value={form.standardOverheadCostPerUnit} onChange={(e) => setForm({ ...form, standardOverheadCostPerUnit: e.target.value })} placeholder="0.00" className={warmField} />
          <TextField label="التكلفة التقديرية للوحدة (اختياري)" type="number" step="any" value={form.estimatedCostPerUnit} onChange={(e) => setForm({ ...form, estimatedCostPerUnit: e.target.value })} placeholder="تُحسب من التكاليف القياسية" className={warmField} />
        </div>
        <TextField label="ملاحظات" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="ملاحظات اختيارية" className={warmField} />
        {formError && <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{formError}</p>}
      </FormDialog>

      {/* Step 2 of the wizard: the step editor. */}
      <FormDialog
        open={stepsFormOpen}
        onOpenChange={(open) => { setStepsFormOpen(open); if (!open) { setFormError(''); setSteps([]); } }}
        title="تحديد خطوات المسار"
        description="الخطوة 2 من 2: محرر الخطوات"
        onSave={handleCreateRouting}
        isLoading={createMutation.isPending}
        size="lg"
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <span className="font-warm-label text-warm-label-md">خطوات المسار التشغيلية</span>
            <button
              type="button"
              onClick={handleAddStep}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-sm transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              إضافة خطوة
            </button>
          </div>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الكمية لكل خطوة ثابتة = 1 (لا تُحرَّر هنا).
          </p>
          {steps.map((step, index) => {
            const wc = step.workCenterId ? wcById.get(step.workCenterId) : undefined;
            const mins = (Number(step.setupTimeMinutes) || 0) + (Number(step.runTimeMinutes) || 0);
            const estCost = wc && mins > 0 ? (mins / 60) * (wc.costPerHour + (wc.overheadRate ?? 0)) : null;
            return (
              <div key={index} className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-warm-label text-warm-label-md">خطوة {index + 1}</span>
                  {steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveStep(index)}
                      className="inline-flex min-h-[44px] items-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error hover:bg-light-error-container/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-error"
                    >
                      إزالة
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
                  <TextField label="اسم الخطوة" value={step.name} onChange={(e) => handleStepChange(index, 'name', e.target.value)} placeholder="مثال: القطع" className={warmField} />
                  <SelectField label="مركز العمل" options={workCenterOptions} value={step.workCenterId} onChange={(e) => handleStepChange(index, 'workCenterId', e.target.value)} placeholder="اختر مركز العمل" triggerClassName={warmTrigger} />
                </div>
                <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
                  <TextField label="وقت الإعداد (دقيقة)" type="number" value={step.setupTimeMinutes} onChange={(e) => handleStepChange(index, 'setupTimeMinutes', e.target.value)} placeholder="10" className={warmField} />
                  <TextField label="وقت التشغيل (دقيقة)" type="number" value={step.runTimeMinutes} onChange={(e) => handleStepChange(index, 'runTimeMinutes', e.target.value)} placeholder="30" className={warmField} />
                </div>
                {wc && (
                  <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {wc.name} — السعة: {wc.capacity} {wc.capacityUnit} • التكلفة: {wc.costPerHour}/ساعة{wc.overheadRate ? ` + ${wc.overheadRate} نفقات` : ''} ({wc.costCurrency})
                    {estCost != null && (
                      // `fmtCurrencyAr` pins the locale (C15); the bare
                      // `toLocaleString(undefined, …)` it replaced followed the
                      // browser locale and mixed numeral systems on one screen.
                      <> • تكلفة الخطوة التقديرية: <bdi dir="ltr" className="font-warm-mono">≈ {fmtCurrencyAr(estCost)} {wc.costCurrency}</bdi></>
                    )}
                  </p>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-warm-md bg-light-surface-container px-gutter-md py-gutter-sm font-warm-label text-warm-label-md dark:bg-dark-surface-container">
            <span>
              إجمالي زمن المسار: <bdi dir="ltr" className="font-warm-mono tabular-nums">{stepTotals.total}</bdi> دقيقة
            </span>
            <span>
              التكلفة التقديرية: <bdi dir="ltr" className="font-warm-mono tabular-nums text-light-primary dark:text-dark-primary">{fmtCurrencyAr(stepTotals.cost)}</bdi>
            </span>
          </div>
          {formError && <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{formError}</p>}
        </div>
      </FormDialog>

      <ConfirmDialog
        open={!!confirmActivate}
        onOpenChange={(open) => { if (!open && !activateMutation.isPending) setConfirmActivate(null); }}
        title="تفعيل مسار الإنتاج"
        description={
          confirmActivate
            ? `تفعيل المسار «${confirmActivate.name}» (الإصدار ${confirmActivate.version}) للمنتج ${prodMap[confirmActivate.productId]?.name ?? confirmActivate.productId}؟ بعد التفعيل ستُستخدم خطواته وتكاليفه القياسية لأوامر الإنتاج الجديدة داخل نافذة سريانه، ويمكن أرشفته لاحقاً لعكس التفعيل. لا تتأثر أوامر الإنتاج القائمة.`
            : ''
        }
        confirmLabel="تفعيل"
        isLoading={activateMutation.isPending}
        onConfirm={() => { if (confirmActivate) void handleActivate(confirmActivate); }}
      />
    </div>
  );

  function resetForm() {
    setForm(emptyForm());
    setFormError('');
  }
}
