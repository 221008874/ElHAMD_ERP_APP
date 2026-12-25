import { useMemo, useState, useCallback, type ReactNode } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DocumentExportMenu } from '../../../components/feedback/DocumentExportMenu';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useChartOfAccounts } from '../../accounting/hooks/useAccounts';
import {
  useAccountingSettings,
  useApprovePayrollRun,
  useCreatePayrollDraft,
  useDeletePayrollRun,
  usePayrollRuns,
  useRecomputePayrollDraft,
  useSettlePayrollRun,
  useUpdatePayslip,
} from '../../../hooks/usePayroll';
import { payrollPeriodKey, type PayrollPaymentMethod, type PayrollRun } from '../../../types/firebase/payroll_runs';
import { parseDateOnly, toDateInputValue } from '../../../services/dateCompatibility';
import { arDate, fmtNum as arNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { buildPayrollRunReport } from '../hrReports';

const PAGE_SIZE = 10;

const money = (value: number, currency?: string) =>
  // ar-EG via arLocale; this was 'en-US', so payroll figures rendered Latin digits
  // inside Arabic tables.
  `${arNum(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;

/* --------------------------------------------------------------------------
 * Warm-palette class recipes. Status is always carried by the Arabic label
 * first; the colours are decoration on top of the text, never a replacement.
 * -------------------------------------------------------------------------- */

const primaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const secondaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';

const rowActionBase =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm px-gutter-sm font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:focus-visible:ring-dark-primary';

const fieldClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-mono text-warm-body-sm text-light-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:focus-visible:ring-dark-primary';

const thClass =
  'whitespace-nowrap px-gutter-md py-gutter-md text-start font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const DRAFT_PILL =
  'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container';
const APPROVED_PILL =
  'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container';

/* Inline SVG icons only (the warm design does not load an icon font). */
const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function PlusIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

function RefreshIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function InfoIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

function BankIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 21h18" />
      <path d="M5 21V10" />
      <path d="M19 21V10" />
      <path d="M9 21V10" />
      <path d="M15 21V10" />
      <path d="M2 10 12 3l10 7" />
    </svg>
  );
}

function VerifiedIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m9 12 2 2 4-4" />
      <path d="M12 2 9.5 4.5 6 4l-1 3.5L2 9l1.5 3L2 15l3 1.5L6 20l3.5-.5L12 22l2.5-2.5L18 20l1-3.5L22 15l-1.5-3L22 9l-3-1.5L18 4l-3.5.5Z" />
    </svg>
  );
}

function ReceiptIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M4 2v20l3-2 3 2 3-2 3 2 3-2V2l-3 2-3-2-3 2-3-2-3 2Z" />
      <path d="M8 8h8" />
      <path d="M8 12h8" />
      <path d="M8 16h5" />
    </svg>
  );
}

export default function PayrollPage() {
  const [period, setPeriod] = useState(() => payrollPeriodKey(new Date()));
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmApprove, setConfirmApprove] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [editingSlip, setEditingSlip] = useState<string | null>(null);
  const [deduction, setDeduction] = useState('');
  const [addition, setAddition] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [settleId, setSettleId] = useState<string | null>(null);
  const [settleMethod, setSettleMethod] = useState<PayrollPaymentMethod>('bank');
  const [settleDate, setSettleDate] = useState(() => toDateInputValue(new Date()));

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('hr:write');
  const canApprove = hasPermission('hr:approve');
  // Documents are exported through the audit gate: either the document
  // authority, or the report pair, must be held or the audit POST is refused.
  const canExport =
    hasPermission('documents:read') ||
    (hasPermission('reports:read') && hasPermission('reports:export'));
  // Approval posts a journal entry, so the service requires the accounting
  // authorities too. Offering the button to an approver without them produced a
  // click that could only fail.
  const hasPostingAuthority = hasPermission('accounting:write') && hasPermission('accounting:post');
  const canPostApproval = canApprove && hasPostingAuthority;
  const { toast } = useToast();

  const { data: runs, isLoading, error, refetch } = usePayrollRuns();
  const { data: settings } = useAccountingSettings();
  // Only needed to render the payslip's salary-expense account as a NAME. The
  // payslip carries the id, and this page must never display a document id.
  const { data: chart } = useChartOfAccounts();
  const accountNameFor = useCallback(
    (id: string | undefined) => {
      if (!id) return 'غير محدد';
      return (chart ?? []).find((a) => a.id === id)?.name ?? 'حساب غير متاح';
    },
    [chart],
  );
  const createDraft = useCreatePayrollDraft();
  const recompute = useRecomputePayrollDraft();
  const approve = useApprovePayrollRun();
  const removeRun = useDeletePayrollRun();
  const updateSlip = useUpdatePayslip();
  const settle = useSettlePayrollRun();

  const selected = useMemo<PayrollRun | null>(
    () => runs?.find((run) => run.id === selectedId) ?? null,
    [runs, selectedId],
  );

  // Stated up front rather than as a failure on submit: an approval that cannot
  // post should be discovered before the user reviews 40 payslips.
  //
  // Only the PAYABLE account is a hard requirement. The salary-expense account is
  // per employee (`employees.payrollExpenseAccountId`); keying this banner off the
  // company-wide default showed a red "read-only" warning on a run that would
  // approve fine, and stayed silent when an employee was the one unassigned.
  const payrollConfigured = Boolean(settings?.defaultPayrollPayableAccountId);
  const autoPostOn = settings?.autoPostEnabled === true;
  const ratesUnset =
    settings?.payrollSocialInsuranceEmployeeRate === undefined
    || settings?.payrollSocialInsuranceEmployerRate === undefined;

  const handleCreate = useCallback(async () => {
    const parsedPayDate = parseDateOnly(payDate);
    if (!parsedPayDate) {
      toast({ type: 'error', title: 'خطأ', description: 'تاريخ الاستحقاق غير صالح.' });
      return;
    }
    try {
      const run = await createDraft.mutateAsync({
        period,
        payDate: parsedPayDate,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setSelectedId(run.id);
      toast({ type: 'success', title: 'تم الإنشاء', description: `تم إنشاء كشف الرواتب ${run.runNumber} كمسودة.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء كشف الرواتب.' }) });
    }
  }, [createDraft, period, payDate, user, toast]);

  const handleRecompute = useCallback(async (runId: string) => {
    try {
      await recompute.mutateAsync({ runId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم', description: 'تم إعادة الاحتساب من الرواتب والحضور الحالية.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إعادة الاحتساب.' }) });
    }
  }, [recompute, user, toast]);

  const handleApprove = useCallback(async () => {
    if (!confirmApprove) return;
    try {
      await approve.mutateAsync({ runId: confirmApprove, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الاعتماد', description: 'تم اعتماد الكشف وترحيل القيد المحاسبي.' });
      setConfirmApprove(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل اعتماد الكشف.' }) });
    }
  }, [confirmApprove, approve, user, toast]);

  const handleDelete = useCallback(async () => {
    if (!confirmDelete) return;
    try {
      await removeRun.mutateAsync({ runId: confirmDelete, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      if (selectedId === confirmDelete) setSelectedId(null);
      setConfirmDelete(null);
      toast({ type: 'success', title: 'تم الحذف', description: 'تم حذف كشف الرواتب المسودة.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف الكشف.' }) });
    }
  }, [confirmDelete, removeRun, selectedId, user, toast]);

  const handleSettle = useCallback(async () => {
    if (!settleId) return;
    const parsedDate = parseDateOnly(settleDate);
    if (!parsedDate) {
      toast({ type: 'error', title: 'خطأ', description: 'تاريخ الصرف غير صالح.' });
      return;
    }
    try {
      await settle.mutateAsync({
        runId: settleId,
        paymentMethod: settleMethod,
        paymentDate: parsedDate,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      toast({ type: 'success', title: 'تم الصرف', description: 'تم تسجيل صرف الرواتب وترحيل قيد الصرف.' });
      setSettleId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل صرف الرواتب.' }) });
    }
  }, [settleId, settleDate, settleMethod, settle, user, toast]);

  const handleSaveSlip = useCallback(async () => {    if (!selected || !editingSlip) return;
    try {
      await updateSlip.mutateAsync({
        runId: selected.id,
        payslipId: editingSlip,
        adjustments: {
          otherDeduction: Number(deduction) || 0,
          otherAddition: Number(addition) || 0,
        },
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setEditingSlip(null);
      toast({ type: 'success', title: 'تم الحفظ', description: 'تم تحديث قسيمة الراتب.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تحديث قسيمة الراتب.' }) });
    }
  }, [selected, editingSlip, deduction, addition, updateSlip, user, toast]);

  const editingPayslip = selected?.payslips.find((item) => item.id === editingSlip) ?? null;

  // Client-side pagination over the runs the service already returns (newest
  // period first). The detail card is selected by id, so it stays readable
  // whichever page the row lives on.
  const totalRuns = runs?.length ?? 0;
  const pageCount = Math.max(1, Math.ceil(totalRuns / PAGE_SIZE));
  const safePage = Math.min(pageIndex, pageCount - 1);
  const pagedRuns = useMemo(
    () => (runs ?? []).slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [runs, safePage],
  );
  const rangeFrom = totalRuns === 0 ? 0 : safePage * PAGE_SIZE + 1;
  const rangeTo = Math.min(totalRuns, (safePage + 1) * PAGE_SIZE);

  const errorMessage = error
    ? toUserMessage(error, { fallback: 'حدث خطأ أثناء جلب مسيرات الرواتب من الخادم. يرجى المحاولة مرة أخرى.' })
    : null;

  const hasRuns = !isLoading && !error && totalRuns > 0;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + actions */}
      <header className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            كشوف الرواتب
          </h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إنشاء كشف رواتب شهري، مراجعته، ثم اعتماده وترحيله محاسبياً
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-gutter-sm">
          <label className="flex flex-col gap-1">
            <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الفترة
            </span>
            <input
              type="month"
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
              dir="ltr"
              aria-label="فترة الرواتب"
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تاريخ الاستحقاق
            </span>
            <input
              type="date"
              value={payDate}
              onChange={(event) => setPayDate(event.target.value)}
              dir="ltr"
              aria-label="تاريخ الاستحقاق"
              className={fieldClass}
            />
          </label>
          {canWrite && (
            <button
              type="button"
              onClick={handleCreate}
              disabled={createDraft.isPending}
              className={primaryButton}
            >
              <PlusIcon className="h-5 w-5" />
              <span>{createDraft.isPending ? 'جارٍ الإنشاء...' : 'إنشاء كشف رواتب'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Loading skeleton */}
      {isLoading && (
        <div role="status" aria-label="جارٍ تحميل كشوف الرواتب" className="flex flex-col gap-gutter-md">
          <div className="h-44 animate-pulse rounded-warm-md bg-light-surface-container dark:bg-dark-surface-container" />
          <div className="h-72 animate-pulse rounded-warm-md bg-light-surface-container dark:bg-dark-surface-container" />
          <span className="sr-only">جارٍ تحميل كشوف الرواتب…</span>
        </div>
      )}

      {/* Error card with retry */}
      {!isLoading && error && (
        <section
          role="alert"
          className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-xl text-center text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <AlertIcon className="h-9 w-9" />
          <h2 className="font-warm-headline text-warm-title-lg">تعذر تحميل كشوف الرواتب</h2>
          <p className="font-warm-body text-warm-body-md">
            {errorMessage ?? 'حدث خطأ أثناء جلب مسيرات الرواتب من الخادم. يرجى المحاولة مرة أخرى.'}
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-1 inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-black dark:focus-visible:ring-dark-error"
          >
            <RefreshIcon className="h-[18px] w-[18px]" />
            <span>إعادة المحاولة</span>
          </button>
        </section>
      )}

      {/* Empty state */}
      {!isLoading && !error && totalRuns === 0 && (
        <section className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-xl text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <ReceiptIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <h2 className="font-warm-headline text-warm-title-md">لا توجد سجلات</h2>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            اختر الفترة وتاريخ الاستحقاق أعلاه ثم اضغط "إنشاء كشف رواتب" لبدء مسير جديد.
          </p>
        </section>
      )}

      {/* Runs table + pagination */}
      {hasRuns && (
        <section
          aria-label="كشوف الرواتب"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-right" aria-label="جدول كشوف الرواتب">
              <caption className="sr-only">جدول كشوف الرواتب</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr>
                  <th scope="col" className={thClass}>رقم الكشف</th>
                  <th scope="col" className={thClass}>الفترة</th>
                  <th scope="col" className={thClass}>الصافي</th>
                  <th scope="col" className={thClass}>الحالة</th>
                  <th scope="col" className={thClass}>إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-warm-body text-warm-body-md dark:divide-dark-outline-variant">
                {pagedRuns.map((run) => {
                  const isSelected = run.id === selectedId;
                  const isDraft = run.status === 'draft';
                  return (
                    <tr
                      key={run.id}
                      className={
                        isSelected
                          ? 'bg-light-surface-container-low/80 dark:bg-dark-surface-container/80'
                          : 'hover:bg-light-surface-container-low/50 dark:hover:bg-dark-surface-container/50'
                      }
                    >
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-mono-sm font-semibold">
                        <bdi dir="ltr">{run.runNumber}</bdi>
                      </td>
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-body-sm">
                        <bdi dir="ltr">{run.period}</bdi>
                      </td>
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-body-sm tabular-nums">
                        <bdi dir="ltr">{money(run.totals?.netTotal ?? 0, run.currency)}</bdi>
                      </td>
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                        <StatusBadge
                          status={isDraft ? 'draft' : 'approved'}
                          className={isDraft ? DRAFT_PILL : APPROVED_PILL}
                        />
                      </td>
                      <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedId(run.id)}
                            aria-pressed={isSelected}
                            className={`${rowActionBase} border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container`}
                          >
                            عرض
                          </button>
                          {canWrite && isDraft && (
                            <button
                              type="button"
                              onClick={() => { setSelectedId(run.id); void handleRecompute(run.id); }}
                              disabled={recompute.isPending}
                              className={`${rowActionBase} border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container`}
                            >
                              إعادة احتساب
                            </button>
                          )}
                          {canPostApproval && isDraft && (
                            <button
                              type="button"
                              onClick={() => { setSelectedId(run.id); setConfirmApprove(run.id); }}
                              className={`${rowActionBase} bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container`}
                            >
                              اعتماد وترحيل
                            </button>
                          )}
                          {canWrite && isDraft && (
                            <button
                              type="button"
                              onClick={() => { setSelectedId(run.id); setConfirmDelete(run.id); }}
                              disabled={removeRun.isPending}
                              className={`${rowActionBase} border border-light-error/40 text-light-error hover:bg-light-error-container/40 dark:border-dark-error/40 dark:text-dark-error dark:hover:bg-dark-error-container/40`}
                            >
                              حذف
                            </button>
                          )}
                          {!isDraft && run.paymentEntryId && (
                            <span className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm bg-light-success-container px-gutter-sm font-warm-label text-warm-label-sm text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container">
                              تم الصرف
                            </span>
                          )}
                          {canPostApproval && !isDraft && !run.paymentEntryId && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(run.id);
                                setSettleId(run.id);
                                setSettleDate(toDateInputValue(new Date()));
                              }}
                              className={`${rowActionBase} border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container`}
                            >
                              صرف الرواتب
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant px-gutter-md py-gutter-sm dark:border-dark-outline-variant">
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عرض <bdi dir="ltr" className="font-warm-mono tabular-nums">{arNum(rangeFrom)}–{arNum(rangeTo)}</bdi> من{' '}
              <bdi dir="ltr" className="font-warm-mono tabular-nums">{arNum(totalRuns)}</bdi>
            </span>
            <div className="flex items-center gap-gutter-xs">
              <button
                type="button"
                onClick={() => setPageIndex(Math.max(0, safePage - 1))}
                disabled={safePage <= 0}
                className={secondaryButton}
              >
                السابق
              </button>
              <span
                aria-live="polite"
                className="min-w-[64px] text-center font-warm-mono text-warm-mono-sm tabular-nums"
                dir="ltr"
              >
                {safePage + 1} / {pageCount}
              </span>
              <button
                type="button"
                onClick={() => setPageIndex(Math.min(pageCount - 1, safePage + 1))}
                disabled={safePage >= pageCount - 1}
                className={secondaryButton}
              >
                التالي
              </button>
            </div>
          </div>
          {totalRuns >= 100 && (
            <p className="border-t border-light-outline-variant px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
              يتم عرض أحدث 100 كشف رواتب فقط.
            </p>
          )}
        </section>
      )}

      {/* Configuration banners (only when applicable) */}
      <div className="flex flex-col gap-gutter-sm">
        {!payrollConfigured && (
          <div className="flex items-center gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container">
            <BankIcon className="h-5 w-5 shrink-0" />
            <span>
              لا يمكن اعتماد أي كشف رواتب: يجب تعريف حساب الرواتب المستحقة من إعدادات المحاسبة.
              حساب مصروف الراتب يُحدَّد لكل موظف من صفحة الموظفين.
            </span>
          </div>
        )}
        {payrollConfigured && !autoPostOn && (
          <div className="flex items-center gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md font-warm-body text-warm-body-md text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            <AlertIcon className="h-5 w-5 shrink-0" />
            <span>الترحيل التلقائي معطّل — لن يمكن اعتماد كشف الرواتب.</span>
          </div>
        )}
        {payrollConfigured && autoPostOn && ratesUnset && (
          <div className="flex items-center gap-gutter-sm rounded-warm-md border border-light-info/40 bg-light-info-container p-gutter-md font-warm-body text-warm-body-md text-light-on-info-container dark:border-dark-info/40 dark:bg-dark-info-container dark:text-dark-on-info-container">
            <InfoIcon className="h-5 w-5 shrink-0" />
            <span>لم تُحدَّد نسب الاشتراكات — سيُحتسب صافي الراتب دون خصم أي اشتراك.</span>
          </div>
        )}
        {canApprove && !hasPostingAuthority && (
          <div className="flex items-center gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md font-warm-body text-warm-body-md text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            <AlertIcon className="h-5 w-5 shrink-0" />
            <span>
              لديك صلاحية اعتماد الرواتب لكنك تفتقد صلاحية الترحيل المحاسبي
              (accounting:write / accounting:post) — لن يظهر زر الاعتماد.
            </span>
          </div>
        )}
      </div>

      {/* Selected run detail + payslips */}
      {selected && (
        <section
          aria-label="تفاصيل كشف الرواتب المحدد"
          className="flex flex-col gap-gutter-lg rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-light-outline-variant pb-gutter-md dark:border-dark-outline-variant">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h2 className="font-warm-headline text-warm-title-lg">
                <bdi dir="ltr" className="font-warm-mono">{selected.runNumber}</bdi>
                {' — '}
                <bdi dir="ltr" className="font-warm-mono">{selected.period}</bdi>
              </h2>
              <StatusBadge
                status={selected.status}
                className={selected.status === 'approved' ? APPROVED_PILL : DRAFT_PILL}
              />
              <DocumentExportMenu
                getData={() => buildPayrollRunReport(selected)}
                canExport={canExport}
                disabledReason="تحتاج صلاحية documents:read أو reports:read + reports:export للتصدير"
              />
            </div>
            {selected.status === 'approved' && (
              <div className="flex flex-col items-end gap-1 font-warm-body text-warm-body-sm text-light-success dark:text-dark-success">
                <div className="flex items-center gap-1.5">
                  <VerifiedIcon className="h-[18px] w-[18px]" />
                  <span>
                    معتمد بتاريخ <bdi dir="ltr" className="font-warm-mono">{arDate(selected.approvedAt, '-')}</bdi>
                    {' — '}القيد رقم <bdi dir="ltr" className="font-warm-mono font-semibold">{selected.entryNumber ?? '-'}</bdi>
                  </span>
                </div>
                {selected.paymentEntryId && (
                  <div className="flex items-center gap-1.5">
                    <BankIcon className="h-[18px] w-[18px]" />
                    <span>
                      مصروف بتاريخ <bdi dir="ltr" className="font-warm-mono">{arDate(selected.paidAt, '-')}</bdi>
                      {' — '}قيد الصرف <bdi dir="ltr" className="font-warm-mono font-semibold">{selected.paymentEntryNumber ?? '-'}</bdi>
                      {' '}({selected.paymentMethod === 'cash' ? 'نقداً' : 'بنكياً'})
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Four metrics */}
          <div className="grid grid-cols-2 gap-gutter-md lg:grid-cols-4">
            {([
              { label: 'الموظفون', value: arNum(selected.totals?.employeeCount ?? 0), tone: '' },
              { label: 'الإجمالي', value: money(selected.totals?.grossTotal ?? 0, selected.currency), tone: '' },
              { label: 'الخصومات', value: money(selected.totals?.deductionTotal ?? 0, selected.currency), tone: 'text-light-error dark:text-dark-error' },
              { label: 'الصافي', value: money(selected.totals?.netTotal ?? 0, selected.currency), tone: 'text-light-primary dark:text-dark-primary' },
            ] as Array<{ label: string; value: ReactNode; tone: string }>).map((metric) => (
              <div
                key={metric.label}
                className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container"
              >
                <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {metric.label}
                </div>
                <div className={`mt-1 font-warm-mono text-warm-headline-sm tabular-nums ${metric.tone}`} dir="ltr">
                  {metric.value}
                </div>
              </div>
            ))}
          </div>

          {/* Payslips */}
          <div className="overflow-x-auto rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
            <table className="w-full min-w-[900px] border-collapse text-right" aria-label="قسائم الرواتب">
              <caption className="sr-only">قسائم الرواتب للكشف المحدد</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الموظف</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">غياب</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">اشتراك</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">خصم/بدل</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الصافي</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">حساب المصروف</th>
                  <th scope="col" className="p-3 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">تعديل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-warm-body text-warm-body-sm dark:divide-dark-outline-variant">
                {selected.payslips.map((item) => {
                  const adjustment = item.otherDeduction - item.otherAddition;
                  return (
                    <tr key={item.id}>
                      <td className="whitespace-nowrap p-3 font-warm-label text-warm-label-md">{item.employeeName}</td>
                      <td className="whitespace-nowrap p-3 font-warm-mono tabular-nums" dir="ltr">
                        {money(item.grossPay, item.currency)}
                      </td>
                      <td className="whitespace-nowrap p-3">
                        {item.daysAbsent > 0 ? (
                          <span className="font-warm-mono tabular-nums" dir="ltr">
                            {arNum(item.daysAbsent)} يوم · {money(item.absenceDeduction, item.currency)}
                          </span>
                        ) : (
                          <span className="font-warm-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap p-3 font-warm-mono tabular-nums" dir="ltr">
                        {money(item.employeeInsurance, item.currency)}
                      </td>
                      <td className="whitespace-nowrap p-3">
                        {adjustment === 0 ? (
                          <span className="font-warm-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                        ) : (
                          <span
                            className={`font-warm-mono tabular-nums ${
                              adjustment > 0
                                ? 'text-light-error dark:text-dark-error'
                                : 'text-light-success dark:text-dark-success'
                            }`}
                            dir="ltr"
                          >
                            {money(adjustment, item.currency)}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap p-3 font-warm-mono font-semibold tabular-nums" dir="ltr">
                        {money(item.netPay, item.currency)}
                      </td>
                      {/* Which expense account this gross will be charged to. Shown
                          per payslip on purpose: it is the only place the split
                          between manufacturing and operational salary cost is
                          visible BEFORE approval, and approval is the moment it
                          becomes a permanent accounting fact. Rendered from the
                          payslip's snapshot, not the live employee, so a run
                          drafted before a re-classification still shows what it
                          will actually post. */}
                      <td className="whitespace-nowrap p-3">
                        <span
                          className={`block max-w-[180px] truncate ${
                            item.payrollExpenseAccountId
                              ? ''
                              : 'font-warm-label text-warm-label-sm text-light-error dark:text-dark-error'
                          }`}
                          title={accountNameFor(item.payrollExpenseAccountId)}
                        >
                          {accountNameFor(item.payrollExpenseAccountId)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap p-3">
                        {canWrite && selected.status === 'draft' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSlip(item.id);
                              setDeduction(String(item.otherDeduction || ''));
                              setAddition(String(item.otherAddition || ''));
                            }}
                            className={`${rowActionBase} border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container`}
                          >
                            تعديل
                          </button>
                        ) : (
                          <span className="font-warm-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Approve-and-post confirmation. Deliberately a primary (not
          destructive) confirm: it is an accounting commitment, not a delete. */}
      <ConfirmDialog
        open={confirmApprove !== null}
        onOpenChange={(open) => { if (!open) setConfirmApprove(null); }}
        title="اعتماد كشف الرواتب"
        description="سيتم اعتماد الكشف وترحيل قيد محاسبي (مصروف الرواتب / الرواتب المستحقة). لا يمكن التراجع بعد الاعتماد."
        confirmLabel="اعتماد وترحيل"
        onConfirm={handleApprove}
        isLoading={approve.isPending}
      />

      {/* Destructive on purpose: a draft is deleted outright, unlike approval. */}
      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => { if (!open) setConfirmDelete(null); }}
        title="حذف كشف الرواتب"
        description="سيُحذف الكشف المسودة وكل مسيّرات الرواتب المحتسبة داخله نهائيًا. لا يمكن التراجع."
        confirmLabel="حذف نهائي"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={removeRun.isPending}
      />

      {/* Payroll disbursement: Dr payroll payable / Cr cash or bank. */}
      <FormDialog
        open={settleId !== null}
        onOpenChange={(open) => { if (!open) setSettleId(null); }}
        title="صرف الرواتب"
        onSave={handleSettle}
        saveLabel="تسجيل الصرف"
        isLoading={settle.isPending}
        size="sm"
      >
        <div className="flex flex-col gap-gutter-md">
          <p className="rounded-warm bg-light-surface-container-low p-3 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
            سيتم ترحيل قيد: <span className="font-warm-label">مدين رواتب مستحقة / دائن النقدية أو البنك</span>.
            لا يمكن صرف الكشف أكثر من مرة.
          </p>
          <SelectField
            label="طريقة الصرف"
            options={[
              { value: 'bank', label: 'بنكي' },
              { value: 'cash', label: 'نقدي' },
            ]}
            value={settleMethod}
            onChange={(event) => setSettleMethod(event.target.value as PayrollPaymentMethod)}
          />
          <TextField
            label="تاريخ الصرف"
            type="date"
            dir="ltr"
            value={settleDate}
            onChange={(event) => setSettleDate(event.target.value)}
          />
        </div>
      </FormDialog>

      {/* Payslip edit */}
      <FormDialog
        open={editingSlip !== null}
        onOpenChange={(open) => { if (!open) setEditingSlip(null); }}
        title="تعديل قسيمة الراتب"
        onSave={handleSaveSlip}
        saveLabel="حفظ"
        isLoading={updateSlip.isPending}
        size="sm"
      >
        {editingPayslip && (
          <div className="flex flex-col gap-gutter-md">
            <p className="rounded-warm bg-light-surface-container-low p-3 font-warm-label text-warm-label-md dark:bg-dark-surface-container">
              {editingPayslip.employeeName} — الصافي الحالي{' '}
              <bdi dir="ltr" className="font-warm-mono font-semibold text-light-primary dark:text-dark-primary">
                {money(editingPayslip.netPay, editingPayslip.currency)}
              </bdi>
            </p>
            <TextField label="خصم آخر" type="number" min={0} step="0.01" dir="ltr" value={deduction} onChange={(e) => setDeduction(e.target.value)} />
            <TextField label="بدل آخر" type="number" min={0} step="0.01" dir="ltr" value={addition} onChange={(e) => setAddition(e.target.value)} />
          </div>
        )}
      </FormDialog>
    </div>
  );
}
