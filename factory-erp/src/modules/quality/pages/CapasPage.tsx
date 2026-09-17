import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Timestamp } from 'firebase/firestore';
import { useCapaList, useCreateCapa, useCompleteCapaAction, useVerifyCapa, useUpdateCapaStatus } from '../hooks/useQuality';
import { useUserList } from '../../../hooks/useUsers';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import type { Capa, CapaType } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';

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
  const [searchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState('');
  const [formOpen, setFormOpen] = useState('');
  const [form, setForm] = useState(() => {
    const now = Date.now();
    const ncrId = searchParams.get('ncrId') ?? '';
    const ncrNumber = searchParams.get('ncrNumber') ?? '';
    return {
      title: ncrId ? `CAPA لـ ${ncrNumber}` : '',
      description: '',
      capaType: 'corrective' as CapaType,
      source: (ncrId ? 'ncr' : 'ncr') as Capa['source'],
      ncrId,
      ncrNumber,
      productId: searchParams.get('productId') ?? '',
      productName: searchParams.get('productName') ?? '',
      rootCause: searchParams.get('rootCause') ?? '',
      rootCauseCategory: searchParams.get('rootCauseCategory') ?? 'process',
      assignedTo: '',
      assignedToName: '',
      targetDate: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
      priority: 'medium' as Capa['priority'],
      verificationCriteria: '',
      actionDescription: '',
      actionResponsible: '',
      actionDueDate: new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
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

  const userOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختر' }, ...rows.map((u) => ({ value: u.displayName, label: u.displayName }))];
  }, [userList]);
  const createMutation = useCreateCapa();
  const completeActionMutation = useCompleteCapaAction();
  const verifyMutation = useVerifyCapa();
  const updateStatusMutation = useUpdateCapaStatus();

  const handleCreate = async () => {
    if (!form.title || !form.description || !form.assignedToName || !form.actionDescription || !form.actionResponsible) {
      setFormError('العنوان والوصف والمسؤول وإجراء واحد على الأقل مطلوبون');
      return;
    }
    try {
      await createMutation.mutateAsync({
        title: form.title,
        description: form.description,
        capaType: form.capaType,
        source: form.source,
        ncrId: form.ncrId || undefined,
        ncrNumber: form.ncrNumber || undefined,
        rootCause: form.rootCause || undefined,
        rootCauseCategory: form.rootCauseCategory as Capa['rootCauseCategory'],
        actions: [
          {
            description: form.actionDescription,
            responsiblePerson: form.actionResponsible,
            responsiblePersonName: form.actionResponsible,
            dueDate: Timestamp.fromDate(new Date(form.actionDueDate)),
          },
        ],
        verificationCriteria: form.verificationCriteria || undefined,
        targetDate: new Date(form.targetDate),
        assignedTo: form.assignedTo || form.assignedToName,
        assignedToName: form.assignedToName,
        priority: form.priority,
      });
      setFormOpen('');
      setForm({
        title: '', description: '', capaType: 'corrective', source: 'ncr', ncrId: '', ncrNumber: '', productId: '', productName: '', rootCause: '', rootCauseCategory: 'process',
        assignedTo: '', assignedToName: '', targetDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        priority: 'medium', verificationCriteria: '', actionDescription: '', actionResponsible: '',
        actionDueDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إكمال الإجراء.' });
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل التحقق.' });
    }
  };

  const isOverdue = (capa: Capa) => {
    if (capa.status === 'closed' || capa.status === 'effective' || capa.status === 'cancelled') return false;
    return new Date(capa.targetDate.seconds * 1000) < new Date();
  };

  // Display-only date math from the STORED targetDate.
  const daysOverdue = (capa: Capa) =>
    Math.max(0, Math.floor((new Date().getTime() - capa.targetDate.seconds * 1000) / 86400000));

  // Display-only days remaining until the STORED targetDate (positive = left, 0 = due today).
  const daysRemaining = (capa: Capa) =>
    Math.ceil((capa.targetDate.seconds * 1000 - new Date().getTime()) / 86400000);

  const isTerminal = (capa: Capa) =>
    capa.status === 'closed' || capa.status === 'effective' || capa.status === 'cancelled';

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
        <SelectField value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />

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
                      <span className="font-semibold">{capa.capaNumber}</span>
                      <StatusBadge status={capa.status} />
                      <StatusBadge status={capa.priority} />
                      <StatusBadge status={capa.capaType} />
                      {capa.ncrNumber && (
                        <Link to="/quality/ncrs" className="text-xs text-primary hover:underline">NCR: {capa.ncrNumber}</Link>
                      )}
                      {isOverdue(capa) && (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900 dark:text-red-300">
                          متأخر منذ {daysOverdue(capa)} يوم · الموعد {new Date(capa.targetDate.seconds * 1000).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-medium">{capa.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground line-clamp-2">{capa.description}</p>
                    {total > 0 && (
                      <div className="mt-2">
                        <p className="text-xs text-muted-foreground">تم {done} من {total} إجراءات</p>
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
                          <div key={action.id} className="flex items-center gap-2 text-xs">
                            <StatusBadge status={action.status} />
                            <span className="flex-1 truncate">{action.description}</span>
                            <span className="text-muted-foreground">{action.responsiblePersonName}</span>
                            {canWrite && action.status !== 'completed' && (
                              <button
                                onClick={() => { setCompleteActionTarget({ capa, actionId: action.id }); setActionNotes(''); }}
                                disabled={completeActionMutation.isPending}
                                className="text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                              >
                                إكمال
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-1 text-xs text-muted-foreground shrink-0">
                    <span>المسؤول: {capa.assignedToName}</span>
                    <span>تاريخ الإنشاء: {new Date(capa.createdAt.seconds * 1000).toLocaleDateString()}</span>
                    <span>الموعد النهائي: {new Date(capa.targetDate.seconds * 1000).toLocaleDateString()}</span>
                    {!isTerminal(capa) && daysRemaining(capa) > 0 && (
                      <span>متبقي {daysRemaining(capa)} يوم</span>
                    )}
                    {!isTerminal(capa) && daysRemaining(capa) === 0 && (
                      <span className="font-medium text-amber-700 dark:text-amber-400">يستحق اليوم</span>
                    )}
                    {canWrite && capa.status === 'verifying' && (
                      <button
                        onClick={() => { setVerifyTarget(capa); setVerifyResult('effective'); }}
                        className="mt-1 text-blue-600 hover:underline"
                      >
                        التحقق من الفعالية
                      </button>
                    )}
                    {canWrite && capa.status !== 'closed' && capa.status !== 'effective' && capa.status !== 'cancelled' && (
                      <button
                        onClick={() => setCloseTarget(capa)}
                        disabled={updateStatusMutation.isPending}
                        className="text-muted-foreground hover:underline disabled:opacity-50"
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
      <FormDialog open={formOpen === 'create'} onOpenChange={(open) => setFormOpen(open ? 'create' : '')} title="إجراء تصحيحي ووقائي جديد" onSave={handleCreate} saveLabel="إنشاء الإجراء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="العنوان" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} required />
        <SelectField label="نوع الإجراء" value={form.capaType} onChange={(e) => setForm((f) => ({ ...f, capaType: e.target.value as CapaType }))} options={capaTypeOptions} />
        <SelectField label="المصدر" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as Capa['source'] }))} options={[{ value: 'ncr', label: 'تقرير عدم مطابقة' }, { value: 'audit', label: 'تدقيق' }, { value: 'customer_feedback', label: 'ملاحظات العميل' }, { value: 'internal_review', label: 'مراجعة داخلية' }, { value: 'management_review', label: 'إدارة مراجعة' }, { value: 'other', label: 'أخرى' }]} />
        {form.ncrId && (
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">مرتبط بتقرير عدم المطابقة:</span> {form.ncrNumber}</p>
            {form.productName && <p><span className="font-medium">المنتج:</span> {form.productName}</p>}
            {form.rootCause && <p><span className="font-medium">السبب الجذري:</span> {form.rootCause}</p>}
          </div>
        )}
        <TextAreaField label="السبب الجذري" value={form.rootCause} onChange={(e) => setForm((f) => ({ ...f, rootCause: e.target.value }))} />
        <SelectField label="فئة السبب الجذري" value={form.rootCauseCategory} onChange={(e) => setForm((f) => ({ ...f, rootCauseCategory: e.target.value }))} options={[{ value: 'process', label: 'عملية' }, { value: 'material', label: 'مادة' }, { value: 'equipment', label: 'معدات' }, { value: 'human', label: 'بشري' }, { value: 'design', label: 'تصميم' }, { value: 'supplier', label: 'مورد' }, { value: 'other', label: 'أخرى' }]} />
          <SelectField label="المسؤول" value={form.assignedToName} onChange={(e) => setForm((f) => ({ ...f, assignedToName: e.target.value }))} options={userOptions} required />
        <TextField label="التاريخ المستهدف" type="date" value={form.targetDate} onChange={(e) => setForm((f) => ({ ...f, targetDate: e.target.value }))} />
        <SelectField label="الأولوية" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as Capa['priority'] }))} options={priorityOptions} />
        <TextAreaField label="معايير التحقق" value={form.verificationCriteria} onChange={(e) => setForm((f) => ({ ...f, verificationCriteria: e.target.value }))} placeholder="كيف سيتم قياس الفعالية؟" />
        <hr className="my-2" />
        <p className="text-sm font-medium">بند الإجراء</p>
        <TextField label="وصف الإجراء" value={form.actionDescription} onChange={(e) => setForm((f) => ({ ...f, actionDescription: e.target.value }))} required />
          <SelectField label="الشخص المسؤول" value={form.actionResponsible} onChange={(e) => setForm((f) => ({ ...f, actionResponsible: e.target.value }))} options={userOptions} required />
        <TextField label="موعد الإجراء النهائي" type="date" value={form.actionDueDate} onChange={(e) => setForm((f) => ({ ...f, actionDueDate: e.target.value }))} />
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
        description={completeActionTarget ? (() => {
          const { done, total } = actionProgress(completeActionTarget.capa);
          const isLast = total > 0 && done === total - 1;
          return `سيتم تعليم الإجراء "${completeActionTarget.capa.actions.find((a) => a.id === completeActionTarget.actionId)?.description ?? ''}" مكتملاً في ${completeActionTarget.capa.capaNumber}${isLast ? ' — وهو الإجراء الأخير المتبقي، وسينتقل الـ CAPA إلى قيد التحقق.' : '.'}`;
        })() : ''}
        confirmLabel="تأكيد الإكمال"
        onConfirm={handleCompleteAction}
        isLoading={completeActionMutation.isPending}
      >
        <div className="space-y-2 mt-2">
          <TextField label="ملاحظات الإكمال (اختياري)" value={actionNotes} onChange={(e) => setActionNotes(e.target.value)} placeholder="مكتمل" />
        </div>
      </ConfirmDialog>

      {/* Close confirm: target + verification result + open-action consequence; same mechanics */}
      <ConfirmDialog
        open={!!closeTarget}
        onOpenChange={(open) => { if (!open) setCloseTarget(null); }}
        title="إغلاق الـ CAPA"
        description={closeTarget ? (() => {
          const { done, total } = actionProgress(closeTarget);
          const open = total - done;
          return `سيتم إغلاق ${closeTarget.capaNumber} (${closeTarget.title}). نتيجة التحقق: ${verificationLabel(closeTarget.verificationResult)}${open > 0 ? ` — تنبيه: ${open} من ${total} إجراءات ما زالت غير مكتملة.` : ' — جميع الإجراءات مكتملة.'}`;
        })() : ''}
        confirmLabel="تأكيد الإغلاق"
        onConfirm={() => { if (closeTarget) updateStatusMutation.mutate({ id: closeTarget.id, status: 'closed' }); setCloseTarget(null); }}
        isLoading={updateStatusMutation.isPending}
      />
    </EntityPageLayout>
  );
}
