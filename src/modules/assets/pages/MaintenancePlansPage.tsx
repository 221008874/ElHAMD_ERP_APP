import { useMemo, useState } from 'react';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import {
  useMaintenancePlanList,
  useCreateMaintenancePlan,
  useUpdateMaintenancePlan,
  useToggleMaintenancePlan,
  useGenerateWorkOrder,
  useGenerateDueWorkOrders,
} from '../hooks/useMaintenance';
import { useAssetList } from '../hooks/useAsset';
import { useUserList } from '../../../hooks/useUsers';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { assetOption } from '../../../lib/selectLabels';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';
import type { MaintenancePlan, MaintenanceType } from '../../../types/firebase';
import { toUserMessage } from '../../../lib/errorMessages';

const planColumnHelper = createColumnHelper<MaintenancePlan>();

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100];

const typeOptions = [
  { value: 'preventive', label: 'وقائي' },
  { value: 'corrective', label: 'تصحيحي' },
  { value: 'emergency', label: 'طوارئ' },
  { value: 'predictive', label: 'تنبؤي' },
];

const frequencyOptions = [
  { value: 'daily', label: 'يومي' },
  { value: 'weekly', label: 'أسبوعي' },
  { value: 'biweekly', label: 'كل أسبوعين' },
  { value: 'monthly', label: 'شهري' },
  { value: 'quarterly', label: 'ربع سنوي' },
  { value: 'semiannual', label: 'نصف سنوي' },
  { value: 'annual', label: 'سنوي' },
  { value: 'hours_based', label: 'حسب ساعات التشغيل' },
];

const frequencyLabel = (f: MaintenancePlan['frequency']) =>
  frequencyOptions.find((o) => o.value === f)?.label ?? f;

const typeLabel = (t: MaintenanceType) => typeOptions.find((o) => o.value === t)?.label ?? t;

function formatDate(value: unknown): string {
  if (value == null) return '—';
  const candidate = value as { toDate?: () => Date };
  const date = typeof candidate.toDate === 'function'
    ? candidate.toDate()
    : new Date(value as string | number | Date);
  // C15: the bare `toLocaleDateString()` had NO locale, so this was the one
  // date in the module printing a different numeral system from its siblings.
  return Number.isNaN(date.getTime()) ? '—' : fmtDateShort(date);
}

const emptyForm = () => ({
  name: '',
  assetId: '',
  maintenanceType: 'preventive' as MaintenanceType,
  frequency: 'monthly' as MaintenancePlan['frequency'],
  hoursInterval: '',
  estimatedDurationMinutes: '60',
  assignedToName: '',
  taskDescriptions: '',
  editingId: '',
});

// ── Warm design primitives ───────────────────────────────────────────────────

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'primary';

const toneClasses: Record<Tone, string> = {
  neutral:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  success:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  warning:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  primary:
    'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
};

function StatusPill({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-0.5 font-warm-label text-warm-label-sm',
        active ? toneClasses.success : toneClasses.neutral,
      )}
    >
      {active ? 'نشط' : 'متوقف'}
    </span>
  );
}

function PlusIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function PlaylistCheckIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h11M3 12h11M3 18h7" />
      <path d="m16 15 2 2 4-4" />
    </svg>
  );
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ms-1">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function ChevronIcon({ double, flip }: { double?: boolean; flip?: 'start' | 'end' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {double ? (
        flip === 'start' ? (
          <>
            <polyline points="11 17 6 12 11 7" />
            <polyline points="18 17 13 12 18 7" />
          </>
        ) : (
          <>
            <polyline points="13 17 18 12 13 7" />
            <polyline points="6 17 11 12 6 7" />
          </>
        )
      ) : flip === 'start' ? (
        <polyline points="15 18 9 12 15 6" />
      ) : (
        <polyline points="9 18 15 12 9 6" />
      )}
    </svg>
  );
}

function EmptyTableIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M8 2v4M16 2v4M3 10h18" />
    </svg>
  );
}

const rowActionBase =
  'inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm-sm px-2 font-warm-label text-warm-label-sm transition-colors disabled:opacity-50 sm:min-h-8';

const pagerButton =
  'inline-flex h-10 w-10 items-center justify-center rounded-warm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const pagerDisabled = 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50';
const pagerEnabled =
  'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container';

export default function MaintenancePlansPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('assets:write');
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [toggleTarget, setToggleTarget] = useState<MaintenancePlan | null>(null);
  const [generateTarget, setGenerateTarget] = useState<MaintenancePlan | null>(null);

  const { data: plans, isLoading, error, refetch } = useMaintenancePlanList({
    isActive: statusFilter === '' ? undefined : statusFilter === 'active',
    limit: 200,
  });
  const { data: assets } = useAssetList({ limit: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  const createMutation = useCreateMaintenancePlan();
  const updateMutation = useUpdateMaintenancePlan();
  const toggleMutation = useToggleMaintenancePlan();
  const generateMutation = useGenerateWorkOrder();
  const dueMutation = useGenerateDueWorkOrders();

  const assetOptions = useMemo(() => {
    const rows = assets ?? [];
    return [
      { value: '', label: 'اختر الأصل' },
      ...rows.map((a) => assetOption({ id: a.id, assetTag: a.assetTag, name: a.name, location: a.location ?? a.warehouseName, status: a.status })),
    ];
  }, [assets]);

  const assigneeOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((u) => ({ value: u.displayName, label: u.displayName }))];
  }, [userList]);

  const visiblePlans = useMemo(() => {
    const rows = plans ?? [];
    const token = search.trim().toLowerCase();
    if (token === '') return rows;
    return rows.filter((p) =>
      `${p.planNumber} ${p.name} ${p.assetTag} ${p.assetName} ${p.assignedToName ?? ''}`.toLowerCase().includes(token),
    );
  }, [plans, search]);

  const taskLines = form.taskDescriptions
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const openCreate = () => {
    setForm(emptyForm());
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = (plan: MaintenancePlan) => {
    setForm({
      name: plan.name,
      assetId: plan.assetId,
      maintenanceType: plan.maintenanceType,
      frequency: plan.frequency,
      hoursInterval: plan.hoursInterval != null ? String(plan.hoursInterval) : '',
      estimatedDurationMinutes: String(plan.estimatedDurationMinutes),
      assignedToName: plan.assignedToName ?? '',
      taskDescriptions: plan.tasks.map((t) => t.description).join('\n'),
      editingId: plan.id,
    });
    setFormError('');
    setFormOpen(true);
  };

  const handleSave = async () => {
    const asset = (assets ?? []).find((a) => a.id === form.assetId);
    if (!form.name.trim() || !form.assetId) {
      setFormError('اسم الخطة والأصل مطلوبان');
      return;
    }
    if (form.frequency === 'hours_based' && !(Number(form.hoursInterval) > 0)) {
      setFormError('عدد ساعات التشغيل مطلوب للخطط المبنية على ساعات التشغيل');
      return;
    }
    const tasks = taskLines.map((description, index) => ({ id: `task-${index + 1}`, description, stepNumber: index + 1 }));
    const assignee = (userList?.data ?? []).find((u) => u.displayName === form.assignedToName);
    try {
      if (form.editingId) {
        await updateMutation.mutateAsync({
          id: form.editingId,
          data: {
            name: form.name.trim(),
            frequency: form.frequency,
            ...(form.frequency === 'hours_based' ? { hoursInterval: Number(form.hoursInterval) } : {}),
            estimatedDurationMinutes: Number(form.estimatedDurationMinutes) || 0,
            tasks,
            assignedTo: assignee?.id,
            assignedToName: form.assignedToName || undefined,
          },
        });
      } else {
        await createMutation.mutateAsync({
          name: form.name.trim(),
          assetId: asset?.id ?? form.assetId,
          assetTag: asset?.assetTag ?? '',
          assetName: asset?.name ?? '',
          maintenanceType: form.maintenanceType,
          frequency: form.frequency,
          ...(form.frequency === 'hours_based' ? { hoursInterval: Number(form.hoursInterval) } : {}),
          estimatedDurationMinutes: Number(form.estimatedDurationMinutes) || 0,
          tasks: taskLines.map((description, index) => ({ description, stepNumber: index + 1 })),
          assignedTo: assignee?.id,
          assignedToName: form.assignedToName || undefined,
        });
      }
      setFormOpen(false);
      setForm(emptyForm());
      setFormError('');
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في حفظ خطة الصيانة' }));
    }
  };

  const handleToggle = async () => {
    if (!toggleTarget) return;
    try {
      await toggleMutation.mutateAsync({ id: toggleTarget.id, isActive: !toggleTarget.isActive });
      toast({
        type: 'success',
        title: toggleTarget.isActive ? 'تم إيقاف الخطة' : 'تم تفعيل الخطة',
        description: `${toggleTarget.planNumber} — ${toggleTarget.name}`,
      });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'تعذر تغيير حالة الخطة' }) });
    } finally {
      setToggleTarget(null);
    }
  };

  const handleGenerate = async () => {
    if (!generateTarget) return;
    try {
      const wo = await generateMutation.mutateAsync(generateTarget.id);
      toast({ type: 'success', title: 'تم إنشاء أمر عمل', description: `${wo.workOrderNumber} — ${wo.title}` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'تعذر إنشاء أمر العمل' }) });
    } finally {
      setGenerateTarget(null);
    }
  };

  const handleGenerateDue = async () => {
    try {
      const result = await dueMutation.mutateAsync(undefined);
      if (result.failures.length > 0) {
        toast({
          type: 'error',
          title: `فشل فحص الاستحقاق: ${result.failures.length} خطة`,
          // Each failure message is a raw service message. They must be
          // translated HERE, individually, before being joined: the ToastProvider
          // localises the whole description, and a composite
          // `"PLAN-001: Only draft invoices can be posted"` matches no rule — so
          // it fell through to the generic fallback and the user lost the plan
          // number, i.e. which plan failed was no longer identifiable.
          description: result.failures
            .map((f) => `${f.planNumber}: ${toUserMessage(f.message, { context: 'maintenance-plans' })}`)
            .join(' · '),
        });
      }
      toast({
        type: 'success',
        title: 'تم فحص الاستحقاق',
        description: `أوامر عمل جديدة: ${result.created.length} · متجاوزة: ${result.skippedPlans.length} · مفحوصة: ${result.evaluatedPlans}`,
      });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل فحص الاستحقاق' }) });
    }
  };

  const columns = [
    planColumnHelper.accessor('planNumber', {
      header: 'رقم الخطة',
      // C13: a Latin plan number in an RTL cell — isolated so the bidi
      // algorithm cannot reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-md font-medium text-light-on-surface dark:text-dark-on-surface">{info.getValue()}</bdi>,
    }),
    planColumnHelper.accessor('name', {
      header: 'اسم الخطة',
      cell: (info) => (
        // D5: `truncate` is already paired with `title` — the full plan name
        // stays reachable on hover.
        <span className="block max-w-[220px] truncate font-warm-body text-warm-body-sm font-semibold text-light-on-surface dark:text-dark-on-surface" title={info.getValue()}>{info.getValue()}</span>
      ),
    }),
    planColumnHelper.display({
      id: 'asset',
      header: 'الأصل',
      cell: (info) => {
        const plan = info.row.original;
        return (
          <span>
            <span className="block max-w-[160px] truncate font-warm-body text-warm-body-sm" title={plan.assetName}>{plan.assetName}</span>
            {plan.assetTag && <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{plan.assetTag}</bdi></span>}
          </span>
        );
      },
      meta: { className: 'hidden md:table-cell' },
    }),
    planColumnHelper.accessor('maintenanceType', {
      header: 'النوع',
      cell: (info) => <span className="font-warm-label text-warm-label-sm">{typeLabel(info.getValue())}</span>,
      meta: { className: 'hidden md:table-cell' },
    }),
    planColumnHelper.display({
      id: 'frequency',
      header: 'التكرار',
      cell: (info) => {
        const plan = info.row.original;
        return (
          <span className="font-warm-body text-warm-body-sm">
            {frequencyLabel(plan.frequency)}
            {plan.frequency === 'hours_based' && plan.hoursInterval != null && (
              <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">كل <bdi dir="ltr">{fmtNum(plan.hoursInterval)}</bdi> ساعة</span>
            )}
          </span>
        );
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    planColumnHelper.display({
      id: 'nextScheduledDate',
      header: 'الاستحقاق القادم',
      cell: (info) => {
        const plan = info.row.original;
        if (plan.frequency === 'hours_based') {
          return <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">حسب العدّاد (<bdi dir="ltr">{fmtNum(plan.lastGeneratedHours ?? 0)}</bdi> ساعة)</span>;
        }
        return <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">{formatDate(plan.nextScheduledDate)}</bdi>;
      },
    }),
    planColumnHelper.accessor('workOrdersGenerated', {
      header: 'أوامر العمل',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtNum(info.getValue())}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end whitespace-nowrap' },
    }),
    planColumnHelper.accessor('isActive', {
      header: 'الحالة',
      cell: (info) => <StatusPill active={info.getValue()} />,
    }),
    planColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const plan = info.row.original;
        if (!canWrite) return null;
        return (
          /* E11: three inline `text-xs` buttons ≈14px tall with no padding and
             no touch target, in a non-wrapping cell. `flex-wrap` + 44px targets
             fix both; D: the blue "تعديل" gained the `dark:` pair the emerald
             one already had. */
          <div className="flex flex-wrap items-center gap-x-1">
            <button
              type="button"
              onClick={() => openEdit(plan)}
              className={cn(rowActionBase, 'text-light-primary hover:bg-light-primary-container dark:text-dark-primary dark:hover:bg-dark-primary-container')}
            >
              تعديل
            </button>
            <button
              type="button"
              onClick={() => setToggleTarget(plan)}
              disabled={toggleMutation.isPending}
              className={cn(rowActionBase, 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container')}
            >
              {plan.isActive ? 'إيقاف' : 'تفعيل'}
            </button>
            <button
              type="button"
              onClick={() => setGenerateTarget(plan)}
              disabled={generateMutation.isPending}
              className={cn(rowActionBase, 'text-light-secondary hover:bg-light-secondary-container dark:text-dark-secondary dark:hover:bg-dark-secondary-container')}
            >
              إنشاء أمر عمل
            </button>
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: visiblePlans,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const rows = table.getRowModel().rows;
  const totalItems = visiblePlans.length;
  const pageIndex = table.getState().pagination.pageIndex;
  const pageSize = table.getState().pagination.pageSize;
  const displayCount = Math.max(table.getPageCount(), 1);
  const rangeFrom = totalItems === 0 ? 0 : pageIndex * pageSize + 1;
  const rangeTo = totalItems === 0 ? 0 : Math.min((pageIndex + 1) * pageSize, totalItems);

  const statusChips = [
    { value: '', label: 'الكل' },
    { value: 'active', label: 'نشط' },
    { value: 'inactive', label: 'متوقف' },
  ];

  return (
    <div
      dir="rtl"
      className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
    >
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">خطط الصيانة الوقائية</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">جدولة الفحوصات الدورية حسب الزمن أو عدادات التشغيل وتوليد أوامر العمل تلقائياً</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={handleGenerateDue}
              disabled={dueMutation.isPending}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              <PlaylistCheckIcon />
              <span>{dueMutation.isPending ? 'جارٍ الفحص…' : 'فحص الاستحقاق وإنشاء الأوامر'}</span>
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              <PlusIcon />
              <span>خطة جديدة</span>
            </button>
          </div>
        )}
      </div>

      {/* Filter & search bar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[320px]">
          <SearchIcon className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الخطة، الاسم أو الأصل..."
            aria-label="بحث في خطط الصيانة"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-[38px] font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <CloseIcon />
            </button>
          )}
        </div>

        <div role="group" aria-label="تصفية حسب حالة الخطة" className="flex flex-wrap items-center gap-gutter-xs">
          {statusChips.map((f) => {
            const active = statusFilter === f.value;
            return (
              <button
                key={f.value || 'all'}
                type="button"
                onClick={() => setStatusFilter(f.value)}
                aria-pressed={active}
                className={cn(
                  'min-h-[40px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                  active
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل خطط الصيانة"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-error dark:text-dark-error">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(error, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void refetch?.(); }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            حاول مرة أخرى
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <EmptyTableIcon />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لم يتم العثور على خطط صيانة.</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جرّب مسح المرشحات أو إنشاء خطة جديدة.</p>
          </div>
          {(search.trim().length > 0 || statusFilter.length > 0) && (
            <button
              type="button"
              onClick={() => { setSearch(''); setStatusFilter(''); }}
              className="inline-flex min-h-[40px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              إعادة تعيين البحث
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-start" aria-label="جدول خطط الصيانة">
              <caption className="sr-only">جدول خطط الصيانة</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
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
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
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
                          ) : (
                            headerContent
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Pagination */}
      {!isLoading && !error && (
        <nav
          aria-label="التنقل بين الصفحات"
          className="flex min-w-0 flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span>صفوف لكل صفحة</span>
            <select
              value={pageSize}
              onChange={(e) => table.setPageSize(Number(e.target.value))}
              aria-label="صفوف لكل صفحة"
              className="h-9 min-w-[4.5rem] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 font-warm-mono text-warm-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
            <span>
              <bdi dir="ltr">{rangeFrom}–{rangeTo}</bdi>
              {` من ${totalItems}`}
            </span>
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => table.setPageIndex(0)}
              disabled={pageIndex === 0}
              aria-label="الصفحة الأولى"
              className={cn(pagerButton, pageIndex === 0 ? pagerDisabled : pagerEnabled, 'hidden sm:inline-flex')}
            >
              <ChevronIcon double flip="start" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(pageIndex - 1)}
              disabled={pageIndex === 0}
              aria-label="الصفحة السابقة"
              className={cn(pagerButton, pageIndex === 0 ? pagerDisabled : pagerEnabled)}
            >
              <ChevronIcon flip="start" />
            </button>

            <span role="status" className="flex items-center gap-1 px-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant sm:px-2">
              الصفحة
              <strong className="text-light-on-surface dark:text-dark-on-surface">{pageIndex + 1}</strong>
              من
              <strong className="text-light-on-surface dark:text-dark-on-surface">{displayCount}</strong>
            </span>

            <button
              type="button"
              onClick={() => table.setPageIndex(pageIndex + 1)}
              disabled={pageIndex >= displayCount - 1}
              aria-label="الصفحة التالية"
              className={cn(pagerButton, pageIndex >= displayCount - 1 ? pagerDisabled : pagerEnabled)}
            >
              <ChevronIcon flip="end" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(displayCount - 1)}
              disabled={pageIndex >= displayCount - 1}
              aria-label="الصفحة الأخيرة"
              className={cn(pagerButton, pageIndex >= displayCount - 1 ? pagerDisabled : pagerEnabled, 'hidden sm:inline-flex')}
            >
              <ChevronIcon double flip="end" />
            </button>
          </div>
        </nav>
      )}

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setFormError(''); }}
        title={form.editingId ? 'تعديل خطة الصيانة' : 'خطة صيانة جديدة'}
        saveLabel={form.editingId ? 'حفظ التعديلات' : 'إنشاء'}
        onSave={handleSave}
        isLoading={createMutation.isPending || updateMutation.isPending}
        error={formError}
        size="lg"
      >
        <TextField
          label="اسم الخطة"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
        <div className={form.editingId ? 'opacity-60' : ''}>
          <SelectField
            label="الأصل"
            value={form.assetId}
            onChange={(e) => setForm((f) => ({ ...f, assetId: e.target.value }))}
            options={assetOptions}
            disabled={!!form.editingId}
            required
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField
            label="نوع الصيانة"
            value={form.maintenanceType}
            onChange={(e) => setForm((f) => ({ ...f, maintenanceType: e.target.value as MaintenanceType }))}
            options={typeOptions}
            disabled={!!form.editingId}
          />
          <SelectField
            label="التكرار"
            value={form.frequency}
            onChange={(e) => setForm((f) => ({ ...f, frequency: e.target.value as MaintenancePlan['frequency'] }))}
            options={frequencyOptions}
          />
        </div>
        {form.frequency === 'hours_based' && (
          <TextField
            label="كل كم ساعة تشغيل"
            type="number"
            min={1}
            value={form.hoursInterval}
            onChange={(e) => setForm((f) => ({ ...f, hoursInterval: e.target.value }))}
            required
          />
        )}
        <TextField
          label="المدة التقديرية (دقيقة)"
          type="number"
          value={form.estimatedDurationMinutes}
          onChange={(e) => setForm((f) => ({ ...f, estimatedDurationMinutes: e.target.value }))}
        />
        <SelectField
          label="المسؤول"
          value={form.assignedToName}
          onChange={(e) => setForm((f) => ({ ...f, assignedToName: e.target.value }))}
          options={assigneeOptions}
        />
        <TextAreaField
          label="قائمة المهام (سطر لكل مهمة)"
          value={form.taskDescriptions}
          onChange={(e) => setForm((f) => ({ ...f, taskDescriptions: e.target.value }))}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!toggleTarget}
        onOpenChange={(open) => { if (!open) setToggleTarget(null); }}
        title={toggleTarget?.isActive ? 'إيقاف خطة الصيانة' : 'تفعيل خطة الصيانة'}
        description={toggleTarget
          ? `${toggleTarget.isActive ? 'سيتم إيقاف' : 'سيتم تفعيل'} الخطة ${toggleTarget.planNumber} على الأصل ${toggleTarget.assetName}؟`
          : ''}
        confirmLabel="تأكيد"
        onConfirm={handleToggle}
        isLoading={toggleMutation.isPending}
      >
        {/* A5: the facts moved out of the non-scrolling header into the
            scrolling body. Nothing was removed. */}
        {toggleTarget && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-md sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الخطة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{toggleTarget.planNumber}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">اسم الخطة</dt>
            <dd className="min-w-0 break-words">{toggleTarget.name}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الأصل</dt>
            <dd className="min-w-0 break-words">{toggleTarget.assetName}</dd>
          </dl>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!generateTarget}
        onOpenChange={(open) => { if (!open) setGenerateTarget(null); }}
        title="إنشاء أمر عمل من الخطة"
        description={generateTarget
          ? `سيتم إنشاء أمر عمل جديد للخطة ${generateTarget.planNumber} على الأصل ${generateTarget.assetName}؟`
          : ''}
        confirmLabel="إنشاء الأمر"
        onConfirm={handleGenerate}
        isLoading={generateMutation.isPending}
      >
        {generateTarget && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-md sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الخطة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{generateTarget.planNumber}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">اسم الخطة</dt>
            <dd className="min-w-0 break-words">{generateTarget.name}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الأصل</dt>
            <dd className="min-w-0 break-words">{generateTarget.assetName}</dd>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}
