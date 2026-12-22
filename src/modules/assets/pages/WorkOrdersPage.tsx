import { useState, useMemo, useEffect, useId, type ReactNode } from 'react';
import { deleteField } from 'firebase/firestore';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useWorkOrderList, useCreateWorkOrder, useUpdateWorkOrder, useStartWorkOrder, useCompleteWorkOrder, useCancelWorkOrder, useRecordWorkOrderTask, useMaintenancePlanList, useMaintenancePlan } from '../hooks/useMaintenance';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useSparePartList, useAssetList } from '../hooks/useAsset';
import { useUserList } from '../../../hooks/useUsers';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { assetOption, productOption } from '../../../lib/selectLabels';
import { fmtCurrency, fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { ScanButton } from '../../../components/ux/ScanButton';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';
import type { MaintenanceWorkOrder, MaintenanceStatus, MaintenanceType, MaintenancePriority, SparePart, Asset } from '../../../types/firebase';

const workOrderColumnHelper = createColumnHelper<MaintenanceWorkOrder>();
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

// The list is client-side searched (dashboard identity links arrive as
// `?search=` tokens), so the fetch has to be wide enough that a deep link
// cannot silently land on a partial list. Hitting the cap is stated in the UI
// rather than passed off as "these are all the orders".
const WORK_ORDER_FETCH_LIMIT = 500;

/**
 * Mirrors `DataTable`'s stalled-read guard: an offline `onSnapshot` against an
 * empty cache neither resolves nor rejects, so the skeleton must eventually
 * admit the load cannot proceed instead of animating forever.
 */
const LOADING_TIMEOUT_MS = 15_000;

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100];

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

function workOrderStatusTone(status: string): Tone {
  switch (status) {
    case 'scheduled':
      return 'info';
    case 'in_progress':
      return 'primary';
    case 'completed':
      return 'success';
    case 'cancelled':
      return 'neutral';
    default:
      return 'neutral';
  }
}

function typeTone(type: string): Tone {
  switch (type) {
    case 'preventive':
      return 'info';
    case 'corrective':
      return 'warning';
    case 'emergency':
      return 'error';
    case 'predictive':
      return 'primary';
    default:
      return 'neutral';
  }
}

function priorityTone(priority: string): Tone {
  switch (priority) {
    case 'critical':
      return 'error';
    case 'high':
      return 'warning';
    case 'medium':
      return 'info';
    default:
      return 'neutral';
  }
}

function assetStatusTone(status: string): Tone {
  switch (status) {
    case 'active':
      return 'success';
    case 'maintenance':
      return 'warning';
    case 'breakdown':
      return 'error';
    default:
      return 'neutral';
  }
}

/**
 * The shared `StatusBadge` vocabulary (Arabic label + unlabelled fallback)
 * restyled with the warm container tokens. A status is never conveyed by
 * colour alone: the Arabic label is always rendered, and an unknown token keeps
 * the warning glyph plus its `dir="ltr"` isolate.
 */
function StatusPill({ status, tone, icon }: { status: string; tone: Tone; icon?: ReactNode }) {
  const label = statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-0.5 font-warm-label text-warm-label-sm',
        toneClasses[tone],
      )}
    >
      {icon}
      {label ?? (
        <>
          <WarnIcon />
          <bdi dir="ltr">{status}</bdi>
        </>
      )}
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

