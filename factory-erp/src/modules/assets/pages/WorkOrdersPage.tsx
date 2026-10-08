import { useState, useMemo, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useWorkOrderList, useCreateWorkOrder, useUpdateWorkOrder, useStartWorkOrder, useCompleteWorkOrder, useCancelWorkOrder, useRecordWorkOrderTask, useMaintenancePlanList, useMaintenancePlan } from '../hooks/useMaintenance';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useSparePartList, useAssetList } from '../hooks/useAsset';
import { useUserList } from '../../../hooks/useUsers';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { assetOption, productOption } from '../../../lib/selectLabels';
import { fmtCurrency, fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { ScanButton } from '../../../components/ux/ScanButton';
import type { MaintenanceWorkOrder, MaintenanceStatus, MaintenanceType, MaintenancePriority, SparePart, Asset } from '../../../types/firebase';

const workOrderColumnHelper = createColumnHelper<MaintenanceWorkOrder>();
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// The list is client-side searched (dashboard identity links arrive as
// `?search=` tokens), so the fetch has to be wide enough that a deep link
// cannot silently land on a partial list. Hitting the cap is stated in the UI
// rather than passed off as "these are all the orders".
const WORK_ORDER_FETCH_LIMIT = 500;

interface PartLine {
  sparePart: SparePart;
  quantity: number;
}

const statusFilters = [
  { value: '', label: 'جميع الحالات' },
  { value: 'scheduled', label: 'مجدول' },
  { value: 'in_progress', label: 'قيد التنفيذ' },
  { value: 'completed', label: 'مكتمل' },
  { value: 'cancelled', label: 'ملغي' },
];

const typeOptions = [
  { value: 'preventive', label: 'وقائي' },
  { value: 'corrective', label: 'تصحيحي' },
  { value: 'emergency', label: 'طوارئ' },
  { value: 'predictive', label: 'تنبؤي' },
];

const priorityOptions = [
  { value: 'low', label: 'منخفض' },
  { value: 'medium', label: 'متوسط' },
  { value: 'high', label: 'مرتفع' },
  { value: 'critical', label: 'حرج' },
];

function toDateInputValue(value: unknown): string {
  if (value == null) return '';
  const candidate = value as { toDate?: () => Date; seconds?: number };
  let date: Date;
  if (typeof candidate.toDate === 'function') {
    date = candidate.toDate();
  } else if (typeof candidate.seconds === 'number') {
    date = new Date(candidate.seconds * 1000);
  } else {
    date = value instanceof Date ? value : new Date(value as string | number);
  }
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

// A legacy work order can be missing its scheduled date entirely; the column
// must show a dash rather than throw or blank the whole table.
function scheduledDateMillis(wo: MaintenanceWorkOrder): number {
  const value = wo.scheduledDate as { toMillis?: () => number; seconds?: number } | undefined;
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  return 0;
}

// Legacy part lines stored their costs as strings, so the sum coerces instead
// of concatenating into a nonsense number.
function sumPartCost(parts: MaintenanceWorkOrder['partsUsed']): number {
  return parts.reduce((sum, p) => {
    const cost = typeof p.totalCost === 'string' ? Number(p.totalCost) : p.totalCost;
    return sum + (typeof cost === 'number' && Number.isFinite(cost) ? cost : 0);
  }, 0);
}

const emptyEditForm = () => ({
  title: '', description: '', priority: 'medium' as MaintenancePriority,
  scheduledDate: '', estimatedDurationMinutes: '60', assignedToName: '',
  taskDescriptions: '',
});

const initialFormState = () => ({
  title: '', description: '', maintenanceType: 'preventive' as MaintenanceType,
  priority: 'medium' as MaintenancePriority, assetTag: '', assetName: '', assetId: '',
  scheduledDate: new Date().toISOString().slice(0, 10), estimatedDurationMinutes: '60',
  assignedTo: '', assignedToName: '', taskDescription: '',
});

export default function WorkOrdersPage() {
  const { hasPermission, user } = useAuthStore();
  const canWrite = hasPermission('assets:write');
  const canComplete = canWrite && hasPermission('maintenance:write');
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  // URL-search-param support (navigation/display only): `?search=` seeds the
  // local search box, e.g. from the maintenance dashboard identity links.
  // Filtering is client-side over the loaded rows; no payload changes.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [statusFilter, setStatusFilter] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [form, setForm] = useState({
    title: '', description: '', maintenanceType: 'preventive' as MaintenanceType,
    priority: 'medium' as MaintenancePriority, assetTag: '', assetName: '', assetId: '',
    scheduledDate: new Date().toISOString().slice(0, 10), estimatedDurationMinutes: '60',
    assignedTo: '', assignedToName: '', taskDescription: '',
  });
  const [completeTarget, setCompleteTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [startTarget, setStartTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [checklistTarget, setChecklistTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [editTarget, setEditTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [editForm, setEditForm] = useState(emptyEditForm());
  const [editError, setEditError] = useState('');
  const [completeForm, setCompleteForm] = useState({ completionNotes: '', actualCost: '', downtimeHours: '', actualDurationMinutes: '' });
  const [partsLines, setPartsLines] = useState<PartLine[]>([]);
  const [selectedPartId, setSelectedPartId] = useState('');
  const [selectedPartQty, setSelectedPartQty] = useState('1');
  const [formError, setFormError] = useState('');
  const [checklistError, setChecklistError] = useState('');

  const { data: workOrders, isLoading, error: listError, refetch } = useWorkOrderList({
    status: (statusFilter || undefined) as MaintenanceStatus | undefined,
    limit: WORK_ORDER_FETCH_LIMIT,
  });
  const { data: spareParts } = useSparePartList({ limit: 500 });
  const { data: assets } = useAssetList({ limit: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const { data: maintenancePlans } = useMaintenancePlanList({ limit: 500 });
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const planData = useMaintenancePlan(selectedPlanId);

  useEffect(() => {
    if (formOpen) {
      setForm(initialFormState());
      setSelectedPlanId('');
    } else {
      setForm(initialFormState());
      setSelectedPlanId('');
    }
  }, [formOpen]);

  const assigneeOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((u) => ({ value: u.id, label: u.displayName }))];
  }, [userList]);

  const maintenancePlansOptions = useMemo(() => {
    return maintenancePlans?.map((p) => ({
      value: p.id,
      label: p.name ?? p.planNumber ?? '—',
    })) ?? [];
  }, [maintenancePlans]);

  // C-13: watch selected plan and auto-fill the 5 fields from the plan
  useEffect(() => {
    if (!selectedPlanId || !planData.data) return;
    const plan = planData.data;
    const taskDesc = plan.tasks?.[0]?.description ?? plan.tasks?.map(t => t.description).join('\n') ?? '';
    setForm((prev) => ({
      ...prev,
      maintenanceType: plan.maintenanceType ?? prev.maintenanceType,
      estimatedDurationMinutes: String(plan.estimatedDurationMinutes ?? prev.estimatedDurationMinutes),
      assignedTo: plan.assignedTo ?? prev.assignedTo,
      assignedToName: plan.assignedToName ?? prev.assignedToName,
      taskDescription: taskDesc,
    }));
  }, [selectedPlanId, planData.data]);

  const assetOptions = useMemo(() => {
    const rows = assets ?? [];
    return [{ value: '', label: 'اختر الأصل' }, ...rows.map((a) => assetOption({ id: a.id, assetTag: a.assetTag, name: a.name, location: a.location ?? a.warehouseName, status: a.status }))];
  }, [assets]);

  // Display-only lookup: asset doc -> status/location context, from the already-loaded list.
  const assetById = useMemo(() => {
    const m = new Map<string, Asset>();
    for (const a of assets ?? []) m.set(a.id, a);
    return m;
  }, [assets]);

  // Client-side search over the loaded rows (space-separated tokens, OR-matched
  // so dashboard links can pre-filter several identities at once).
  const visibleWorkOrders = useMemo(() => {
    let rows = workOrders ?? [];
    if (mineOnly && user?.id) {
      rows = rows.filter((wo) => wo.assignedTo === user.id);
    }
    const tokens = search.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
    if (tokens.length === 0) return rows;
    return rows.filter((wo) => {
      const hay = `${wo.workOrderNumber} ${wo.title} ${wo.assetTag} ${wo.assetName} ${wo.assignedToName ?? ''}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    });
  }, [workOrders, search, mineOnly, user?.id]);

  const truncated = (workOrders ?? []).length >= WORK_ORDER_FETCH_LIMIT;

  const priorityLabel = (p: MaintenanceWorkOrder['priority']) =>
    priorityOptions.find((o) => o.value === p)?.label ?? p;
  const typeLabel = (t: MaintenanceWorkOrder['maintenanceType']) =>
    typeOptions.find((o) => o.value === t)?.label ?? t;

  const handleAssetPick = (assetId: string) => {
    const a = (assets ?? []).find((x) => x.id === assetId);
    setForm((f) => ({ ...f, assetId, assetTag: a?.assetTag ?? '', assetName: a?.name ?? '' }));
  };
  const createMutation = useCreateWorkOrder();
  const updateMutation = useUpdateWorkOrder();
  const startMutation = useStartWorkOrder();
  const completeMutation = useCompleteWorkOrder();
  const cancelMutation = useCancelWorkOrder();
  const recordTaskMutation = useRecordWorkOrderTask();

  const handleAssigneePick = (userId: string, setter: (next: { assignedTo: string; assignedToName: string }) => void) => {
    const picked = (userList?.data ?? []).find((u) => u.id === userId);
    setter({ assignedTo: picked?.id ?? '', assignedToName: picked?.displayName ?? '' });
  };

  const openEdit = (wo: MaintenanceWorkOrder) => {
    setEditForm({
      title: wo.title,
      description: wo.description ?? '',
      priority: wo.priority,
      scheduledDate: toDateInputValue(wo.scheduledDate),
      estimatedDurationMinutes: String(wo.estimatedDurationMinutes ?? 0),
      assignedToName: wo.assignedTo ?? '',
      taskDescriptions: (wo.tasks ?? []).map((t) => t.description).join('\n'),
    });
    setEditError('');
    setEditTarget(wo);
  };

  const handleEdit = async () => {
    if (!editTarget) return;
    if (!editForm.title.trim()) { setEditError('العنوان مطلوب'); return; }
    if (!editForm.scheduledDate) { setEditError('التاريخ المجدول مطلوب'); return; }
    if (Number(editForm.estimatedDurationMinutes) < 0) { setEditError('المدة التقديرية لا يمكن أن تكون سالبة'); return; }
    const assignee = (userList?.data ?? []).find((u) => u.id === editForm.assignedToName);
    try {
      await updateMutation.mutateAsync({
        id: editTarget.id,
        data: {
          title: editForm.title,
          description: editForm.description || undefined,
          priority: editForm.priority,
          scheduledDate: new Date(editForm.scheduledDate),
          estimatedDurationMinutes: Number(editForm.estimatedDurationMinutes),
          assignedTo: assignee?.id ?? '',
          assignedToName: assignee?.displayName,
          tasks: editForm.taskDescriptions
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((description, index) => ({ description, stepNumber: index + 1 })),
        },
      });
      setEditTarget(null);
      setEditError('');
    } catch (e) {
      setEditError(toUserMessage(e, { fallback: 'فشل في حفظ التعديلات' }));
    }
  };

  const resetCompleteDialog = () => {
    setCompleteTarget(null);
    setCompleteForm({ completionNotes: '', actualCost: '', downtimeHours: '', actualDurationMinutes: '' });
    setPartsLines([]);
    setSelectedPartId('');
    setSelectedPartQty('1');
  };

  const resetChecklistDialog = () => {
    setChecklistTarget(null);
    setChecklistError('');
  };

  const addPartLine = () => {
    if (!selectedPartId) return;
    const part = (spareParts ?? []).find((p) => p.id === selectedPartId);
    if (!part) return;
    const qty = Math.max(1, Number(selectedPartQty) || 1);
    setPartsLines((prev) => {
      const existing = prev.find((l) => l.sparePart.id === part.id);
      if (existing) {
        return prev.map((l) => (l.sparePart.id === part.id ? { ...l, quantity: l.quantity + qty } : l));
      }
      return [...prev, { sparePart: part, quantity: qty }];
    });
    setSelectedPartId('');
    setSelectedPartQty('1');
  };

  const handleCreate = async () => {
    if (!form.title || !form.assetId) { setFormError('العنوان والأصل مطلوبان'); return; }
    if (!form.scheduledDate) { setFormError('التاريخ المجدول مطلوب'); return; }
    if (Number(form.estimatedDurationMinutes) < 0) { setFormError('المدة التقديرية لا يمكن أن تكون سالبة'); return; }
    try {
      await createMutation.mutateAsync({
        title: form.title, description: form.description || undefined,
        maintenanceType: form.maintenanceType, priority: form.priority,
        assetId: form.assetId || form.assetTag, assetTag: form.assetTag, assetName: form.assetName,
        scheduledDate: new Date(form.scheduledDate),
        estimatedDurationMinutes: Number(form.estimatedDurationMinutes),
        assignedTo: form.assignedTo || undefined,
        assignedToName: form.assignedToName || undefined,
        tasks: form.taskDescription ? [{ description: form.taskDescription, stepNumber: 1 }] : [],
      });
      setFormOpen(false);
      setForm({ title: '', description: '', maintenanceType: 'preventive', priority: 'medium', assetTag: '', assetName: '', assetId: '', scheduledDate: new Date().toISOString().slice(0, 10), estimatedDurationMinutes: '60', assignedTo: '', assignedToName: '', taskDescription: '' });
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء أمر العمل' }));
    }
  };

  const handleComplete = async () => {
    if (!completeTarget) return;
    try {
    // NOTE: spare-part stock deduction + usage records happen atomically
    // inside completeWorkOrder (single transaction). Do NOT call
    // recordSparePartUsage here too — that double-decrements stock and
    // writes duplicate usage docs.
    await completeMutation.mutateAsync({
      id: completeTarget.id,
      completionNotes: completeForm.completionNotes || undefined,
      actualCost: completeForm.actualCost ? Number(completeForm.actualCost) : undefined,
      downtimeHours: completeForm.downtimeHours ? Number(completeForm.downtimeHours) : undefined,
      actualDurationMinutes: completeForm.actualDurationMinutes ? Number(completeForm.actualDurationMinutes) : undefined,
      partsUsed: partsLines.map((l) => ({
        sparePartId: l.sparePart.id,
        sparePartCode: l.sparePart.code,
        sparePartName: l.sparePart.name,
        quantity: l.quantity,
        unitCost: l.sparePart.unitCost,
        totalCost: l.quantity * l.sparePart.unitCost,
      })),
    });
    resetCompleteDialog();
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إتمام أمر العمل.' }) });
    }
  };

  const handleTaskToggle = async (taskId: string, isCompleted: boolean) => {
    if (!checklistTarget) return;
    try {
      await recordTaskMutation.mutateAsync({ id: checklistTarget.id, taskId, isCompleted });
    } catch (e) {
      setChecklistError(toUserMessage(e, { fallback: 'تعذر تحديث المهمة' }));
    }
  };

  const columns = [
    workOrderColumnHelper.accessor('workOrderNumber', {
      header: 'رقم أمر العمل',
      // C13: a Latin work-order number in an RTL cell — isolated so the bidi
      // algorithm cannot reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-medium">{info.getValue()}</bdi>,
    }),
    workOrderColumnHelper.accessor('title', {
      header: 'العنوان',
      // D5: `truncate` is already paired with `title` — the full title stays
      // reachable on hover.
      cell: (info) => <span className="block max-w-[200px] truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    workOrderColumnHelper.accessor('maintenanceType', {
      header: 'النوع',
      cell: (info) => <StatusBadge status={info.getValue()} />,
      meta: { className: 'hidden md:table-cell' },
    }),
    workOrderColumnHelper.accessor('priority', {
      header: 'الأولوية',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    workOrderColumnHelper.display({
      id: 'asset',
      header: 'الأصل',
      cell: (info) => {
        const wo = info.row.original;
        const a = assetById.get(wo.assetId);
        return (
          <span>
            <span className="max-w-[160px] truncate" title={wo.assetName}>{wo.assetName}</span>
            {wo.assetTag && (
              <span className="block text-xs text-muted-foreground"><bdi dir="ltr">{wo.assetTag}</bdi></span>
            )}
            {a && (
              <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs">
                <StatusBadge status={a.status} />
                {(a.location || a.warehouseName) && (
                  <span className="max-w-[120px] truncate text-muted-foreground" title={a.location || a.warehouseName}>{a.location || a.warehouseName}</span>
                )}
              </span>
            )}
          </span>
        );
      },
    }),
    workOrderColumnHelper.accessor((wo) => scheduledDateMillis(wo), {
      id: 'scheduledDate',
      header: 'المجدول',
      // C15: the bare `toLocaleDateString()` followed the BROWSER locale, so
      // this was the one date in the module printing a different numeral
      // system from every sibling.
      cell: (info) => (info.getValue() > 0 ? <bdi dir="ltr" className="whitespace-nowrap">{fmtDateShort(new Date(info.getValue()))}</bdi> : '—'),
      meta: { className: 'hidden sm:table-cell' },
    }),
    workOrderColumnHelper.accessor((wo) => wo.assignedToName ?? '', {
      id: 'assignee',
      header: 'المسؤول',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="max-w-[140px] truncate" title={v}>{v}</span> : '-';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    workOrderColumnHelper.display({
      id: 'parts',
      header: 'قطع الغيار',
      cell: (info) => {
        const wo = info.row.original;
        return wo.partsUsed && wo.partsUsed.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {wo.partsUsed.map((p) => (
              <Link
                key={p.sparePartId}
                to="/assets/spare-parts"
                className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-300 dark:hover:bg-blue-900"
                title={`${p.sparePartName} (${p.sparePartCode}) — ${p.quantity}`}
              >
                <span className="truncate">{p.sparePartName}</span>
                <bdi dir="ltr" className="shrink-0 text-blue-500 dark:text-blue-400">×{fmtNum(p.quantity)}</bdi>
              </Link>
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    workOrderColumnHelper.display({
      id: 'tasks',
      header: 'المهام',
      cell: (info) => {
        const wo = info.row.original;
        const tasks = wo.tasks ?? [];
        if (tasks.length === 0) return <span className="text-muted-foreground">—</span>;
        const done = tasks.filter((t) => t.isCompleted).length;
        return (
          // D21: figure pair gets `tabular-nums` + `<bdi>` so the two numbers
          // stay in reading order in the RTL cell.
          <bdi dir="ltr" className="text-xs tabular-nums whitespace-nowrap" title={`${done} من ${tasks.length} مكتملة`}>
            {done} / {tasks.length}
          </bdi>
        );
      },
      meta: { className: 'hidden md:table-cell text-end tabular-nums' },
    }),
    workOrderColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    workOrderColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const wo = info.row.original;
        return canWrite ? (
          /* E11: up to three inline `text-xs` buttons ≈14px tall with no
             padding and no touch target, in a non-wrapping cell. `flex-wrap` +
             44px targets fix both; D: the blue "بدء" gained the `dark:` pair
             the emerald one already had. */
          <div className="flex flex-wrap items-center gap-x-2">
            {wo.status === 'scheduled' && (
              <>
                <button onClick={() => setStartTarget(wo)} disabled={startMutation.isPending} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline disabled:opacity-50 dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8">بدء</button>
                <button onClick={() => openEdit(wo)} disabled={updateMutation.isPending} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-slate-700 hover:bg-slate-500/10 hover:underline disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-500/20 sm:min-h-8">تعديل</button>
              </>
            )}
            {wo.status === 'in_progress' && (wo.tasks ?? []).length > 0 && (
              <button onClick={() => { setChecklistError(''); setChecklistTarget(wo); }} disabled={recordTaskMutation.isPending} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-slate-700 hover:bg-slate-500/10 hover:underline disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-500/20 sm:min-h-8">المهام</button>
            )}
            {wo.status === 'in_progress' && (
              canComplete
                ? (
                  <button onClick={() => setCompleteTarget(wo)} disabled={completeMutation.isPending} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8">إكمال</button>
                )
                : (
                  <span className="min-h-[44px] px-2 py-3 text-xs text-muted-foreground sm:min-h-0 sm:py-0" title="يتطلب صلاحية maintenance:write لإتمام أمر العمل">إكمال</span>
                )
            )}
            {(wo.status === 'scheduled' || wo.status === 'in_progress') && (
              <button onClick={() => setCancelTarget(wo)} disabled={cancelMutation.isPending} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:underline disabled:opacity-50 sm:min-h-8">إلغاء</button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  const table = useReactTable({
    data: visibleWorkOrders ?? [],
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
      title="أوامر صيانة العمل"
      description="تتبع وإدارة مهام الصيانة"
      actions={canWrite && (
        <button onClick={() => setFormOpen(true)} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">أمر عمل جديد</button>
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {/* F5: the picker had neither `label` nor `ariaLabel`, so its only
              accessible name was the placeholder — which the chosen value
              replaces the instant one is selected. */}
          <SelectField ariaLabel="تصفية حسب حالة أمر العمل" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />
          <TextField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث برقم الأمر أو الأصل…" className="w-64" aria-label="بحث في أوامر العمل" />
          {user?.id && (
            <label className="flex h-9 items-center gap-2 rounded-md border px-3 text-sm">
              <input
                type="checkbox"
                checked={mineOnly}
                onChange={(e) => setMineOnly(e.target.checked)}
                className="h-4 w-4"
              />
              <span>أوامري فقط</span>
            </label>
          )}
        </div>

        {truncated && (
          <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            يعرض الجدول أول <bdi dir="ltr">{fmtNum(WORK_ORDER_FETCH_LIMIT)}</bdi> أمر عمل فقط — استخدم تصفية الحالة أو البحث لتضييق النتائج.
          </p>
        )}

        <DataTable
          table={table}
          isLoading={isLoading}
          error={listError ?? null}
          onRefresh={() => { void refetch(); }}
          ariaLabel="جدول أوامر العمل"
          emptyMessage="لم يتم العثور على أوامر عمل."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={(visibleWorkOrders ?? []).length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      </div>

      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="أمر عمل جديد" onSave={handleCreate} saveLabel="إنشاء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="العنوان" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="خطة الصيانة (اختياري)" value={selectedPlanId} onChange={(e) => { setSelectedPlanId(e.target.value); if (formError) setFormError(''); }} options={maintenancePlansOptions} placeholder="اختر خطة صيانة لملء الحقول تلقائياً" />
        <SelectField label="النوع" value={form.maintenanceType} onChange={(e) => setForm((f) => ({ ...f, maintenanceType: e.target.value as MaintenanceType }))} options={typeOptions} />
        <SelectField label="الأولوية" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as MaintenancePriority }))} options={priorityOptions} />
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <SelectField label="الأصل" value={form.assetId} onChange={(e) => handleAssetPick(e.target.value)} options={assetOptions} required />
          </div>
          <ScanButton onScan={(v) => {
            const found = (assets ?? []).find((a) => a.assetTag === v || a.id === v);
            if (found) handleAssetPick(found.id);
          }} />
        </div>
        <TextField label="التاريخ المجدول" type="date" value={form.scheduledDate} onChange={(e) => setForm((f) => ({ ...f, scheduledDate: e.target.value }))} required />
        <TextField label="المدة التقديرية (دقيقة)" type="number" min={0} value={form.estimatedDurationMinutes} onChange={(e) => setForm((f) => ({ ...f, estimatedDurationMinutes: e.target.value }))} />
        <SelectField label="المسؤول" value={form.assignedTo} onChange={(e) => handleAssigneePick(e.target.value, (next) => setForm((f) => ({ ...f, ...next })))} options={assigneeOptions} />
        <TextField label="وصف المهمة" value={form.taskDescription} onChange={(e) => setForm((f) => ({ ...f, taskDescription: e.target.value }))} />
      </FormDialog>

      <FormDialog
        open={!!editTarget}
        onOpenChange={(open) => { if (!open) { setEditTarget(null); setEditError(''); } }}
        title={`تعديل ${editTarget?.workOrderNumber ?? ''}`}
        description="يمكن تعديل أمر العمل ما دام لم يبدأ التنفيذ."
        saveLabel="حفظ التعديلات"
        onSave={handleEdit}
        isLoading={updateMutation.isPending}
        error={editError}
      >
        <TextField label="العنوان" value={editForm.title} onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={editForm.description} onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="الأولوية" value={editForm.priority} onChange={(e) => setEditForm((f) => ({ ...f, priority: e.target.value as MaintenancePriority }))} options={priorityOptions} />
        <TextField label="التاريخ المجدول" type="date" value={editForm.scheduledDate} onChange={(e) => setEditForm((f) => ({ ...f, scheduledDate: e.target.value }))} required />
        <TextField label="المدة التقديرية (دقيقة)" type="number" min={0} value={editForm.estimatedDurationMinutes} onChange={(e) => setEditForm((f) => ({ ...f, estimatedDurationMinutes: e.target.value }))} />
        <SelectField label="المسؤول" value={editForm.assignedToName} onChange={(e) => setEditForm((f) => ({ ...f, assignedToName: e.target.value }))} options={assigneeOptions} />
        <TextAreaField label="المهام (سطر لكل مهمة)" value={editForm.taskDescriptions} onChange={(e) => setEditForm((f) => ({ ...f, taskDescriptions: e.target.value }))} />
      </FormDialog>

      <FormDialog open={!!completeTarget} onOpenChange={(open) => { if (!open) resetCompleteDialog(); }} title={`إكمال ${completeTarget?.workOrderNumber ?? ''}`} onSave={handleComplete} saveLabel="إكمال" isLoading={completeMutation.isPending}>
        {completeTarget && (
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">الأصل:</span> {completeTarget.assetName}{completeTarget.assetTag ? ` (${completeTarget.assetTag})` : ''}</p>
            <p><span className="font-medium">المشكلة:</span> {completeTarget.title}{completeTarget.description ? ` — ${completeTarget.description}` : ''}</p>
            <p><span className="font-medium">النوع:</span> {typeLabel(completeTarget.maintenanceType)} · <span className="font-medium">الأولوية:</span> {priorityLabel(completeTarget.priority)}</p>
            {completeTarget.partsUsed && completeTarget.partsUsed.length > 0 && (
              <p><span className="font-medium">قطع مسجلة:</span> <bdi dir="ltr">{fmtNum(completeTarget.partsUsed.length)}</bdi> · التكلفة <bdi dir="ltr">{fmtCurrency(sumPartCost(completeTarget.partsUsed))}</bdi></p>
            )}
          </div>
        )}
        <TextAreaField label="ملاحظات الإكمال" value={completeForm.completionNotes} onChange={(e) => setCompleteForm((f) => ({ ...f, completionNotes: e.target.value }))} />
        <TextField label="التكلفة الفعلية" type="number" min={0} value={completeForm.actualCost} onChange={(e) => setCompleteForm((f) => ({ ...f, actualCost: e.target.value }))} />
        <TextField label="ساعات التوقف" type="number" min={0} value={completeForm.downtimeHours} onChange={(e) => setCompleteForm((f) => ({ ...f, downtimeHours: e.target.value }))} />
        <TextField label="المدة الفعلية (دقيقة)" type="number" min={0} value={completeForm.actualDurationMinutes} onChange={(e) => setCompleteForm((f) => ({ ...f, actualDurationMinutes: e.target.value }))} />

        <div className="space-y-2 rounded-md border border-dashed p-3">
          <p className="text-sm font-medium">قطع الغيار المستخدمة</p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[10rem] flex-1">
              <SelectField
                label="القطعة"
                value={selectedPartId}
                onChange={(e) => setSelectedPartId(e.target.value)}
                options={(spareParts ?? [])
                  .filter((p) => p.stockQuantity > 0)
                  .map((p) => productOption({ id: p.id, code: p.code, name: p.name }, { availableQty: p.stockQuantity }))}
                placeholder="اختر قطعة"
              />
            </div>
            <ScanButton onScan={(v) => {
              const found = (spareParts ?? []).find((p) => p.code === v || p.id === v);
              if (found) setSelectedPartId(found.id);
            }} />
            <div className="w-24">
              <TextField
                label="الكمية"
                type="number"
                min={1}
                value={selectedPartQty}
                onChange={(e) => setSelectedPartQty(e.target.value)}
              />
            </div>
            <button
              type="button"
              onClick={addPartLine}
              disabled={!selectedPartId}
              className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-md border border-input bg-background px-3 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              إضافة
            </button>
            </div>
          </div>
          {partsLines.length > 0 && (
            <div className="space-y-1">
              {partsLines.map((line) => (
                <div key={line.sparePart.id} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-sm">
                  <span className="font-medium">{line.sparePart.name}</span>
                  {/* C15: the `.toFixed(2)` pair rendered Latin digits inline in
                      an Arabic run; the shared ar-EG formatter keeps the
                      numeral system consistent, and `<bdi>` keeps the
                      figure+unit atomic. */}
                  <bdi dir="ltr" className="text-muted-foreground tabular-nums whitespace-nowrap">
                    {fmtNum(line.quantity, { maximumFractionDigits: 0 })} × {fmtCurrency(line.sparePart.unitCost)} = {fmtCurrency(line.quantity * line.sparePart.unitCost)}
                  </bdi>
                  <button
                    type="button"
                    onClick={() => setPartsLines((prev) => prev.filter((l) => l.sparePart.id !== line.sparePart.id))}
                    className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-500/10 hover:underline dark:text-red-400 dark:hover:bg-red-500/20 sm:min-h-8"
                  >
                    إزالة
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </FormDialog>

      <FormDialog
        open={!!checklistTarget}
        onOpenChange={(open) => { if (!open) resetChecklistDialog(); }}
        title={`مهام ${checklistTarget?.workOrderNumber ?? ''}`}
        description="سجّل تقدم تنفيذ المهام أثناء التنفيذ."
        saveLabel="تم"
        onSave={resetChecklistDialog}
        isLoading={recordTaskMutation.isPending}
        error={checklistError}
      >
        <ul className="space-y-2">
          {(checklistTarget?.tasks ?? []).map((task) => (
            <li key={task.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
              <span className="text-sm">
                <span className="font-medium">{task.stepNumber}. </span>
                {task.description}
                {task.completedAt != null && (
                  <span className="block text-xs text-muted-foreground">أُنجزت</span>
                )}
              </span>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={task.isCompleted}
                  disabled={recordTaskMutation.isPending}
                  onChange={(e) => handleTaskToggle(task.id, e.target.checked)}
                  aria-label={`تسجيل إنجاز: ${task.description}`}
                  className="h-4 w-4"
                />
                <span className="text-xs text-muted-foreground">تم</span>
              </label>
            </li>
          ))}
        </ul>
      </FormDialog>

      {/* Start confirm: names the target + consequence; same mechanics (start with id only) */}
      <ConfirmDialog
        open={!!startTarget}
        onOpenChange={(open) => { if (!open) setStartTarget(null); }}
        title="بدء أمر العمل"
        description={startTarget ? `سيبدأ أمر العمل ${startTarget.workOrderNumber} (${startTarget.title}) على الأصل ${startTarget.assetName}؟` : ''}
        confirmLabel="تأكيد البدء"
        onConfirm={() => { if (startTarget) startMutation.mutate(startTarget.id); setStartTarget(null); }}
        isLoading={startMutation.isPending}
      >
        {/* A5: the facts moved out of the non-scrolling header into the
            scrolling body. Nothing was removed. */}
        {startTarget && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">رقم أمر العمل</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{startTarget.workOrderNumber}</bdi></dd>
            <dt className="text-muted-foreground">العنوان</dt>
            <dd className="min-w-0 break-words">{startTarget.title}</dd>
            <dt className="text-muted-foreground">الأصل</dt>
            <dd className="min-w-0 break-words">{startTarget.assetName}</dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">سينتقل إلى قيد التنفيذ.</dd>
          </dl>
        )}
      </ConfirmDialog>

      {/* Cancel confirm: names the target + consequence; no reason input (cancel service takes id only) */}
      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء أمر العمل"
        description={cancelTarget ? `سيتم إلغاء أمر العمل ${cancelTarget.workOrderNumber} (${cancelTarget.title}) على الأصل ${cancelTarget.assetName}؟` : ''}
        confirmLabel="تأكيد الإلغاء"
        variant="destructive"
        onConfirm={() => { if (cancelTarget) cancelMutation.mutate(cancelTarget.id); setCancelTarget(null); }}
        isLoading={cancelMutation.isPending}
      >
        {cancelTarget && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">رقم أمر العمل</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{cancelTarget.workOrderNumber}</bdi></dd>
            <dt className="text-muted-foreground">العنوان</dt>
            <dd className="min-w-0 break-words">{cancelTarget.title}</dd>
            <dt className="text-muted-foreground">الأصل</dt>
            <dd className="min-w-0 break-words">{cancelTarget.assetName}</dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">لن يمكن تنفيذه بعد الإلغاء.</dd>
          </dl>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
