import { useState, useCallback, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useAuthStore } from '../../../stores/authStore';
import { useFiscalPeriods, useCreateFiscalPeriod, useCloseFiscalPeriod, useLockFiscalPeriod } from '../hooks/useFiscalPeriods';
import { useAccountingSettings, usePostingAccounts } from '../hooks/useAccounts';
import { useIncomeStatement } from '../../reports/hooks/useAccountingReports';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import type { FiscalPeriodStatus } from '../../../types/firebase/fiscal_periods';
import { useToast } from '../../../components/feedback/toast/Toast';
import { fmtNum } from '../../../lib/arLocale';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { currentFiscalYearRange, fiscalYearLabel, periodRangeForGranularity, type FiscalGranularity } from '../../../lib/fiscalYear';
import { toUserMessage } from '../../../lib/errorMessages';

const STATUS_LABELS: Record<FiscalPeriodStatus | 'all', string> = {
  all: 'الكل',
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

/**
 * Warm palette per period status. Applied as a `className` override on
 * `StatusBadge`, which keeps the canonical Arabic label as the only thing that
 * carries the status meaning — the colours are decoration on top of the text,
 * never a replacement for it.
 */
const PERIOD_STATUS_PILL: Record<FiscalPeriodStatus, string> = {
  open: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  closed: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  locked: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

const chipBase =
  'inline-flex min-h-[40px] items-center gap-gutter-xs rounded-full border px-gutter-lg font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const chipActive =
  'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary';
const chipIdle =
  'border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container';

const primaryButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

const rowActionBase =
  'inline-flex min-h-[36px] items-center justify-center whitespace-nowrap rounded-warm px-gutter-sm font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:focus-visible:ring-dark-primary';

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

function ExternalLinkIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M15 3h6v6" />
      <path d="M10 14 21 3" />
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    </svg>
  );
}

function UnlockIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 9.9-1" />
    </svg>
  );
}

function CalendarOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4" />
      <path d="M8 2v4" />
      <path d="M3 10h18" />
      <path d="m9 16 6 6" />
      <path d="m15 16-6 6" />
    </svg>
  );
}

function LockIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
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

function InboxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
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

  const closeNetIncome = closeIncome?.netIncome ?? 0;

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

  const summaryCards: Array<{
    key: FiscalPeriodStatus;
    label: string;
    icon: ReactNode;
    iconClass: string;
    valueClass: string;
  }> = [
    {
      key: 'open',
      label: 'فترات مفتوحة',
      icon: <UnlockIcon className="h-5 w-5" />,
      iconClass: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
      valueClass: 'text-light-success dark:text-dark-success',
    },
    {
      key: 'closed',
      label: 'فترات مغلقة',
      icon: <CalendarOffIcon className="h-5 w-5" />,
      iconClass: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
      valueClass: 'text-light-warning dark:text-dark-warning',
    },
    {
      key: 'locked',
      label: 'فترات مقفلة',
      icon: <LockIcon className="h-5 w-5" />,
      iconClass: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
      valueClass: 'text-light-on-surface dark:text-dark-on-surface',
    },
  ];

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الفترات المحاسبية
          </h1>
          <div className="mt-gutter-xs flex flex-wrap items-center gap-gutter-sm">
            <span className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              السنة المالية الحالية:{' '}
              <strong className="font-warm-mono text-light-on-surface dark:text-dark-on-surface" dir="ltr">
                {fiscalYearLabel(fiscalRange)} ({fiscalRange.start.toLocaleDateString('ar-EG')} —{' '}
                {fiscalRange.end.toLocaleDateString('ar-EG')})
              </strong>
            </span>
            <Link
              to="/accounting/settings"
              className="inline-flex min-h-[44px] items-center gap-1 font-warm-label text-warm-label-sm text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
            >
              <span>تعديل في إعدادات المحاسبة</span>
              <ExternalLinkIcon className="h-4 w-4" />
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          disabled={!canCreatePeriod}
          title={canCreatePeriod ? undefined : periodCreateNotice}
          className={primaryButton}
        >
          <PlusIcon className="h-5 w-5" />
          <span>إضافة فترة</span>
        </button>
      </header>

      {/* Summary cards */}
      {!isLoading && periods && periods.length > 0 && (
        <section aria-label="ملخص الفترات" className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
          {summaryCards.map((card) => (
            <div
              key={card.key}
              className="flex items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
            >
              <div className="min-w-0">
                <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {card.label}
                </div>
                <div
                  className={`font-warm-mono text-warm-headline-md tabular-nums ${card.valueClass}`}
                  dir="ltr"
                >
                  {(periods ?? []).filter((p) => p.status === card.key).length}
                </div>
              </div>
              <span
                aria-hidden="true"
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${card.iconClass}`}
              >
                {card.icon}
              </span>
            </div>
          ))}
        </section>
      )}

      {/* Status filter chips */}
      <div className="flex flex-wrap items-center gap-gutter-xs" role="group" aria-label="تصفية حسب الحالة">
        {(Object.keys(STATUS_LABELS) as Array<FiscalPeriodStatus | 'all'>).map((s) => {
          const selected = statusFilter === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              aria-pressed={selected}
              className={`${chipBase} ${selected ? chipActive : chipIdle}`}
            >
              {STATUS_LABELS[s]}
            </button>
          );
        })}
      </div>

      {/* Error */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-lg font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{toUserMessage(error, { fallback: 'فشل تحميل الفترات المحاسبية.' })}</span>
        </div>
      )}

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center justify-center py-section">
          <div
            role="status"
            aria-label="جارٍ تحميل الفترات المحاسبية"
            className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
          />
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !error && filtered && filtered.length === 0 && (
        <div className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <InboxIcon className="h-5 w-5" />
          </span>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد فترات محاسبية {statusFilter !== 'all' ? `بحالة "${STATUS_LABELS[statusFilter]}"` : ''}.
          </p>
        </div>
      )}

      {/* Periods table */}
      {!isLoading && !error && filtered && filtered.length > 0 && (
        <section
          aria-label="جدول الفترات المحاسبية"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse" aria-label="جدول الفترات المحاسبية">
              <caption className="sr-only">جدول الفترات المحاسبية</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">رقم الفترة</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">الاسم</th>
                  <th scope="col" className="hidden whitespace-nowrap px-gutter-md py-gutter-md text-start md:table-cell">النوع</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">من</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">إلي</th>
                  <th scope="col" className="whitespace-nowrap px-gutter-md py-gutter-md text-start">الحالة</th>
                  <th scope="col" className="hidden whitespace-nowrap px-gutter-md py-gutter-md text-start lg:table-cell">أغلقها</th>
                  <th
                    scope="col"
                    className="sticky end-0 z-20 whitespace-nowrap border-s border-light-outline-variant bg-light-surface-container px-gutter-md py-gutter-md text-start dark:border-dark-outline-variant dark:bg-dark-surface-container"
                  >
                    إجراءات
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {filtered.map((period) => (
                  <tr
                    key={period.id}
                    className="group transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                  >
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-mono text-warm-mono-md">
                      <bdi dir="ltr">{period.periodNumber}</bdi>
                    </td>
                    <td
                      className="max-w-[200px] truncate px-gutter-md py-gutter-md font-warm-label text-warm-label-md"
                      title={period.name}
                    >
                      {period.name}
                    </td>
                    <td className="hidden whitespace-nowrap px-gutter-md py-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant md:table-cell dark:text-dark-on-surface-variant">
                      {GRANULARITY_LABELS[period.granularity] ?? period.granularity}
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-body text-warm-body-sm">
                      {formatDate(period.startDate)}
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md font-warm-body text-warm-body-sm">
                      {formatDate(period.endDate)}
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                      <StatusBadge status={period.status} className={PERIOD_STATUS_PILL[period.status]} />
                    </td>
                    <td
                      className="hidden max-w-[160px] truncate px-gutter-md py-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant lg:table-cell dark:text-dark-on-surface-variant"
                      title={period.closedBy ?? '-'}
                    >
                      {period.closedBy ?? '-'}
                    </td>
                    <td className="sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-md group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container">
                      <div className="flex flex-wrap items-center gap-1">
                        {period.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => setCloseId(period.id)}
                            disabled={loading || !canPostPeriod}
                            title={canPostPeriod ? undefined : periodWriteNotice}
                            className={`${rowActionBase} text-light-primary hover:bg-light-primary/10 dark:text-dark-primary dark:hover:bg-dark-primary/15`}
                          >
                            إغلاق
                          </button>
                        )}
                        {period.status === 'closed' && (
                          <button
                            type="button"
                            onClick={() => setLockId(period.id)}
                            disabled={loading || !canPostPeriod}
                            title={canPostPeriod ? undefined : periodWriteNotice}
                            className={`${rowActionBase} text-light-warning hover:bg-light-warning-container/40 dark:text-dark-warning dark:hover:bg-dark-warning-container/40`}
                          >
                            قفل
                          </button>
                        )}
                        {period.closingEntryId && (
                          <Link
                            to={`/accounting/journal-entries/${period.closingEntryId}`}
                            className={`${rowActionBase} text-light-primary hover:bg-light-primary/10 dark:text-dark-primary dark:hover:bg-dark-primary/15`}
                          >
                            قيد الإغلاق
                          </Link>
                        )}
                        {period.status === 'locked' && !period.closingEntryId && (
                          <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            —
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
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
          <div className="flex flex-col gap-gutter-md">
            <TextField
              label="اسم الفترة"
              error={form.formState.errors.name?.message}
              {...form.register('name', { required: 'اسم الفترة مطلوب' })}
              placeholder="مثال: يناير 2026"
            />
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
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
            </div>
            <SelectField
              label="النوع (يملأ التواريخ تلقائياً)"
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
          </div>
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
          <div className="flex flex-col gap-2 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صافي الدخل (الربح / الخسارة):
              </span>
              {closeIncomeLoading ? (
                <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  جاري الحساب...
                </span>
              ) : (
                <span
                  className={`font-warm-mono text-warm-title-sm tabular-nums ${
                    closeNetIncome < 0
                      ? 'text-light-error dark:text-dark-error'
                      : 'text-light-success dark:text-dark-success'
                  }`}
                  dir="ltr"
                >
                  {closeNetIncome > 0 ? '+' : closeNetIncome < 0 ? '−' : ''}
                  {fmtNum(Math.abs(closeNetIncome))}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                حساب الأرباح المبقاة:
              </span>
              <span className="font-warm-mono text-warm-mono-sm">
                <bdi>{retainedLabel}</bdi>
              </span>
            </div>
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
      >
        <div className="flex items-start gap-2 rounded-warm border border-light-warning/40 bg-light-warning-container/60 p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/60 dark:text-dark-on-warning-container">
          <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
          <span>بعد القفل النهائي لن يُسمح بترحيل أو تعديل أي قيود محاسبية ضمن هذا النطاق الزمني.</span>
        </div>
      </ConfirmDialog>
    </div>
  );
}
