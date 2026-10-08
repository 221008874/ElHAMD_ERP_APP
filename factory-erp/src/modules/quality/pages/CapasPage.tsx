import { useMemo, useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Timestamp } from 'firebase/firestore';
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
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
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
    } catch {
      setFormError('فشل في إنشاء الإجراء التصحيحي الوقائي');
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
    <EntityPageLayout
      title="الإجراءات التصحيحية والوقائية"
      description="تتبع تحليل الأسباب الجذرية وإجراءات تحسين الجودة"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen('create')}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            إجراء جديد
          </button>
        )
      }
    >
      <div className="space-y-4">
          {/* F5: no `label` and no `ariaLabel` — the control's only accessible
              name was its placeholder, which the chosen value replaces. */}
          <SelectField ariaLabel="تصفية حسب حالة الإجراء" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />

        {isLoading ? (
          <LoadingState />
        ) : capas && capas.length > 0 ? (
          <div className="space-y-3">
            {capas.map((capa: Capa) => {
              const { done, total } = actionProgress(capa);
              const overdue = isOverdue(capa);
              return (
              <div key={capa.id} className={`rounded-lg border bg-card p-4 text-card-foreground shadow-sm ${overdue ? 'border-red-300 dark:border-red-700' : ''}`}>
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold"><bdi dir="ltr">{capa.capaNumber}</bdi></span>
                      <StatusBadge status={capa.status} />
                      <StatusBadge status={capa.priority} />
                      <StatusBadge status={capa.capaType} />
                      {capa.ncrNumber && (
                        <Link to="/quality/ncrs" className="text-xs text-primary hover:underline">رقم التقرير: <bdi dir="ltr">{capa.ncrNumber}</bdi></Link>
                      )}
                      {(capa.ncrId || capa.ncrNumber) && (() => {
                        // Display-only source-NCR join on the already-stored link; '—' fallback, never raw ids.
                        const ncr = findSourceNcr(capa, ncrById, ncrByNumber);
                        return (
                          <span className="text-xs text-muted-foreground">
                            خطورة المصدر: {ncrSeverityLabel(ncr?.severity)} · {ncr?.title ?? '—'}
                          </span>
                        );
                      })()}
                      {isOverdue(capa) && (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900 dark:text-red-300">
                          {/* C15: the bare `toLocaleDateString()` followed the
                              BROWSER locale, so this date could print Latin
                              digits while every sibling date printed
                              Arabic-Indic. */}
                          متأخر منذ <bdi dir="ltr">{fmtNum(daysOverdue(capa))} يوم</bdi> · الموعد <bdi dir="ltr">{fmtDateShort(new Date(capa.targetDate.seconds * 1000))}</bdi>
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-medium">{capa.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground line-clamp-2" title={capa.description}>{capa.description}</p>
                    {total > 0 && (
                      <div className="mt-2">
                        <p className="text-xs text-muted-foreground">تم <bdi dir="ltr">{fmtNum(done)}</bdi> من <bdi dir="ltr">{fmtNum(total)}</bdi> إجراءات</p>
                        <div className="mt-1 h-1.5 w-full rounded bg-muted">
                          <div className="h-1.5 rounded bg-primary" style={{ width: `${Math.round((done / total) * 100)}%` }} />
                        </div>
                      </div>
                    )}

                    {capa.productId && capa.productName && (
                      <p className="mt-1 text-xs">
                        <Link to={`/inventory/stock-levels?productId=${capa.productId}`} className="text-primary hover:underline">{capa.productName}</Link>
                      </p>
                    )}

                    {capa.rootCause && (
                      <p className="mt-2 text-xs"><span className="font-medium">السبب الجذري:</span> {capa.rootCause}</p>
                    )}

                    {/* Actions */}
                    {capa.actions.length > 0 && (
                      <div className="mt-3 space-y-1">
                        <p className="text-xs font-medium text-muted-foreground">الإجراءات:</p>
                        {capa.actions.map((action) => (
                          // `flex-wrap` so the badge, description, owner and the
                          // action button reflow instead of overflowing a 272px
                          // card; `min-w-0` on the description lets it shrink.
                          <div key={action.id} className="flex flex-wrap items-center gap-2 text-xs">
                            <StatusBadge status={action.status} />
                            <span className="min-w-0 flex-1 truncate" title={action.description}>{action.description}</span>
                            <span className="text-muted-foreground">{action.responsiblePersonName}</span>
                            {canWrite && action.status !== 'completed' && (
                              <button
                                onClick={() => { setCompleteActionTarget({ capa, actionId: action.id }); setActionNotes(''); }}
                                disabled={completeActionMutation.isPending}
                                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8"
                              >
                                إكمال
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground">
                    <span>المسؤول: {resolveUserDisplayName(capa.assignedTo, capa.assignedToName, userNameById)}</span>
                    {/* C15: bare `toLocaleDateString()` → explicit 'ar-EG'. */}
                    <span>تاريخ الإنشاء: <bdi dir="ltr">{fmtDateShort(new Date(capa.createdAt.seconds * 1000))}</bdi></span>
                    <span>الموعد النهائي: <bdi dir="ltr">{fmtDateShort(new Date(capa.targetDate.seconds * 1000))}</bdi></span>
                    {!isTerminal(capa) && daysRemaining(capa) > 0 && (
                      <span>متبقي <bdi dir="ltr">{fmtNum(daysRemaining(capa))} يوم</bdi></span>
                    )}
                    {!isTerminal(capa) && daysRemaining(capa) === 0 && (
                      <span className="font-medium text-amber-700 dark:text-amber-400">يستحق اليوم</span>
                    )}
                    {canWrite && capa.status === 'verifying' && (
                      <button
                        onClick={() => { setVerifyTarget(capa); setVerifyResult('effective'); }}
                        className="mt-1 min-h-[44px] whitespace-nowrap rounded-md px-2 text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8"
                      >
                        التحقق من الفعالية
                      </button>
                    )}
                    {canWrite && isOpenCapa(capa.status) && (
                      <button
                        onClick={() => setCloseTarget(capa)}
                        disabled={updateStatusMutation.isPending}
                        className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-muted-foreground hover:bg-accent hover:underline disabled:opacity-50 sm:min-h-8"
                      >
                        إغلاق
                      </button>
                    )}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">لم يتم العثور على إجراءات.</p>
        )}
      </div>

      {/* Create CAPA Dialog */}
      <FormDialog open={formOpen === 'create' || createRequested} onOpenChange={(open) => setFormOpen(open ? 'create' : '')} title="إجراء تصحيحي ووقائي جديد" onSave={handleCreate} saveLabel="إنشاء الإجراء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="العنوان" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} required />
        <SelectField label="نوع الإجراء" value={form.capaType} onChange={(e) => setForm((f) => ({ ...f, capaType: e.target.value as CapaType }))} options={capaTypeOptions} />
        <SelectField label="المصدر" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as Capa['source'] }))} options={[{ value: 'ncr', label: 'تقرير عدم مطابقة' }, { value: 'audit', label: 'تدقيق' }, { value: 'customer_feedback', label: 'ملاحظات العميل' }, { value: 'internal_review', label: 'مراجعة داخلية' }, { value: 'management_review', label: 'إدارة مراجعة' }, { value: 'other', label: 'أخرى' }]} />
        <SelectField label="تقرير عدم المطابقة (اختياري)" value={form.ncrId} onChange={(e) => setForm((f) => ({ ...f, ncrId: e.target.value, ncrNumber: ncrOptions.find((o) => o.value === e.target.value)?.label?.split(' - ')[1] ?? '' }))} options={ncrOptions} placeholder="اختر تقرير عدم مطابقة" />
        {form.ncrId && (
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">مرتبط بتقرير عدم المطابقة:</span> {form.ncrNumber}</p>
            {form.productName && <p><span className="font-medium">المنتج:</span> {form.productName}</p>}
            {form.rootCause && <p><span className="font-medium">السبب الجذري:</span> {form.rootCause}</p>}
          </div>
        )}
        {!form.ncrId && (
          <SelectField label="المنتج (اختياري)" value={form.productId} onChange={(e) => handleProductPick(e.target.value)} options={productOptions} />
        )}
        <TextAreaField label="السبب الجذري" value={form.rootCause} onChange={(e) => setForm((f) => ({ ...f, rootCause: e.target.value }))} />
        <SelectField label="فئة السبب الجذري" value={form.rootCauseCategory} onChange={(e) => setForm((f) => ({ ...f, rootCauseCategory: e.target.value }))} options={[{ value: 'process', label: 'عملية' }, { value: 'material', label: 'مادة' }, { value: 'equipment', label: 'معدات' }, { value: 'human', label: 'بشري' }, { value: 'design', label: 'تصميم' }, { value: 'supplier', label: 'مورد' }, { value: 'other', label: 'أخرى' }]} />
          <SelectField label="المسؤول" value={form.assignedTo} onChange={(e) => setForm((f) => ({ ...f, assignedTo: e.target.value, assignedToName: userNameById.get(e.target.value) ?? '' }))} options={userOptions} required />
        <TextField label="التاريخ المستهدف" type="date" value={form.targetDate} onChange={(e) => setForm((f) => ({ ...f, targetDate: e.target.value }))} />
        <SelectField label="الأولوية" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as Capa['priority'] }))} options={priorityOptions} />
        <TextAreaField label="معايير التحقق" value={form.verificationCriteria} onChange={(e) => setForm((f) => ({ ...f, verificationCriteria: e.target.value }))} placeholder="كيف سيتم قياس الفعالية؟" />
        <hr className="my-2" />
        <p className="text-sm font-medium">بنود الإجراءات</p>
        {form.actions.map((row, idx) => (
          <div key={idx} className="rounded border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">الإجراء {idx + 1}</span>
              {form.actions.length > 1 && (
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, actions: f.actions.filter((_, j) => j !== idx) }))}
                  className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-500/10 hover:underline dark:text-red-400 dark:hover:bg-red-500/20 sm:min-h-8"
                >
                  حذف
                </button>
              )}
            </div>
            <TextField label="وصف الإجراء" value={row.description} onChange={(e) => setForm((f) => ({ ...f, actions: f.actions.map((r, j) => (j === idx ? { ...r, description: e.target.value } : r)) }))} required />
            <SelectField label="الشخص المسؤول" value={row.responsible} onChange={(e) => setForm((f) => ({ ...f, actions: f.actions.map((r, j) => (j === idx ? { ...r, responsible: e.target.value } : r)) }))} options={userOptions} required />
            <TextField label="موعد الإجراء النهائي" type="date" value={row.dueDate} onChange={(e) => setForm((f) => ({ ...f, actions: f.actions.map((r, j) => (j === idx ? { ...r, dueDate: e.target.value } : r)) }))} />
          </div>
        ))}
        <button
          type="button"
          onClick={() => setForm((f) => ({ ...f, actions: [...f.actions, { description: '', responsible: '', dueDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) }] }))}
          className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-primary hover:bg-primary/10 hover:underline sm:min-h-8"
        >
          إضافة إجراء
        </button>
      </FormDialog>

      {/* Verify Effectiveness Dialog */}
      <FormDialog open={!!verifyTarget} onOpenChange={(open) => setVerifyTarget(open ? verifyTarget : null)} title={`التحقق ${verifyTarget?.capaNumber ?? ''}`} onSave={handleVerify} saveLabel="إرسال التحقق" isLoading={verifyMutation.isPending}>
        {verifyTarget && (
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">الإجراءات المكتملة:</span> {actionProgress(verifyTarget).done} من {actionProgress(verifyTarget).total}</p>
            <p><span className="font-medium">سيُسجل التحقق باسم:</span> {user?.displayName || 'المستخدم الحالي'}</p>
          </div>
        )}
        <SelectField label="نتيجة التحقق" value={verifyResult} onChange={(e) => setVerifyResult(e.target.value)} options={verificationOptions} />
        {verifyTarget?.verificationCriteria && (
          <div className="rounded bg-muted p-3 text-sm">
            <p className="font-medium">معايير التحقق:</p>
            <p className="text-muted-foreground">{verifyTarget.verificationCriteria}</p>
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
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-muted-foreground">رقم الإجراء التصحيحي</dt>
                <dd className="min-w-0 break-words"><bdi dir="ltr">{completeActionTarget.capa.capaNumber}</bdi></dd>
                <dt className="text-muted-foreground">تقدم الإجراءات</dt>
                <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(done)}</bdi> من <bdi dir="ltr">{fmtNum(total)}</bdi></dd>
                <dt className="text-muted-foreground">النتيجة</dt>
                <dd className="min-w-0 break-words text-muted-foreground">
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
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">نتيجة التحقق</dt>
              <dd className="min-w-0 break-words">{verificationLabel(closeTarget.verificationResult)}</dd>
              <dt className="text-muted-foreground">الإجراءات</dt>
              <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(done)}</bdi> من <bdi dir="ltr">{fmtNum(total)}</bdi></dd>
              <dt className="text-muted-foreground">تنبيه</dt>
              <dd className="min-w-0 break-words text-muted-foreground">
                {open > 0
                  ? `${fmtNum(open)} من ${fmtNum(total)} إجراءات ما زالت غير مكتملة.`
                  : 'جميع الإجراءات مكتملة.'}
              </dd>
            </dl>
          );
        })()}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
