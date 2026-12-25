import { useMemo, useState, useEffect, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Timestamp } from 'firebase/firestore';
import { CircleCheck, CircleDot, Link2, Plus } from 'lucide-react';
import { useCapaList, useCreateCapa, useCompleteCapaAction, useVerifyCapa, useUpdateCapaStatus, useNcrList } from '../hooks/useQuality';
import { useUserList } from '../../../hooks/useUsers';
import { useProductList } from '../../../hooks/useProducts';
import { productOption } from '../../../lib/selectLabels';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import {
  defaultCapaSource,
  hasCompleteActionRow,
  buildCapaActionPayload,
  resolveUserDisplayName,
  trimToUndefined,
  findSourceNcr,
  ncrSeverityLabel,
  type CapaActionRow,
} from '../lib/capaFormDefaults';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import type { Capa, CapaType, Ncr } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';
import { isOpenCapa, isSettledCapa } from '../../../lib/capaOpenStatus';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';

const capaTypeOptions = [
  { value: 'corrective', label: 'تصحيحي' },
  { value: 'preventive', label: 'وقائي' },
  { value: 'corrective_and_preventive', label: 'تصحيحي ووقائي' },
];

const statusFilters = [
  { value: '', label: 'جميع الحالات' },
  { value: 'open', label: 'مفتوح' },
  { value: 'investigating', label: 'قيد التحقيق' },
  { value: 'action_planned', label: 'مخطط له' },
  { value: 'implementing', label: 'قيد التنفيذ' },
  { value: 'verifying', label: 'قيد التحقق' },
  { value: 'effective', label: 'فعال' },
  { value: 'closed', label: 'مغلق' },
];

const priorityOptions = [
  { value: 'high', label: 'مرتفع' },
  { value: 'medium', label: 'متوسط' },
  { value: 'low', label: 'منخفض' },
];

const verificationOptions = [
  { value: 'effective', label: 'فعال' },
  { value: 'partially_effective', label: 'فعال جزئياً' },
  { value: 'ineffective', label: 'غير فعال' },
];

// ── Warm display helpers ────────────────────────────────────────────────────

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'primary' | 'secondary';

const pillTone: Record<Tone, string> = {
  neutral: 'bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  primary: 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
  secondary: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
};

function Pill({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-gutter-sm py-0.5 font-warm-label text-warm-label-sm', pillTone[tone], className)}>
      {children}
    </span>
  );
}

function capaStatusTone(status: Capa['status']): Tone {
  if (status === 'effective') return 'success';
  if (status === 'closed' || status === 'cancelled') return 'neutral';
  if (status === 'verifying') return 'warning';
  return 'info';
}

function actionStatusTone(status: string): Tone {
  if (status === 'completed') return 'success';
  if (status === 'overdue') return 'error';
  if (status === 'in_progress') return 'info';
  return 'neutral';
}

/** Status label from the shared Arabic map (same source StatusBadge used), never colour alone. */
function labelFor(status: string): string {
  return statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()] ?? status;
}

const primaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container';
const secondaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container';
const infoPanel =
  'rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container';

/**
 * The next legal forward step of the CAPA workflow. Without these controls the
 * workflow dead-ended: CAPAs are created `open`, completing an action requires
 * `action_planned`/`implementing`, and the page could only ever send `closed`
 * (legal from `effective`) - so no CAPA could progress at all.
 */
const NEXT_CAPA_STATUS: Partial<Record<Capa['status'], { status: Capa['status']; label: string }>> = {
  open: { status: 'investigating', label: 'بدء التحقيق' },
  investigating: { status: 'action_planned', label: 'اعتماد خطة الإجراءات' },
  action_planned: { status: 'implementing', label: 'بدء التنفيذ' },
  implementing: { status: 'verifying', label: 'إرسال للتحقق' },
};

