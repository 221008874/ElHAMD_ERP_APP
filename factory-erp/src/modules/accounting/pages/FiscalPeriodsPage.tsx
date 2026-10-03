import { useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useAuthStore } from '../../../stores/authStore';
import { useFiscalPeriods, useCreateFiscalPeriod, useCloseFiscalPeriod, useLockFiscalPeriod } from '../hooks/useFiscalPeriods';
import { useAccountingSettings, usePostingAccounts } from '../hooks/useAccounts';
import { useIncomeStatement } from '../../reports/hooks/useAccountingReports';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import type { FiscalPeriodStatus } from '../../../types/firebase/fiscal_periods';
import { useToast } from '../../../components/feedback/toast/Toast';
import { fmtNum } from '../../../lib/arLocale';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { currentFiscalYearRange, fiscalYearLabel, periodRangeForGranularity, type FiscalGranularity } from '../../../lib/fiscalYear';
import { toUserMessage } from '../../../lib/errorMessages';

const STATUS_LABELS: Record<FiscalPeriodStatus | 'all', string> = {
  all: 'جميع الحالات',
  open: 'مفتوحة',
  closed: 'مغلقة',
  locked: 'مقفلة',
};

const GRANULARITY_LABELS: Record<string, string> = {
  monthly: 'شهرية',
  quarterly: 'ربع سنوية',
  yearly: 'سنوية',
};

const GRANULARITY_OPTIONS = [
  { value: 'monthly', label: 'شهرية' },
  { value: 'quarterly', label: 'ربع سنوية' },
  { value: 'yearly', label: 'سنوية' },
];

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try {
    return ts.toDate().toLocaleDateString('ar-EG');
  } catch {
    return '-';
  }
}

/** yyyy-mm-dd for `<input type="date">` (the form boundary carries strings). */
function toInputDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Parse a form-boundary yyyy-mm-dd string into a local midnight Date. */
function parseInputDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