function WarnIcon({ size = 12 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block align-[-1px]">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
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
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={flip ? 'rtl:scale-x-[-1]' : undefined}>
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

const rowActionBase =
  'inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm-sm px-2 font-warm-label text-warm-label-sm transition-colors disabled:opacity-50 sm:min-h-8';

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
  const pageSizeLabelId = useId();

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

  // Stalled-read guard (same contract as DataTable): reset on the
  // loading -> not-loading transition during render, arm the timer otherwise.
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  const [stalled, setStalled] = useState(false);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = listError ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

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
          // `firestore.rules` validates `assignedTo` with
          // validOptionalNonEmptyString, so writing '' was rejected. Clearing
          // the assignee must DELETE the fields (omitting them would silently
          // keep the old assignee).
          ...(assignee
            ? { assignedTo: assignee.id, assignedToName: assignee.displayName }
            : { assignedTo: deleteField(), assignedToName: deleteField() }),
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
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-md font-medium text-light-primary dark:text-dark-primary">{info.getValue()}</bdi>,
    }),
    workOrderColumnHelper.accessor('title', {
      header: 'العنوان',
      // D5: `truncate` is already paired with `title` — the full title stays
      // reachable on hover.
      cell: (info) => <span className="block max-w-[200px] truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    workOrderColumnHelper.accessor('maintenanceType', {
      header: 'النوع',
      cell: (info) => <StatusPill status={info.getValue()} tone={typeTone(info.getValue())} />,
      meta: { className: 'hidden md:table-cell' },
    }),
    workOrderColumnHelper.accessor('priority', {
      header: 'الأولوية',
      cell: (info) => <StatusPill status={info.getValue()} tone={priorityTone(info.getValue())} />,
    }),
    workOrderColumnHelper.display({
      id: 'asset',
      header: 'الأصل',
      cell: (info) => {
        const wo = info.row.original;
        const a = assetById.get(wo.assetId);
        return (
          <span className="block">
            <span className="block max-w-[160px] truncate font-warm-body text-warm-body-md" title={wo.assetName}>{wo.assetName}</span>
            {wo.assetTag && (
              <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{wo.assetTag}</bdi></span>
            )}
            {a && (
              <span className="mt-1 flex flex-wrap items-center gap-1">
                <StatusPill status={a.status} tone={assetStatusTone(a.status)} />
                {(a.location || a.warehouseName) && (
                  <span className="max-w-[120px] truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={a.location || a.warehouseName}>{a.location || a.warehouseName}</span>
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
      cell: (info) => (info.getValue() > 0 ? <bdi dir="ltr" className="whitespace-nowrap tabular-nums">{fmtDateShort(new Date(info.getValue()))}</bdi> : '—'),
      meta: { className: 'hidden sm:table-cell' },
    }),
    workOrderColumnHelper.accessor((wo) => wo.assignedToName ?? '', {
      id: 'assignee',
      header: 'المسؤول',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="block max-w-[140px] truncate" title={v}>{v}</span> : '-';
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
                className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-full bg-light-primary-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-primary-container transition-colors hover:brightness-95 dark:bg-dark-primary-container dark:text-dark-on-primary-container"
                title={`${p.sparePartName} (${p.sparePartCode}) — ${p.quantity}`}
              >
                <span className="truncate">{p.sparePartName}</span>
                <bdi dir="ltr" className="shrink-0 opacity-80">×{fmtNum(p.quantity)}</bdi>
              </Link>
            ))}
          </div>
        ) : (
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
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
        if (tasks.length === 0) return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        const done = tasks.filter((t) => t.isCompleted).length;
        const pct = Math.round((done / tasks.length) * 100);
        return (
          // D21: figure pair gets `tabular-nums` + `<bdi>` so the two numbers
          // stay in reading order in the RTL cell.
          <span className="inline-flex flex-col items-end gap-1">
            <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm whitespace-nowrap tabular-nums" title={`${done} من ${tasks.length} مكتملة`}>
              {done} / {tasks.length}
            </bdi>
            <span aria-hidden="true" className="h-1 w-16 overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high">
              <span className="block h-full rounded-full bg-light-secondary dark:bg-dark-secondary" style={{ width: `${pct}%` }} />
            </span>
          </span>
        );
      },
      meta: { className: 'hidden md:table-cell text-end tabular-nums' },
    }),
    workOrderColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => (
        <StatusPill
          status={info.getValue()}
          tone={workOrderStatusTone(info.getValue())}
          icon={info.getValue() === 'completed' ? <CheckIcon /> : undefined}
        />
      ),
    }),
    workOrderColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const wo = info.row.original;
        return canWrite ? (
          /* E11: up to three inline `text-xs` buttons ≈14px tall with no
             padding and no touch target, in a non-wrapping cell. `flex-wrap` +
             44px targets fix both. */
          <div className="flex flex-wrap items-center gap-x-1">
            {wo.status === 'scheduled' && (
              <>
                <button onClick={() => setStartTarget(wo)} disabled={startMutation.isPending} className={cn(rowActionBase, 'text-light-info hover:bg-light-info-container dark:text-dark-info dark:hover:bg-dark-info-container')}>بدء</button>
                <button onClick={() => openEdit(wo)} disabled={updateMutation.isPending} className={cn(rowActionBase, 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container')}>تعديل</button>
              </>
            )}
            {wo.status === 'in_progress' && (wo.tasks ?? []).length > 0 && (
              <button onClick={() => { setChecklistError(''); setChecklistTarget(wo); }} disabled={recordTaskMutation.isPending} className={cn(rowActionBase, 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container')}>المهام</button>
            )}
            {wo.status === 'in_progress' && (
              canComplete && wo.createdBy !== user?.id
                ? (
                  <button onClick={() => setCompleteTarget(wo)} disabled={completeMutation.isPending} className={cn(rowActionBase, 'text-light-success hover:bg-light-success-container dark:text-dark-success dark:hover:bg-dark-success-container')}>إكمال</button>
                )
                : (
                  <span className="inline-flex min-h-[44px] items-center px-2 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant sm:min-h-0" title={wo.createdBy === user?.id ? 'لا يمكنك إتمام أمر عمل أنشأته بنفسك' : 'يتطلب صلاحية maintenance:write لإتمام أمر العمل'}>إكمال</span>
                )
            )}
            {(wo.status === 'scheduled' || wo.status === 'in_progress') && (
              <button onClick={() => setCancelTarget(wo)} disabled={cancelMutation.isPending} className={cn(rowActionBase, 'text-light-error hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container')}>إلغاء</button>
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

  const rows = table.getRowModel().rows;
  const totalItems = (visibleWorkOrders ?? []).length;
  const pageIndex = table.getState().pagination.pageIndex;
  const pageSize = table.getState().pagination.pageSize;
  const displayCount = Math.max(table.getPageCount(), 1);
  const rangeFrom = totalItems === 0 ? 0 : pageIndex * pageSize + 1;
  const rangeTo = totalItems === 0 ? 0 : Math.min((pageIndex + 1) * pageSize, totalItems);

  return (
    <div
      dir="rtl"
      className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
    >
      {/* Page header */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">أوامر الصيانة والأصول الصناعية</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">جدولة الصيانة الوقائية ومعالجة الأعطال الطارئة وتكلفة قطع الغيار.</p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <PlusIcon />
            <span>فتح أمر صيانة</span>
          </button>
        )}
      </div>

      {/* Filter & search bar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-center gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[280px]">
          <SearchIcon className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الأمر أو الأصل…"
            aria-label="بحث في أوامر العمل"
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

        <select
          aria-label="تصفية حسب حالة أمر العمل"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] min-w-[10rem] rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
        >
          {statusFilters.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>

        {user?.id && (
          <label className="flex min-h-[44px] cursor-pointer items-center gap-gutter-sm rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
            <input
              type="checkbox"
              checked={mineOnly}
              onChange={(e) => setMineOnly(e.target.checked)}
              className="h-4 w-4 accent-light-primary dark:accent-dark-primary"
            />
            <span>أوامري فقط</span>
          </label>
        )}
      </section>

      {truncated && (
        <p role="status" className="rounded-warm-md border border-light-warning-container bg-light-warning-container/40 px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning-container dark:bg-dark-warning-container/30 dark:text-dark-on-warning-container">
          يعرض الجدول أول <bdi dir="ltr">{fmtNum(WORK_ORDER_FETCH_LIMIT)}</bdi> أمر عمل فقط — استخدم تصفية الحالة أو البحث لتضييق النتائج.
        </p>
      )}

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل أوامر العمل"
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
      ) : effectiveError ? (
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
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void refetch(); }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            حاول مرة أخرى
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لم يتم العثور على أوامر عمل.</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جرّب مسح المرشحات أو فتح أمر صيانة جديد.</p>
          </div>
          {(search.trim().length > 0 || statusFilter.length > 0 || mineOnly) && (
            <button
              type="button"
              onClick={() => { setSearch(''); setStatusFilter(''); setMineOnly(false); }}
              className="inline-flex min-h-[40px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              إعادة تعيين البحث
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-start" aria-label="جدول أوامر العمل">
              <caption className="sr-only">جدول أوامر العمل</caption>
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
      {!isLoading && !effectiveError && (
        <nav
          aria-label="التنقل بين الصفحات"
          className="flex min-w-0 flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span id={pageSizeLabelId}>صفوف لكل صفحة</span>
            <select
              value={pageSize}
              onChange={(e) => table.setPageSize(Number(e.target.value))}
              aria-labelledby={pageSizeLabelId}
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
              className={cn(
                'hidden h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary sm:inline-flex',
                pageIndex === 0
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
            >
              <ChevronIcon double flip="start" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(pageIndex - 1)}
              disabled={pageIndex === 0}
              aria-label="الصفحة السابقة"
              className={cn(
                'inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
                pageIndex === 0
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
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
              className={cn(
                'inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
                pageIndex >= displayCount - 1
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
            >
              <ChevronIcon flip="end" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(displayCount - 1)}
              disabled={pageIndex >= displayCount - 1}
              aria-label="الصفحة الأخيرة"
              className={cn(
                'hidden h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary sm:inline-flex',
                pageIndex >= displayCount - 1
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
            >
              <ChevronIcon double flip="end" />
            </button>
          </div>
        </nav>
      )}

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
          <div className="space-y-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
            <p><span className="font-warm-label text-warm-label-md">الأصل:</span> {completeTarget.assetName}{completeTarget.assetTag ? ` (${completeTarget.assetTag})` : ''}</p>
            <p><span className="font-warm-label text-warm-label-md">المشكلة:</span> {completeTarget.title}{completeTarget.description ? ` — ${completeTarget.description}` : ''}</p>
            <p><span className="font-warm-label text-warm-label-md">النوع:</span> {typeLabel(completeTarget.maintenanceType)} · <span className="font-warm-label text-warm-label-md">الأولوية:</span> {priorityLabel(completeTarget.priority)}</p>
            {completeTarget.partsUsed && completeTarget.partsUsed.length > 0 && (
              <p><span className="font-warm-label text-warm-label-md">قطع مسجلة:</span> <bdi dir="ltr">{fmtNum(completeTarget.partsUsed.length)}</bdi> · التكلفة <bdi dir="ltr">{fmtCurrency(sumPartCost(completeTarget.partsUsed))}</bdi></p>
            )}
          </div>
        )}
        <TextAreaField label="ملاحظات الإكمال" value={completeForm.completionNotes} onChange={(e) => setCompleteForm((f) => ({ ...f, completionNotes: e.target.value }))} />
        <TextField label="التكلفة الفعلية" type="number" min={0} value={completeForm.actualCost} onChange={(e) => setCompleteForm((f) => ({ ...f, actualCost: e.target.value }))} />
        <TextField label="ساعات التوقف" type="number" min={0} value={completeForm.downtimeHours} onChange={(e) => setCompleteForm((f) => ({ ...f, downtimeHours: e.target.value }))} />
        <TextField label="المدة الفعلية (دقيقة)" type="number" min={0} value={completeForm.actualDurationMinutes} onChange={(e) => setCompleteForm((f) => ({ ...f, actualDurationMinutes: e.target.value }))} />

        <div className="space-y-2 rounded-warm-md border border-dashed border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
          <p className="font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">قطع الغيار المستخدمة</p>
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
              className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
            >
              إضافة
            </button>
            </div>
          </div>
          {partsLines.length > 0 && (
            <div className="space-y-1">
              {partsLines.map((line) => (
                <div key={line.sparePart.id} className="flex flex-wrap items-center justify-between gap-2 rounded-warm-sm bg-light-surface-container px-3 py-2 font-warm-body text-warm-body-sm dark:bg-dark-surface-container">
                  <span className="font-warm-label text-warm-label-md">{line.sparePart.name}</span>
                  {/* C15: the `.toFixed(2)` pair rendered Latin digits inline in
                      an Arabic run; the shared ar-EG formatter keeps the
                      numeral system consistent, and `<bdi>` keeps the
                      figure+unit atomic. */}
                  <bdi dir="ltr" className="whitespace-nowrap tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {fmtNum(line.quantity, { maximumFractionDigits: 0 })} × {fmtCurrency(line.sparePart.unitCost)} = {fmtCurrency(line.quantity * line.sparePart.unitCost)}
                  </bdi>
                  <button
                    type="button"
                    onClick={() => setPartsLines((prev) => prev.filter((l) => l.sparePart.id !== line.sparePart.id))}
                    className={cn(rowActionBase, 'text-light-error hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container')}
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
            <li key={task.id} className="flex items-center justify-between gap-2 rounded-warm-md border border-light-outline-variant px-3 py-2 dark:border-dark-outline-variant">
              <span className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                <span className="font-warm-label text-warm-label-md">{task.stepNumber}. </span>
                {task.description}
                {task.completedAt != null && (
                  <span className="block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">أُنجزت</span>
                )}
              </span>
              <label className="flex items-center gap-2 font-warm-body text-warm-body-sm">
                <input
                  type="checkbox"
                  checked={task.isCompleted}
                  disabled={recordTaskMutation.isPending}
                  onChange={(e) => handleTaskToggle(task.id, e.target.checked)}
                  aria-label={`تسجيل إنجاز: ${task.description}`}
                  className="h-4 w-4 accent-light-primary dark:accent-dark-primary"
                />
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">تم</span>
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
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-md sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم أمر العمل</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{startTarget.workOrderNumber}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">العنوان</dt>
            <dd className="min-w-0 break-words">{startTarget.title}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الأصل</dt>
            <dd className="min-w-0 break-words">{startTarget.assetName}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">سينتقل إلى قيد التنفيذ.</dd>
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
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-md sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم أمر العمل</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{cancelTarget.workOrderNumber}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">العنوان</dt>
            <dd className="min-w-0 break-words">{cancelTarget.title}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الأصل</dt>
            <dd className="min-w-0 break-words">{cancelTarget.assetName}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">لن يمكن تنفيذه بعد الإلغاء.</dd>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}