export default function CapasPage() {
  const { hasPermission, user } = useAuthStore();
  const canWrite = hasPermission('quality:write');
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing status filter
  // from ?status= only; absent or unknown values keep the default.
  const [statusFilter, setStatusFilter] = useState(() => {
    const v = searchParams.get('status') ?? '';
    return statusFilters.some((o) => o.value === v) ? v : '';
  });
  // ?create=1 (quick-create FAB) opens the create dialog; consumed on close.
  // Openness derives from the param (no sync effect), so same-page FAB
  // navigation — which remounts nothing — works too.
  const createRequested = searchParams.get('create') === '1';
  const [formOpen, setFormOpenState] = useState('');
  const setFormOpen = (next: string) => {
    setFormOpenState(next);
    if (!next) {
      setSearchParams(
        (prev) => {
          if (!prev.has('create')) return prev;
          const cleaned = new URLSearchParams(prev);
          cleaned.delete('create');
          return cleaned;
        },
        { replace: true },
      );
    }
  };
  const [form, setForm] = useState(() => {
    const now = Date.now();
    const ncrId = searchParams.get('ncrId') ?? '';
    const ncrNumber = searchParams.get('ncrNumber') ?? '';
    return {
      title: ncrId ? `CAPA لـ ${ncrNumber}` : '',
      description: '',
      capaType: 'corrective' as CapaType,
      // Entry-point default: NCR-launched → 'ncr', manual → 'internal_review'.
      source: defaultCapaSource(ncrId),
      ncrId,
      ncrNumber,
      productId: searchParams.get('productId') ?? '',
      productCode: searchParams.get('productCode') ?? '',
      productName: searchParams.get('productName') ?? '',
      rootCause: searchParams.get('rootCause') ?? '',
      rootCauseCategory: searchParams.get('rootCauseCategory') ?? 'process',
      assignedTo: '',
      assignedToName: '',
      targetDate: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      priority: 'medium' as Capa['priority'],
      verificationCriteria: '',
      actions: [
        {
          description: '',
          responsible: '',
          dueDate: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        },
      ] as CapaActionRow[],
    };
  });
  const [verifyTarget, setVerifyTarget] = useState<Capa | null>(null);
  const [verifyResult, setVerifyResult] = useState('effective');
  const [completeActionTarget, setCompleteActionTarget] = useState<{ capa: Capa; actionId: string } | null>(null);
  const [actionNotes, setActionNotes] = useState('');
  const [closeTarget, setCloseTarget] = useState<Capa | null>(null);
  const [formError, setFormError] = useState('');

  const { data: capas, isLoading } = useCapaList({ status: statusFilter || undefined });
  const { data: userList } = useUserList({ pageSize: 500 });
  // Display-only NCR read for the card-header severity/title join (no payload changes).
  const { data: ncrList } = useNcrList();
  const { data: productList } = useProductList({ pageSize: 500 });

  // Assignee identity: option value is the user id; the name resolves
  // display-side and stays backward compatible with legacy display-name values.
  const userNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of userList?.data ?? []) m.set(u.id, u.displayName);
    return m;
  }, [userList]);

  // C-11: NCR picker for CAPA form - derive description, priority, assignedTo from NCR
  const ncrOptions = useMemo(() => {
    const rows = ncrList ?? [];
    return [{ value: '', label: 'اختر تقرير عدم المطابقة' }, ...rows.map((n) => ({ value: n.id, label: `${n.ncrNumber} - ${n.title}` }))];
  }, [ncrList]);

  useEffect(() => {
    if (!form.ncrId) return;
    const ncr = ncrList?.find((n) => n.id === form.ncrId);
    if (ncr) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setForm((f) => ({
        ...f,
        description: f.description || ncr.description,
        priority: ncr.severity === 'critical' ? 'high' : ncr.severity === 'major' ? 'medium' : 'low',
        assignedTo: ncr.assignee || '',
        assignedToName: ncr.assignee ? userNameById.get(ncr.assignee) ?? '' : '',
        productId: f.productId || ncr.productId || '',
        productCode: f.productCode || ncr.productCode || '',
        productName: f.productName || ncr.productName || '',
        rootCause: f.rootCause || ncr.rootCause || '',
        rootCauseCategory: f.rootCauseCategory || ncr.rootCauseCategory || 'process',
      }));
    }
  }, [form.ncrId, ncrList, userNameById]);
  const userOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختر' }, ...rows.map((u) => ({ value: u.id, label: u.displayName }))];
  }, [userList]);
  // Source-NCR lookup maps (prefer ncrId, fall back to ncrNumber).
  const ncrById = useMemo(() => {
    const m = new Map<string, Ncr>();
    for (const n of ncrList ?? []) m.set(n.id, n);
    return m;
  }, [ncrList]);
  const ncrByNumber = useMemo(() => {
    const m = new Map<string, Ncr>();
    for (const n of ncrList ?? []) m.set(n.ncrNumber, n);
    return m;
  }, [ncrList]);
  const productOptions = useMemo(() => {
    const rows = productList?.data ?? [];
    return [{ value: '', label: 'اختر المنتج' }, ...rows.map((p) => productOption(p))];
  }, [productList]);
  const handleProductPick = (productId: string) => {
    const p = (productList?.data ?? []).find((x) => x.id === productId);
    setForm((f) => ({ ...f, productId, productCode: p?.code ?? '', productName: p?.name ?? '' }));
  };
  const createMutation = useCreateCapa();
  const completeActionMutation = useCompleteCapaAction();
  const verifyMutation = useVerifyCapa();
  const updateStatusMutation = useUpdateCapaStatus();

  const handleCreate = async () => {
    if (!form.title || !form.description || !form.assignedTo || !hasCompleteActionRow(form.actions)) {
      setFormError('العنوان والوصف والمسؤول وإجراء واحد على الأقل مطلوبون');
      return;
    }
    try {
      await createMutation.mutateAsync({
        title: form.title,
        description: form.description,
        capaType: form.capaType,
        source: form.source,
        ncrId: trimToUndefined(form.ncrId),
        ncrNumber: trimToUndefined(form.ncrNumber),
        productId: trimToUndefined(form.productId),
        productCode: trimToUndefined(form.productCode),
        productName: trimToUndefined(form.productName),
        rootCause: form.rootCause || undefined,
        rootCauseCategory: form.rootCauseCategory as Capa['rootCauseCategory'],
        actions: buildCapaActionPayload(form.actions, userNameById).map((a) => ({
          ...a,
          dueDate: Timestamp.fromDate(a.dueDate),
        })),
        verificationCriteria: form.verificationCriteria || undefined,
        targetDate: new Date(form.targetDate),
        assignedTo: form.assignedTo,
        assignedToName: form.assignedToName || userNameById.get(form.assignedTo) || form.assignedTo,
        priority: form.priority,
      });
      setFormOpen('');
      setForm({
        title: '', description: '', capaType: 'corrective', source: defaultCapaSource(''), ncrId: '', ncrNumber: '', productId: '', productCode: '', productName: '', rootCause: '', rootCauseCategory: 'process',
        assignedTo: '', assignedToName: '', targetDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        priority: 'medium', verificationCriteria: '',
        actions: [{ description: '', responsible: '', dueDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) }],
      });
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء الإجراء التصحيحي الوقائي' }));
    }
  };

  const handleCompleteAction = async () => {
    if (!completeActionTarget) return;
    try {
      await completeActionMutation.mutateAsync({
        capaId: completeActionTarget.capa.id,
        actionId: completeActionTarget.actionId,
        completedNotes: actionNotes.trim() || 'مكتمل',
      });
      setCompleteActionTarget(null);
      setActionNotes('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إكمال الإجراء.' }) });
    }
  };

  const handleVerify = async () => {
    if (!verifyTarget) return;
    try {
      await verifyMutation.mutateAsync({
        id: verifyTarget.id,
        verificationResult: verifyResult as Capa['verificationResult'],
        verifiedBy: user?.displayName || 'المستخدم الحالي',
      });
      setVerifyTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل التحقق.' }) });
    }
  };

  // `isOpenCapa` is the single tested definition of "open"
  // (src/lib/capaOpenStatus.ts): `verifying` counts as open, `closed`,
  // `cancelled` and `effective` do not. The KPI in `QualityService` reads the
  // same list, so this page and the dashboard cannot report different numbers for
  // the same documents.
  const isOverdue = (capa: Capa) => {
    if (!isOpenCapa(capa.status)) return false;
    return new Date(capa.targetDate.seconds * 1000) < new Date();
  };

  // Display-only date math from the STORED targetDate.
  const daysOverdue = (capa: Capa) =>
    Math.max(0, Math.floor((new Date().getTime() - capa.targetDate.seconds * 1000) / 86400000));

  // Display-only days remaining until the STORED targetDate (positive = left, 0 = due today).
  const daysRemaining = (capa: Capa) =>
    Math.ceil((capa.targetDate.seconds * 1000 - new Date().getTime()) / 86400000);

  const isTerminal = (capa: Capa) => isSettledCapa(capa.status);

  // Read-only progress computed from the actions array.
  const actionProgress = (capa: Capa) => {
    const total = capa.actions.length;
    const done = capa.actions.filter((a) => a.status === 'completed').length;
    return { done, total };
  };

  const verificationLabel = (v: Capa['verificationResult']) =>
    verificationOptions.find((o) => o.value === v)?.label ?? '—';

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg">الإجراءات التصحيحية والوقائية (CAPA)</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة خطط معالجة الأسباب الجذرية، متابعة بنود التنفيذ، والتحقق من الفعالية قبل الإغلاق
          </p>
        </div>
        {canWrite && (
          <button type="button" onClick={() => setFormOpen('create')} className={primaryButton}>
            <Plus className="h-5 w-5" aria-hidden="true" />
            إجراء جديد
          </button>
        )}
      </div>

      {/* Status filter bar (server-side filter, one chip per real status) */}
      <section
        aria-label="تصفية حسب حالة الإجراء"
        className="flex flex-wrap items-center gap-gutter-xs rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        {statusFilters.map((s) => {
          const active = statusFilter === s.value;
          return (
            <button
              key={s.value || 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => setStatusFilter(s.value)}
              className={cn(
                'min-h-[44px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                active
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              {s.label}
            </button>
          );
        })}
      </section>

      {/* Content: skeleton → empty → card stack */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل الإجراءات التصحيحية والوقائية"
          className="flex flex-col gap-gutter-md"
        >
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center gap-gutter-sm">
                <div className="h-4 w-28 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-5 w-16 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-5 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
              <div className="h-4 w-3/4 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              <div className="h-2 w-full animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            </div>
          ))}
        </div>
      ) : capas && capas.length > 0 ? (
        <section aria-label="قائمة الإجراءات التصحيحية والوقائية" className="flex flex-col gap-gutter-md">
          {capas.map((capa: Capa) => {
            const { done, total } = actionProgress(capa);
            const overdue = isOverdue(capa);
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            return (
              <article
                key={capa.id}
                className={cn(
                  'flex flex-col gap-gutter-md rounded-warm-md border bg-light-surface-container-lowest p-gutter-lg dark:bg-dark-surface-container-low',
                  overdue
                    ? 'border-light-error dark:border-dark-error'
                    : 'border-light-outline-variant dark:border-dark-outline-variant',
                )}
              >
                {/* Header: number + badges + NCR link */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-warm-mono text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                      <bdi dir="ltr">{capa.capaNumber}</bdi>
                    </span>
                    <Pill tone={capaStatusTone(capa.status)}>{labelFor(capa.status)}</Pill>
                    <Pill tone={capa.priority === 'high' ? 'error' : capa.priority === 'medium' ? 'warning' : 'neutral'}>
                      الأولوية: {labelFor(capa.priority)}
                    </Pill>
                    <Pill tone={capa.capaType === 'preventive' ? 'secondary' : 'primary'}>{labelFor(capa.capaType)}</Pill>
                    {overdue && (
                      <Pill tone="error">
                        متأخر منذ <bdi dir="ltr">{fmtNum(daysOverdue(capa))} يوم</bdi>
                      </Pill>
                    )}
                  </div>
                  {capa.ncrNumber && (
                    <Link
                      to="/quality/ncrs"
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-warm border border-light-outline-variant px-gutter-sm font-warm-mono text-warm-mono-sm text-light-secondary hover:underline dark:border-dark-outline-variant dark:text-dark-secondary"
                    >
                      <Link2 className="h-4 w-4" aria-hidden="true" />
                      <bdi dir="ltr">{capa.ncrNumber}</bdi>
                    </Link>
                  )}
                </div>

                {/* Source NCR join (display-only, never raw ids) */}
                {(capa.ncrId || capa.ncrNumber) && (() => {
                  const ncr = findSourceNcr(capa, ncrById, ncrByNumber);
                  return (
                    <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      خطورة المصدر: {ncrSeverityLabel(ncr?.severity)} · {ncr?.title ?? '—'}
                    </p>
                  );
                })()}

                <div className="min-w-0">
                  <h3 className="font-warm-title text-warm-title-md">{capa.title}</h3>
                  <p className="mt-0.5 line-clamp-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={capa.description}>
                    {capa.description}
                  </p>
                </div>

                {/* Progress */}
                {total > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between font-warm-label text-warm-label-sm">
                      <span>
                        تم <bdi dir="ltr">{fmtNum(done)}</bdi> من <bdi dir="ltr">{fmtNum(total)}</bdi> إجراءات
                      </span>
                      <span className="font-warm-mono tabular-nums">
                        <bdi dir="ltr">{pct}%</bdi>
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      aria-label="تقدم الإجراءات"
                      className="h-2 w-full overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
                    >
                      <div className="h-full rounded-full bg-light-secondary transition-all dark:bg-dark-secondary" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                )}

                {capa.productId && capa.productName && (
                  <p className="font-warm-body text-warm-body-sm">
                    <Link to={`/inventory/stock-levels?productId=${capa.productId}`} className="inline-flex min-h-[44px] items-center text-light-primary hover:underline dark:text-dark-primary">
                      {capa.productName}
                    </Link>
                  </p>
                )}

                {capa.rootCause && (
                  <p className="font-warm-body text-warm-body-sm">
                    <span className="font-warm-label text-warm-label-md">السبب الجذري:</span> {capa.rootCause}
                  </p>
                )}

                {/* Action items */}
                {capa.actions.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <p className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجراءات:</p>
                    {capa.actions.map((action) => {
                      const complete = action.status === 'completed';
                      return (
                        // `flex-wrap` so the badge, description, owner and the
                        // action button reflow instead of overflowing a narrow
                        // card; `min-w-0` on the description lets it shrink.
                        <div
                          key={action.id}
                          className="flex flex-wrap items-center gap-2 rounded-warm border border-light-outline-variant/60 bg-light-surface-container-low p-2.5 dark:border-dark-outline-variant/60 dark:bg-dark-surface-container"
                        >
                          {complete ? (
                            <CircleCheck className="h-[18px] w-[18px] shrink-0 text-light-success dark:text-dark-success" aria-hidden="true" />
                          ) : (
                            <CircleDot className="h-[18px] w-[18px] shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
                          )}
                          <Pill tone={actionStatusTone(action.status)}>{labelFor(action.status)}</Pill>
                          <span
                            className={cn('min-w-0 flex-1 truncate font-warm-body text-warm-body-sm', complete && 'text-light-on-surface-variant line-through dark:text-dark-on-surface-variant')}
                            title={action.description}
                          >
                            {action.description}
                          </span>
                          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{action.responsiblePersonName}</span>
                          {canWrite && !complete && (capa.status === 'action_planned' || capa.status === 'implementing') && (
                            <button
                              type="button"
                              onClick={() => { setCompleteActionTarget({ capa, actionId: action.id }); setActionNotes(''); }}
                              disabled={completeActionMutation.isPending}
                              className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm bg-light-secondary px-gutter-md font-warm-label text-warm-label-sm text-light-on-secondary transition-colors hover:bg-light-secondary/90 disabled:opacity-50 dark:bg-dark-secondary dark:text-dark-on-secondary dark:hover:bg-dark-secondary/90"
                            >
                              إكمال
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Footer meta + CAPA actions */}
                <div className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-light-outline-variant pt-gutter-sm dark:border-dark-outline-variant">
                  <div className="flex flex-wrap items-center gap-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span>
                      المسؤول: <strong className="text-light-on-surface dark:text-dark-on-surface">{resolveUserDisplayName(capa.assignedTo, capa.assignedToName, userNameById)}</strong>
                    </span>
                    <span>
                      تاريخ الإنشاء: <bdi dir="ltr" className="font-warm-mono">{fmtDateShort(new Date(capa.createdAt.seconds * 1000))}</bdi>
                    </span>
                    <span>
                      الموعد النهائي: <bdi dir="ltr" className="font-warm-mono">{fmtDateShort(new Date(capa.targetDate.seconds * 1000))}</bdi>
                    </span>
                    {!isTerminal(capa) && daysRemaining(capa) > 0 && (
                      <span>
                        متبقي <bdi dir="ltr">{fmtNum(daysRemaining(capa))} يوم</bdi>
                      </span>
                    )}
                    {!isTerminal(capa) && daysRemaining(capa) === 0 && (
                      <span className="font-warm-label text-warm-label-sm text-light-warning dark:text-dark-warning">يستحق اليوم</span>
                    )}
                    {capa.verificationResult && (
                      <span>
                        نتيجة التحقق: <strong className="text-light-on-surface dark:text-dark-on-surface">{verificationLabel(capa.verificationResult)}</strong>
                      </span>
                    )}
                  </div>

                  {(canWrite && (isOpenCapa(capa.status) || capa.status === 'effective')) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && NEXT_CAPA_STATUS[capa.status] && (
                        <button
                          type="button"
                          onClick={() => updateStatusMutation.mutate({ id: capa.id, status: NEXT_CAPA_STATUS[capa.status]!.status })}
                          disabled={updateStatusMutation.isPending}
                          className={cn(secondaryButton, 'disabled:opacity-50')}
                        >
                          {NEXT_CAPA_STATUS[capa.status]!.label}
                        </button>
                      )}
                      {canWrite && capa.status === 'verifying' && (
                        <button
                          type="button"
                          onClick={() => { setVerifyTarget(capa); setVerifyResult('effective'); }}
                          className={secondaryButton}
                        >
                          التحقق من الفعالية
                        </button>
                      )}
                      {canWrite && capa.status === 'effective' && (
                        <button
                          type="button"
                          onClick={() => setCloseTarget(capa)}
                          disabled={updateStatusMutation.isPending}
                          className={cn(primaryButton, 'disabled:opacity-50')}
                        >
                          إغلاق
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <ClipboardListIcon />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm">لم يتم العثور على إجراءات.</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {statusFilter ? 'لا توجد إجراءات بالحالة المحددة. جرّب حالة أخرى.' : 'لم تُسجَّل إجراءات تصحيحية أو وقائية بعد.'}
            </p>
          </div>
        </div>
      )}

      {/* Create CAPA Dialog */}
      <FormDialog
        open={formOpen === 'create' || createRequested}
        onOpenChange={(open) => setFormOpen(open ? 'create' : '')}
        title="إجراء تصحيحي ووقائي جديد"
        onSave={handleCreate}
        saveLabel="إنشاء الإجراء"
        isLoading={createMutation.isPending}
        error={formError}
        size="lg"
      >
        {/* NCR link */}
        <div>
          <SelectField label="ربط بتقرير عدم مطابقة (NCR)" value={form.ncrId} onChange={(e) => setForm((f) => ({ ...f, ncrId: e.target.value, ncrNumber: ncrOptions.find((o) => o.value === e.target.value)?.label?.split(' - ')[1] ?? '' }))} options={ncrOptions} placeholder="اختر تقرير عدم مطابقة" />
          {form.ncrId && (
            <div className={cn(infoPanel, 'mt-2 space-y-1')}>
              <p><span className="font-warm-label text-warm-label-md">مرتبط بتقرير عدم المطابقة:</span> <bdi dir="ltr">{form.ncrNumber}</bdi></p>
              {form.productName && <p><span className="font-warm-label text-warm-label-md">المنتج:</span> {form.productName}</p>}
              {form.rootCause && <p><span className="font-warm-label text-warm-label-md">السبب الجذري:</span> {form.rootCause}</p>}
            </div>
          )}
        </div>

        <TextField label="العنوان" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} required />

        <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
          <SelectField label="نوع الإجراء" value={form.capaType} onChange={(e) => setForm((f) => ({ ...f, capaType: e.target.value as CapaType }))} options={capaTypeOptions} />
          <SelectField label="الأولوية" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as Capa['priority'] }))} options={priorityOptions} />
          <TextField label="التاريخ المستهدف" type="date" value={form.targetDate} onChange={(e) => setForm((f) => ({ ...f, targetDate: e.target.value }))} />
        </div>

        <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
          <SelectField label="المسؤول" value={form.assignedTo} onChange={(e) => setForm((f) => ({ ...f, assignedTo: e.target.value, assignedToName: userNameById.get(e.target.value) ?? '' }))} options={userOptions} required />
          <TextAreaField label="معايير التحقق" value={form.verificationCriteria} onChange={(e) => setForm((f) => ({ ...f, verificationCriteria: e.target.value }))} placeholder="كيف سيتم قياس الفعالية؟" />
        </div>

        <SelectField label="المصدر" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as Capa['source'] }))} options={[{ value: 'ncr', label: 'تقرير عدم مطابقة' }, { value: 'audit', label: 'تدقيق' }, { value: 'customer_feedback', label: 'ملاحظات العميل' }, { value: 'internal_review', label: 'مراجعة داخلية' }, { value: 'management_review', label: 'إدارة مراجعة' }, { value: 'other', label: 'أخرى' }]} />

        {!form.ncrId && (
          <SelectField label="المنتج (اختياري)" value={form.productId} onChange={(e) => handleProductPick(e.target.value)} options={productOptions} />
        )}

        <TextAreaField label="السبب الجذري" value={form.rootCause} onChange={(e) => setForm((f) => ({ ...f, rootCause: e.target.value }))} />
        <SelectField label="فئة السبب الجذري" value={form.rootCauseCategory} onChange={(e) => setForm((f) => ({ ...f, rootCauseCategory: e.target.value }))} options={[{ value: 'process', label: 'عملية' }, { value: 'material', label: 'مادة' }, { value: 'equipment', label: 'معدات' }, { value: 'human', label: 'بشري' }, { value: 'design', label: 'تصميم' }, { value: 'supplier', label: 'مورد' }, { value: 'other', label: 'أخرى' }]} />

        <hr className="border-light-outline-variant dark:border-dark-outline-variant" />

        {/* Repeatable action items */}
        <div className="flex items-center justify-between">
          <p className="font-warm-label text-warm-label-md">بنود الإجراءات</p>
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, actions: [...f.actions, { description: '', responsible: '', dueDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) }] }))}
            className={cn(secondaryButton, 'min-h-[44px] px-gutter-sm text-warm-label-sm')}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            إضافة بند
          </button>
        </div>
        {form.actions.map((row, idx) => (
          <div key={idx} className="space-y-2 rounded-warm border border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
            <div className="flex items-center justify-between">
              <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجراء {idx + 1}</span>
              {form.actions.length > 1 && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, actions: f.actions.filter((_, j) => j !== idx) }))}
                  className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error hover:bg-light-error-container/40 hover:underline dark:text-dark-error dark:hover:bg-dark-error-container/30"
                >
                  حذف
                </button>
              )}
            </div>
            <TextField label="وصف الإجراء" value={row.description} onChange={(e) => setForm((f) => ({ ...f, actions: f.actions.map((r, j) => (j === idx ? { ...r, description: e.target.value } : r)) }))} required />
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
              <SelectField label="الشخص المسؤول" value={row.responsible} onChange={(e) => setForm((f) => ({ ...f, actions: f.actions.map((r, j) => (j === idx ? { ...r, responsible: e.target.value } : r)) }))} options={userOptions} required />
              <TextField label="موعد الإجراء النهائي" type="date" value={row.dueDate} onChange={(e) => setForm((f) => ({ ...f, actions: f.actions.map((r, j) => (j === idx ? { ...r, dueDate: e.target.value } : r)) }))} />
            </div>
          </div>
        ))}
      </FormDialog>

      {/* Verify Effectiveness Dialog */}
      <FormDialog
        open={!!verifyTarget}
        onOpenChange={(open) => setVerifyTarget(open ? verifyTarget : null)}
        title={`التحقق ${verifyTarget?.capaNumber ?? ''}`}
        onSave={handleVerify}
        saveLabel="إرسال التحقق"
        isLoading={verifyMutation.isPending}
      >
        {verifyTarget && (
          <div className={cn(infoPanel, 'space-y-1')}>
            <p><span className="font-warm-label text-warm-label-md">الإجراءات المكتملة:</span> <bdi dir="ltr">{fmtNum(actionProgress(verifyTarget).done)}</bdi> من <bdi dir="ltr">{fmtNum(actionProgress(verifyTarget).total)}</bdi></p>
            <p><span className="font-warm-label text-warm-label-md">سيُسجل التحقق باسم:</span> {user?.displayName || 'المستخدم الحالي'}</p>
          </div>
        )}
        <SelectField label="نتيجة التحقق" value={verifyResult} onChange={(e) => setVerifyResult(e.target.value)} options={verificationOptions} />
        {verifyTarget?.verificationCriteria && (
          <div className={infoPanel}>
            <p className="font-warm-label text-warm-label-md">معايير التحقق:</p>
            <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{verifyTarget.verificationCriteria}</p>
          </div>
        )}
      </FormDialog>

      {/* Action-complete confirm: names CAPA + action + consequence; notes optional (mutation takes completedNotes) */}
      <ConfirmDialog
        open={!!completeActionTarget}
        onOpenChange={(open) => { if (!open) { setCompleteActionTarget(null); setActionNotes(''); } }}
        title="إكمال الإجراء"
        description={completeActionTarget
          ? `سيتم تعليم الإجراء "${completeActionTarget.capa.actions.find((a) => a.id === completeActionTarget.actionId)?.description ?? ''}" مكتملاً في ${completeActionTarget.capa.capaNumber}`
          : ''}
        confirmLabel="تأكيد الإكمال"
        onConfirm={handleCompleteAction}
        isLoading={completeActionMutation.isPending}
      >
        <div className="mt-2 space-y-2">
          {/* A5: the progress and the last-action consequence moved out of the
              non-scrolling header into the scrolling body. Nothing dropped. */}
          {completeActionTarget && (() => {
            const { done, total } = actionProgress(completeActionTarget.capa);
            const isLast = total > 0 && done === total - 1;
            return (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الإجراء التصحيحي</dt>
                <dd className="min-w-0 break-words font-warm-mono"><bdi dir="ltr">{completeActionTarget.capa.capaNumber}</bdi></dd>
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">تقدم الإجراءات</dt>
                <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(done)}</bdi> من <bdi dir="ltr">{fmtNum(total)}</bdi></dd>
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
                <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isLast
                    ? 'وهو الإجراء الأخير المتبقي، وسينتقل الإجراء التصحيحي إلى قيد التحقق.'
                    : 'سيبقى لدى الإجراء التصحيحي إجراءات أخرى مفتوحة.'}
                </dd>
              </dl>
            );
          })()}
          <TextField label="ملاحظات الإكمال (اختياري)" value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} placeholder="مكتمل" />
        </div>
      </ConfirmDialog>

      {/* Close confirm: target + verification result + open-action consequence; same mechanics */}
      <ConfirmDialog
        open={!!closeTarget}
        onOpenChange={(open) => { if (!open) setCloseTarget(null); }}
        title="إغلاق الإجراء التصحيحي"
        description={closeTarget
          ? `سيتم إغلاق ${closeTarget.capaNumber} (${closeTarget.title}).`
          : ''}
        confirmLabel="تأكيد الإغلاق"
        onConfirm={() => { if (closeTarget) updateStatusMutation.mutate({ id: closeTarget.id, status: 'closed' }); setCloseTarget(null); }}
        isLoading={updateStatusMutation.isPending}
      >
        {closeTarget && (() => {
          const { done, total } = actionProgress(closeTarget);
          const open = total - done;
          return (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">نتيجة التحقق</dt>
              <dd className="min-w-0 break-words">{verificationLabel(closeTarget.verificationResult)}</dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجراءات</dt>
              <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(done)}</bdi> من <bdi dir="ltr">{fmtNum(total)}</bdi></dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">تنبيه</dt>
              <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {open > 0
                  ? `${fmtNum(open)} من ${fmtNum(total)} إجراءات ما زالت غير مكتملة.`
                  : 'جميع الإجراءات مكتملة.'}
              </dd>
            </dl>
          );
        })()}
      </ConfirmDialog>
    </div>
  );
}

/** Warm empty-state glyph (inline SVG, no icon font). */
function ClipboardListIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <rect width="8" height="4" x="8" y="2" rx="1" ry="1" />
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M12 11h4" />
      <path d="M12 16h4" />
      <path d="M8 11h.01" />
      <path d="M8 16h.01" />
    </svg>
  );
}