export default function FiscalPeriodsPage() {
  const { hasPermission } = useAuthStore();
  const [statusFilter, setStatusFilter] = useState<FiscalPeriodStatus | 'all'>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [closeId, setCloseId] = useState<string | null>(null);
  const [lockId, setLockId] = useState<string | null>(null);

  const { data: periods, isLoading, error } = useFiscalPeriods();
  const { data: settings } = useAccountingSettings();
  const { data: postingAccounts } = usePostingAccounts();
  // Fiscal year comes from Accounting Settings (`fiscalYearStartMonth`) — the
  // single source of truth; General Settings no longer has its own field.
  const fiscalRange = currentFiscalYearRange(settings?.fiscalYearStartMonth);
  // The period's own span is derived from its granularity, never from the raw
  // today default: a seeded `startDate == endDate` "monthly" period persists as
  // a one-day period, and a one-day period covers no other day, so every
  // posting on the next date is refused by the open-period gate.
  const periodRange = useCallback(
    (granularity: FiscalGranularity) =>
      periodRangeForGranularity(granularity, settings?.fiscalYearStartMonth),
    [settings?.fiscalYearStartMonth],
  );
  const createMutation = useCreateFiscalPeriod();
  const closeMutation = useCloseFiscalPeriod();
  const lockMutation = useLockFiscalPeriod();
  const { toast } = useToast();

  const filtered = periods?.filter(
    (p) => statusFilter === 'all' || p.status === statusFilter,
  );

  const loading = isLoading || createMutation.isPending || closeMutation.isPending || lockMutation.isPending;

  // This page had no permission logic at all: every button was unconditional, so
  // an `accounting:read`-only account — which the parent route guard admits —
  // could attempt every one of them and be refused by the service with a typed
  // AuthorizationError instead of being told up front.
  //   create -> FiscalPeriodService.createPeriod  requires accounting:write
  //   close  -> FiscalPeriodService.closePeriod   requires accounting:post
  //   lock   -> FiscalPeriodService.lockPeriod     requires accounting:post
  // `reopenPeriod` additionally requires both, but the page exposes no reopen
  // control at all, so there is nothing to gate.
  const canCreatePeriod = hasPermission('accounting:write');
  const canPostPeriod = hasPermission('accounting:post');
  const periodWriteNotice = 'يتطلب صلاحية المحاسبة (accounting:post) لإغلاق أو قفل الفترة.';
  const periodCreateNotice = 'يتطلب صلاحية المحاسبة (accounting:write) لإنشاء فترة.';

  // Form for creating new period. Date inputs carry yyyy-mm-dd STRINGS —
  // `FiscalPeriodCreate` needs real Dates, so handleCreateSubmit converts at
  // the boundary (a string passed through would crash the service with
  // "getTime is not a function").
  const form = useForm<{
    name: string;
    startDate: string;
    endDate: string;
    granularity: 'monthly' | 'quarterly' | 'yearly';
  }>({
    defaultValues: {
      name: '',
      ...(() => {
        const seeded = periodRangeForGranularity('monthly', settings?.fiscalYearStartMonth);
        return { startDate: toInputDate(seeded.start), endDate: toInputDate(seeded.end) };
      })(),
      granularity: 'monthly',
    },
  });

  const handleCreateSubmit = async (formData: {
    name: string;
    startDate: string;
    endDate: string;
    granularity: 'monthly' | 'quarterly' | 'yearly';
  }) => {
    const startDate = parseInputDate(formData.startDate);
    const endDate = parseInputDate(formData.endDate);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      toast({ type: 'error', title: 'خطأ', description: 'يرجى إدخال تاريخي بداية ونهاية صحيحين.' });
      return;
    }
    if (endDate.getTime() < startDate.getTime()) {
      toast({ type: 'error', title: 'خطأ', description: 'تاريخ النهاية يجب أن يكون بعد تاريخ البداية' });
      return;
    }
    try {
      await createMutation.mutateAsync({ ...formData, startDate, endDate });
      setShowCreate(false);
      form.reset({
        name: '',
        ...(() => {
          const seeded = periodRange('monthly');
          return { startDate: toInputDate(seeded.start), endDate: toInputDate(seeded.end) };
        })(),
        granularity: 'monthly',
      });
    } catch {
      // error surfaced by the mutation state / toast hook
    }
  };

  // Close-dialog amounts — display only, from existing read hooks.
  const closePeriod = closeId ? periods?.find((p) => p.id === closeId) : undefined;
  const closeFrom = (() => { try { return closePeriod?.startDate?.toDate() ?? null; } catch { return null; } })();
  const closeTo = (() => { try { return closePeriod?.endDate?.toDate() ?? null; } catch { return null; } })();
  const { data: closeIncome, isLoading: closeIncomeLoading } = useIncomeStatement(closeFrom, closeTo);
  const retainedAccount = (postingAccounts ?? []).find((a) => a.id === settings?.defaultRetainedEarningsAccountId);
  const retainedLabel = retainedAccount
    ? `${retainedAccount.code} — ${retainedAccount.name}`
    : (settings?.defaultRetainedEarningsAccountId ?? '-');

  // Helper to build lock description
  const getLockDescription = (lockId: string | null): string => {
    if (!lockId) return 'سيتم قفل الفترة نهائياً. لا يمكن فتحها أو إضافة قيود إليها بعد ذلك.';
    const period = periods?.find((p) => p.id === lockId);
    return period
      ? `سيتم قفل الفترة "${period.name}" (${formatDate(period.startDate)} - ${formatDate(period.endDate)}) نهائياً. لا يمكن فتحها أو إضافة قيود إليها بعد ذلك.`
      : 'سيتم قفل الفترة نهائياً. لا يمكن فتحها أو إضافة قيود إليها بعد ذلك.';
  };

  // Helper to build close description
  const getCloseDescription = (closeId: string | null): string => {
    if (!closeId) return 'سيتم إنشاء قيد إغلاق يحول صافي الدخل/الخسارة إلي الأرباح المحتجزة. لا يمكن التراجع عن هذا الإجراء.';
    const period = periods?.find((p) => p.id === closeId);
    return period
      ? `سيتم إغلاق الفترة "${period.name}" (${formatDate(period.startDate)} - ${formatDate(period.endDate)}). سيتم إنشاء قيد إغلاق يحول صافي الدخل/الخسارة إلي الأرباح المحتجزة. لا يمكن التراجع عن هذا الإجراء.`
      : 'سيتم إنشاء قيد إغلاق يحول صافي الدخل/الخسارة إلي الأرباح المحتجزة. لا يمكن التراجع عن هذا الإجراء.';
  };

  return (
    <EntityPageLayout
      title="الفترات المحاسبية"
      description="إدارة فترات القيود المحاسبية — الفتح والإغلاق والقفل"
      actions={
        <button
          onClick={() => setShowCreate(true)}
          disabled={!canCreatePeriod}
          title={canCreatePeriod ? undefined : periodCreateNotice}
          className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        >
          إضافة فترة
        </button>
      }
    >
      {/* Fiscal year derived from the configured start month */}
      <p className="text-xs text-muted-foreground">
        السنة المالية الحالية: <span className="font-medium text-foreground">{fiscalYearLabel(fiscalRange)}</span>
        {' '}({fiscalRange.start.toLocaleDateString('ar-EG')} - {fiscalRange.end.toLocaleDateString('ar-EG')}) —{' '}
        <Link to="/accounting/settings" className="text-primary hover:underline">
          تعديل بداية السنة من إعدادات المحاسبة
        </Link>
      </p>

      {/* Status filter chips */}
      <div className="mb-4 flex flex-wrap gap-2">
        {(Object.keys(STATUS_LABELS) as Array<FiscalPeriodStatus | 'all'>).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`inline-flex items-center rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              statusFilter === s
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            }`}
          >
            {STATUS_LABELS[s]}
          </button>
        ))}
      </div>

      {/* Error */}
      {error && (
        <div className="mb-4 rounded-md bg-destructive/15 p-4 text-sm text-destructive">
          {toUserMessage(error, { fallback: 'فشل تحميل الفترات المحاسبية.' })}
        </div>
      )}

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !error && filtered && filtered.length === 0 && (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          لا توجد فترات محاسبية {statusFilter !== 'all' ? `بحالة "${STATUS_LABELS[statusFilter]}"` : ''}.
        </div>
      )}

      {/* Periods table */}
      {!isLoading && !error && filtered && filtered.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الفترة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الاسم</th>
                <th className="hidden px-3 py-2 text-start text-xs font-medium text-muted-foreground md:table-cell">النوع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">من</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">إلي</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                <th className="hidden px-3 py-2 text-start text-xs font-medium text-muted-foreground lg:table-cell">أغلقها</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((period) => (
                <tr key={period.id} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{period.periodNumber}</bdi></td>
                  <td className="max-w-[200px] truncate px-3 py-2 font-medium" title={period.name}>{period.name}</td>
                  <td className="hidden px-3 py-2 text-xs text-muted-foreground md:table-cell">
                    {GRANULARITY_LABELS[period.granularity] ?? period.granularity}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{formatDate(period.startDate)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{formatDate(period.endDate)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={period.status} />
                  </td>
                  <td className="hidden max-w-[160px] truncate px-3 py-2 text-xs text-muted-foreground lg:table-cell" title={period.closedBy ?? '-'}>
                    {period.closedBy ?? '-'}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {period.status === 'open' && (
                        <button
                          onClick={() => setCloseId(period.id)}
                          disabled={loading || !canPostPeriod}
                          title={canPostPeriod ? undefined : periodWriteNotice}
                          className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-orange-600 hover:bg-orange-50 disabled:opacity-50"
                        >
                          إغلاق
                        </button>
                      )}
                      {period.status === 'closed' && (
                        <button
                          onClick={() => setLockId(period.id)}
                          disabled={loading || !canPostPeriod}
                          title={canPostPeriod ? undefined : periodWriteNotice}
                          className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          قفل
                        </button>
                      )}
                      {period.closingEntryId && (
                        <Link
                          to={`/accounting/journal-entries/${period.closingEntryId}`}
                          className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-primary hover:bg-primary/10"
                        >
                          قيد الإغلاق
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Summary cards */}
      {!isLoading && periods && periods.length > 0 && (
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">فترات مفتوحة</p>
            <p className="text-2xl font-bold text-emerald-600">
              {periods.filter((p) => p.status === 'open').length}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">فترات مغلقة</p>
            <p className="text-2xl font-bold text-amber-600">
              {periods.filter((p) => p.status === 'closed').length}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">فترات مقفلة</p>
            <p className="text-2xl font-bold text-red-600">
              {periods.filter((p) => p.status === 'locked').length}
            </p>
          </div>
        </div>
      )}

      {/* Create dialog */}
      {showCreate && (
        <FormDialog
          open={showCreate}
          onOpenChange={(open) => {
            if (!open) setShowCreate(false);
          }}
          title="إضافة فترة محاسبية"
          description="أدخل بيانات الفترة المحاسبية الجديدة"
          onSave={() => form.handleSubmit(handleCreateSubmit)()}
          saveLabel="إنشاء"
          isLoading={createMutation.isPending}
          error={createMutation.error ? toUserMessage(createMutation.error) : null}
          size="md"
        >
          <TextField
            label="اسم الفترة"
            error={form.formState.errors.name?.message}
            {...form.register('name', { required: 'اسم الفترة مطلوب' })}
            placeholder="مثال: يناير 2026"
          />
          <TextField
            label="تاريخ البداية"
            type="date"
            error={form.formState.errors.startDate?.message}
            {...form.register('startDate', { required: 'تاريخ البداية مطلوب' })}
          />
          <TextField
            label="تاريخ النهاية"
            type="date"
            error={form.formState.errors.endDate?.message}
            {...form.register('endDate', { required: 'تاريخ النهاية مطلوب' })}
          />
          <SelectField
            label="النوع"
            options={GRANULARITY_OPTIONS}
            value={form.watch('granularity')}
            onChange={(e) => {
              const g = e.target.value as FiscalGranularity;
              form.setValue('granularity', g);
              // Every granularity autofills its own span — a monthly period
              // spans the month, a quarterly one the fiscal quarter. Filling
              // only "yearly" left monthly/quarterly on the seeded dates.
              const range = periodRange(g);
              form.setValue('startDate', toInputDate(range.start));
              form.setValue('endDate', toInputDate(range.end));
            }}
            error={form.formState.errors.granularity?.message}
          />
        </FormDialog>
      )}

      {/* Close confirmation */}
      <ConfirmDialog
        open={!!closeId}
        onOpenChange={() => setCloseId(null)}
        title="إغلاق الفترة المحاسبية"
        description={getCloseDescription(closeId)}
        confirmLabel="إغلاق"
        variant="destructive"
        onConfirm={async () => {
          if (!closeId) return;
          try {
            await closeMutation.mutateAsync(closeId);
            setCloseId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إغلاق الفترة.' }) });
          }
        }}
        isLoading={closeMutation.isPending}
        confirmDisabled={!canPostPeriod}
      >
        {closePeriod && (
          <div className="space-y-1 text-sm">
            <p>
              <span className="text-muted-foreground">صافي الدخل/الخسارة للفترة: </span>
              {closeIncomeLoading ? 'جاري الحساب...' : (
                <span className={`font-mono font-medium ${((closeIncome?.netIncome ?? 0) < 0) ? 'text-destructive' : ''}`}>
                  {fmtNum(closeIncome?.netIncome ?? 0)}
                </span>
              )}
            </p>
            <p><span className="text-muted-foreground">حساب الأرباح المحتجزة المستهدف: </span>{retainedLabel}</p>
          </div>
        )}
      </ConfirmDialog>

      {/* Lock confirmation */}
      <ConfirmDialog
        open={!!lockId}
        onOpenChange={() => setLockId(null)}
        title="قفل الفترة المحاسبية"
        description={getLockDescription(lockId)}
        confirmLabel="قفل"
        variant="destructive"
        onConfirm={async () => {
          if (!lockId) return;
          try {
            await lockMutation.mutateAsync(lockId);
            setLockId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل قفل الفترة.' }) });
          }
        }}
        isLoading={lockMutation.isPending}
        confirmDisabled={!canPostPeriod}
      />
    </EntityPageLayout>
  );
}