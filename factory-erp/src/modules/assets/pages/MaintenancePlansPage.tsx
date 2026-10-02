import { useMemo, useState } from 'react';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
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
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { assetOption } from '../../../lib/selectLabels';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import type { MaintenancePlan, MaintenanceType } from '../../../types/firebase';

const planColumnHelper = createColumnHelper<MaintenancePlan>();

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

  const { data: plans, isLoading } = useMaintenancePlanList({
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'تعذر تغيير حالة الخطة' });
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'تعذر إنشاء أمر العمل' });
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل فحص الاستحقاق' });
    }
  };

  const columns = [
    planColumnHelper.accessor('planNumber', {
      header: 'رقم الخطة',
      // C13: a Latin plan number in an RTL cell — isolated so the bidi
      // algorithm cannot reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-medium">{info.getValue()}</bdi>,
    }),
    planColumnHelper.accessor('name', {
      header: 'اسم الخطة',
      cell: (info) => (
        // D5: `truncate` is already paired with `title` — the full plan name
        // stays reachable on hover.
        <span className="block max-w-[220px] truncate" title={info.getValue()}>{info.getValue()}</span>
      ),
    }),
    planColumnHelper.display({
      id: 'asset',
      header: 'الأصل',
      cell: (info) => {
        const plan = info.row.original;
        return (
          <span>
            <span className="max-w-[160px] truncate" title={plan.assetName}>{plan.assetName}</span>
            {plan.assetTag && <span className="block text-xs text-muted-foreground"><bdi dir="ltr">{plan.assetTag}</bdi></span>}
          </span>
        );
      },
      meta: { className: 'hidden md:table-cell' },
    }),
    planColumnHelper.accessor('maintenanceType', {
      header: 'النوع',
      cell: (info) => <span>{typeLabel(info.getValue())}</span>,
      meta: { className: 'hidden md:table-cell' },
    }),
    planColumnHelper.display({
      id: 'frequency',
      header: 'التكرار',
      cell: (info) => {
        const plan = info.row.original;
        return (
          <span>
            {frequencyLabel(plan.frequency)}
            {plan.frequency === 'hours_based' && plan.hoursInterval != null && (
              <span className="block text-xs text-muted-foreground">كل <bdi dir="ltr">{fmtNum(plan.hoursInterval)}</bdi> ساعة</span>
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
          return <span className="whitespace-nowrap text-muted-foreground">حسب العدّاد (<bdi dir="ltr">{fmtNum(plan.lastGeneratedHours ?? 0)}</bdi> ساعة)</span>;
        }
        return <bdi dir="ltr" className="whitespace-nowrap">{formatDate(plan.nextScheduledDate)}</bdi>;
      },
    }),
    planColumnHelper.accessor('workOrdersGenerated', {
      header: 'أوامر العمل',
      cell: (info) => <bdi dir="ltr">{fmtNum(info.getValue())}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    planColumnHelper.accessor('isActive', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue() ? 'active' : 'inactive'} />,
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
          <div className="flex flex-wrap items-center gap-x-2">
            <button
              type="button"
              onClick={() => openEdit(plan)}
              className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8"
            >
              تعديل
            </button>
            <button
              type="button"
              onClick={() => setToggleTarget(plan)}
              disabled={toggleMutation.isPending}
              className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:underline disabled:opacity-50 sm:min-h-8"
            >
              {plan.isActive ? 'إيقاف' : 'تفعيل'}
            </button>
            <button
              type="button"
              onClick={() => setGenerateTarget(plan)}
              disabled={generateMutation.isPending}
              className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8"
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

  return (
    <EntityPageLayout
      title="خطط الصيانة الوقائية"
      description="جدولة الصيانة الوقائية وتوليد أوامر العمل"
      actions={canWrite ? (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleGenerateDue}
            disabled={dueMutation.isPending}
            className="inline-flex h-9 items-center justify-center rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
          >
            {dueMutation.isPending ? 'جارٍ الفحص…' : 'فحص الاستحقاق وإنشاء الأوامر'}
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            خطة جديدة
          </button>
        </div>
      ) : undefined}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <SelectField
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: '', label: 'جميع الحالات' },
              { value: 'active', label: 'فعّالة' },
              { value: 'inactive', label: 'موقوفة' },
            ]}
            className="w-44"
            aria-label="تصفية حسب حالة الخطة"
          />
          <TextField
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الخطة أو الأصل…"
            className="w-64"
            aria-label="بحث في خطط الصيانة"
          />
        </div>

        <DataTable
          table={table}
          isLoading={isLoading}
          ariaLabel="جدول خطط الصيانة"
          emptyMessage="لم يتم العثور على خطط صيانة."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={visiblePlans.length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      </div>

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
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">رقم الخطة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{toggleTarget.planNumber}</bdi></dd>
            <dt className="text-muted-foreground">اسم الخطة</dt>
            <dd className="min-w-0 break-words">{toggleTarget.name}</dd>
            <dt className="text-muted-foreground">الأصل</dt>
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
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">رقم الخطة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{generateTarget.planNumber}</bdi></dd>
            <dt className="text-muted-foreground">اسم الخطة</dt>
            <dd className="min-w-0 break-words">{generateTarget.name}</dd>
            <dt className="text-muted-foreground">الأصل</dt>
            <dd className="min-w-0 break-words">{generateTarget.assetName}</dd>
          </dl>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
