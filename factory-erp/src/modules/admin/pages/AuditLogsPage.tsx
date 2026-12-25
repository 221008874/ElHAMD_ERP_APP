import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { AuditService } from '../../../services/AuditService';
import { useToast } from '../../../components/feedback/toast/Toast';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import type { AuditLog } from '../../../types/firebase/audit_logs';
import { useTranslation } from '../../../i18n';

import { SelectField } from '../../../components/forms/SelectField';
import { userOption } from '../../../lib/selectLabels';
import {
  diffFieldMaps,
  extractRelatedDiffs,
  remainingDetailEntries,
} from '../../../lib/auditDiff';
import { useUserList } from '../../../hooks/useUsers';
import { toUserMessage } from '../../../lib/errorMessages';

const PAGE_SIZE = 50;

const ACTION_LABELS: Record<string, string> = {
  create: '\u0625\u0646\u0634\u0627\u0621',
  update: '\u062A\u0639\u062F\u064A\u0644',
  delete: '\u062D\u0630\u0641',
  APPROVED: '\u0645\u0648\u0627\u0641\u0642',
  REJECTED: '\u0631\u0641\u0636',
  COMPLETED: '\u0625\u0643\u0645\u0627\u0644',
  STARTED: '\u0628\u062F\u0621',
  GOODS_RECEIPT_CREATED: '\u0625\u0646\u0634\u0627\u0621 \u0627\u0633\u062A\u0644\u0627\u0645',
};

/**
 * Warm status tones. The action's Arabic label is always rendered inside the
 * pill, so the tone is decoration - status is never conveyed by colour alone.
 */
const ACTION_TONES: Record<string, string> = {
  create: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  update: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  delete: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  APPROVED: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  REJECTED: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  COMPLETED: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  STARTED: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  GOODS_RECEIPT_CREATED: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
};

const getActionBadgeClass = (action: string) =>
  'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm '
  + (ACTION_TONES[action] ?? 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant');

// Display-only: AuditService keeps the stored Firestore Timestamp (see
// AuditService.queryPage), but be tolerant of Date/number shapes too.
const logDate = (log: AuditLog): Date | null => {
  const ts = log.timestamp as unknown;
  if (ts instanceof Date) return ts;
  if (typeof ts === 'number') return new Date(ts);
  if (ts && typeof (ts as { toDate?: unknown }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate();
  }
  return null;
};

const formatLogDate = (log: AuditLog): string =>
  logDate(log)?.toLocaleString('ar-EG') ?? '—';

const startOfDay = (value: string): Date | undefined =>
  value ? new Date(`${value}T00:00:00`) : undefined;

const endOfDay = (value: string): Date | undefined =>
  value ? new Date(`${value}T23:59:59`) : undefined;

/**
 * One filter-control class for the WHOLE bar.
 *
 * The bar mixed four different control heights in one row: two text inputs and
 * two `type="date"` inputs sized themselves to the browser default (≈34px and
 * ≈170px wide), while the picker sat at the `SelectField` height and the
 * refresh button at yet another. `h-10` matches the shared form-control height
 * everywhere else in the app, and `w-full sm:w-44` lets each control take a
 * whole row below `sm` instead of squeezing five of them into 272px. The warm
 * palette is applied on top; the height/width contract is unchanged.
 */
const filterControl =
  'h-10 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-body text-warm-body-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary sm:w-44 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary';

const refreshButton =
  'inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

const pagerButton =
  'inline-flex h-10 items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

const headCell =
  'whitespace-nowrap px-gutter-md py-gutter-md text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant';

/**
 * Before → after value pair for the details drawer.
 *
 * The drawer field list only carries a label + a ReactNode value, so the
 * mockup's diff treatment is expressed here: the previous value on an error
 * container with a strikethrough, an arrow, and the new value on a success
 * container. The arrow is decorative (the strikethrough and the two distinct
 * containers already convey the direction), so it is hidden from AT.
 */
const diffValue = (before: string, after: string) => (
  <span className="flex flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-md">
    <span className="rounded-warm-sm bg-light-error-container px-2 py-0.5 text-light-on-error-container line-through dark:bg-dark-error-container dark:text-dark-on-error-container">
      {before || '—'}
    </span>
    <span aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">←</span>
    <span className="rounded-warm-sm bg-light-success-container px-2 py-0.5 text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container">
      {after || '—'}
    </span>
  </span>
);

export default function AuditLogsPage() {
  const { t } = useTranslation();
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const [actionFilter, setActionFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [resourceFilter, setResourceFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<unknown[]>([]);
  const [detailsLog, setDetailsLog] = useState<AuditLog | null>(null);

  const canRead = hasPermission('audit:read');
  // `firestore.rules` gates the `users` collection on `users:read`, so an
  // `audit:read`-only account (which this route admits) used to fire a
  // guaranteed-to-be-refused 200-document read on every load and then render an
  // empty user picker, indistinguishable from "no users exist". Gated, and the
  // picker states the reason - the same treatment RolesPage gives the same read.
  const canReadUsers = hasPermission('users:read');
  // `includeInactive`: audit entries are historical, so an actor who has since
  // been deactivated is still a valid filter - dropping them made their entries
  // unreachable by name. Soft-deleted accounts stay excluded.
  const { data: userList, isError: userListFailed } = useUserList({
    pageSize: 200,
    enabled: canReadUsers,
    includeInactive: true,
  });
  // Unknown, not zero: the list is only meaningful when the caller may read
  // users AND the query actually succeeded.
  const userListKnown = canReadUsers && !userListFailed && userList !== undefined;

  const userOptions = useMemo(
    () => (userList?.data ?? []).map((u) => userOption(u)),
    [userList]
  );

  const selectedUserEmail = useMemo(
    () => (userList?.data ?? []).find((u) => u.id === userFilter)?.email,
    [userList, userFilter],
  );

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['audit-logs', actionFilter, userFilter, resourceFilter, selectedUserEmail, fromDate, toDate, page],
    queryFn: async () => {
      if (!canRead) return { logs: [] as AuditLog[], totalCount: 0, hasMore: false, lastCursor: undefined };
      return AuditService.queryPage({
        pageSize: PAGE_SIZE,
        cursor: cursors[page],
        action: actionFilter || undefined,
        userId: userFilter || undefined,
        resourcePrefix: resourceFilter.trim() || undefined,
        from: startOfDay(fromDate),
        to: endOfDay(toDate),
      });
    },
    enabled: canRead,
    staleTime: 10 * 1000,
  });

  const logs = useMemo(() => data?.logs ?? [], [data]);
  const totalCount = data?.totalCount ?? 0;

  // A FAILED read is not an empty result. `data` is undefined on rejection, so
  // `logs` is `[]` and the page used to render "لا توجد سجلات تدقيق" - a false
  // negative on a compliance surface, telling an auditor there is no activity
  // when in fact the activity could not be loaded. The error branch below is
  // checked FIRST for that reason.
  const loadFailed = !!error && !isLoading;

  const resetPaging = useCallback(() => {
    setPage(0);
    setCursors([]);
  }, []);

  // Reports what the refresh ACTUALLY did. The previous toast said "loading"
  // and then nothing: an info toast that never resolves, on a compliance page
  // whose operator has no other signal about whether their refresh worked.
  const handleRefetch = useCallback(async () => {
    resetPaging();
    const result = await refetch();
    if (result.isError) {
      toast({
        type: 'error',
        title: 'تعذّر تحديث سجلات التدقيق',
        description: toUserMessage(result.error, { context: 'auditLogsRefetch' }),
      });
      return;
    }
    toast({ type: 'success', title: 'تم تحديث سجلات التدقيق' });
  }, [refetch, resetPaging, toast]);

  // Cursors are recorded when the operator navigates, not in an effect: the
  // cursor of the page just loaded is exactly the cursor the next page needs.
  const goToPage = (next: number) => {
    if (next < 0) return;
    setCursors((prev) => {
      const carried = prev.slice(0, page + 1);
      if (data?.lastCursor) carried[page + 1] = data.lastCursor;
      return carried;
    });
    setPage(next);
  };

  // The action list is no longer derived from the loaded window (a filtered page
  // would only offer the action it is already filtered to), so it is the known
  // action vocabulary plus anything the current page happens to show.
  const actionOptions = useMemo(() => {
    const keys = new Set([...Object.keys(ACTION_LABELS), ...logs.map((log) => log.action)]);
    return [...keys].map((a) => ({ value: a, label: ACTION_LABELS[a] ?? a }));
  }, [logs]);

  // Display-only drawer: identity + human-readable before→after field diff
  // (G10) + remaining stored details entries. Old entries predate before/after
  // and render exactly as before (diff helpers yield no rows, every stored
  // entry falls through to the flat list).
  const primaryDiff = detailsLog ? diffFieldMaps(detailsLog.details?.before, detailsLog.details?.after) : [];
  const relatedDiffs = detailsLog ? extractRelatedDiffs(detailsLog.details) : [];
  const coveredKeys = new Set(primaryDiff.map((r) => r.key));
  const extraEntries = detailsLog ? remainingDetailEntries(detailsLog.details, coveredKeys) : [];
  const detailsFields: DetailField[] = detailsLog ? [
    { label: 'الإجراء', value: ACTION_LABELS[detailsLog.action] ?? detailsLog.action },
    { label: 'المورد', value: detailsLog.resource },
    { label: 'معرّف السجل', value: <span dir="ltr" className="break-all">{detailsLog.resourceId || '—'}</span> },
    { label: 'المستخدم', value: <span dir="ltr" className="break-all">{detailsLog.userEmail || '—'}</span> },
    { label: 'الوقت', value: formatLogDate(detailsLog) },
    { label: 'عنوان IP', value: detailsLog.ipAddress || '—' },
    ...primaryDiff.map((r) => ({ label: r.label, value: diffValue(r.before, r.after) })),
    ...relatedDiffs.flatMap((g) =>
      g.rows.map((r) => ({ label: `فاتورة ${g.resourceId} · ${r.label}`, value: diffValue(r.before, r.after) })),
    ),
    ...extraEntries,
  ] : [];

  if (!canRead) {
    return (
      <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg">{t('settings.auditLogs.title')}</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t('settings.auditLogs.description')}
          </p>
        </div>
        <div role="alert" className="rounded-warm-md border border-light-error/40 bg-light-error-container/40 p-gutter-lg font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/30 dark:text-dark-on-error-container">
          {t('settings.auditLogs.noPermission')}
        </div>
      </div>
    );
  }

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <div className="min-w-0">
        <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
          {t('settings.auditLogs.title')}
        </h1>
        <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
          تتبع جميع التغييرات والعمليات الحساسة عبر وحدات النظام مع مقارنة القيم قبل وبعد التعديل
        </p>
      </div>

      {/* Filter bar */}
      <section
        aria-label="تصفية سجل التدقيق"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">المستخدم</span>
          {/* C22: `className` now lands on the SelectField CONTAINER, so the
              native-input classes that used to sit here must move to
              `triggerClassName` - otherwise the button gets a second
              border/padding while the wrapper is styled as if it were one.
              F5: both pickers also get an explicit `ariaLabel`; without one the
              control is named only by its placeholder, which the selection
              REPLACES, so it silently loses its accessible name. */}
          <SelectField
            value={userFilter}
            onChange={(e) => { setUserFilter(e.target.value); resetPaging(); }}
            options={userOptions}
            // An empty picker is indistinguishable from "no users exist", so a
            // caller who cannot read users is told that instead.
            placeholder={userListKnown ? t('settings.auditLogs.filterByUser') : 'يتطلب صلاحية عرض المستخدمين (users:read)'}
            ariaLabel={t('settings.auditLogs.filterByUser')}
            className="w-full"
            triggerClassName={filterControl}
            disabled={!userListKnown}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="audit-resource-filter" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
            المصدر
          </label>
          <input
            id="audit-resource-filter"
            type="text"
            placeholder={t('settings.auditLogs.filterByResource')}
            aria-label={t('settings.auditLogs.filterByResource')}
            title={t('settings.auditLogs.filterByResource')}
            value={resourceFilter}
            onChange={(e) => { setResourceFilter(e.target.value); resetPaging(); }}
            className={filterControl}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">الإجراء</span>
          <SelectField
            value={actionFilter}
            onChange={(e) => { setActionFilter(e.target.value); resetPaging(); }}
            options={actionOptions}
            placeholder={t('settings.auditLogs.filterByAction')}
            ariaLabel={t('settings.auditLogs.filterByAction')}
            className="w-full"
            triggerClassName={filterControl}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="audit-from-date" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
            من تاريخ
          </label>
          <input
            id="audit-from-date"
            type="date"
            aria-label="من تاريخ"
            title="من تاريخ"
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); resetPaging(); }}
            className={filterControl}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="audit-to-date" className="font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">
            إلى تاريخ
          </label>
          <input
            id="audit-to-date"
            type="date"
            aria-label="إلى تاريخ"
            title="إلى تاريخ"
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); resetPaging(); }}
            className={filterControl}
          />
        </div>
        <button type="button" onClick={handleRefetch} className={refreshButton}>
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
            <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
            <path d="M8 16H3v5" />
          </svg>
          {t('settings.auditLogs.refresh')}
        </button>
      </section>

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل سجلات التدقيق"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </div>
      ) : loadFailed ? (
        // Must precede the empty state: on rejection `logs` is `[]`, and
        // "لا توجد سجلات تدقيق" is the one answer an auditor must never see in
        // place of "I could not load the log".
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/40 p-gutter-lg dark:border-dark-error/40 dark:bg-dark-error-container/25"
        >
          <div className="flex items-start gap-gutter-sm">
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-light-error dark:text-dark-error">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="font-warm-headline text-warm-title-md text-light-on-error-container dark:text-dark-on-error-container">
                تعذّر تحميل سجلات التدقيق
              </h2>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(error, { context: 'auditLogs' })}
              </p>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يُعرض أي سجل. هذا يعني أن التحميل فشل، لا أنه لا توجد عمليات مسجّلة.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-error dark:text-dark-on-error dark:hover:bg-dark-error/90 dark:focus-visible:ring-dark-error"
          >
            {isFetching ? 'جارٍ إعادة المحاولة…' : 'حاول مرة أخرى'}
          </button>
        </div>
      ) : logs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M12 7v5l4 2" />
          </svg>
          <div className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
            {t('settings.auditLogs.noLogs')}
          </div>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            جرّب توسيع نطاق التاريخ أو إزالة أحد فلاتر المصدر والإجراء.
          </p>
        </div>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="overflow-x-auto">
            {/* `min-w-[760px]`: with only `w-full` the browser COMPRESSES the
                columns to fit the viewport instead of engaging the horizontal
                scroller, so at 320px a 6-column table gives ~45px per column and
                every id wraps. The minimum is what makes the wrapper scroll. */}
            <table className="w-full min-w-[760px] border-collapse text-start">
              <caption className="sr-only">سجلات التدقيق</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {/* D3: `whitespace-nowrap` so Arabic headers stay one line and the
                    header band keeps the same height as the rows beneath it. */}
                <tr>
                  <th scope="col" className={headCell}>{t('settings.auditLogs.action')}</th>
                  <th scope="col" className={headCell}>{t('settings.auditLogs.resource')}</th>
                  <th scope="col" className={headCell}>معرّف السجل</th>
                  <th scope="col" className={headCell}>{t('settings.auditLogs.user')}</th>
                  <th scope="col" className={headCell}>{t('settings.auditLogs.timestamp')}</th>
                  <th scope="col" className={headCell}>التفاصيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {logs.map((log) => (
                  <tr
                    key={log.id}
                    className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md">
                      <span className={getActionBadgeClass(log.action)}>
                        {ACTION_LABELS[log.action] ?? log.action}
                      </span>
                    </td>
                    {/* C14: a Latin module code (`purchase_orders`) was rendered
                        verbatim inside an Arabic cell. The human-readable value is
                        only available in the details drawer, so the cell shows an
                        em dash and keeps the raw code recoverable in `title`. */}
                    <td className="px-gutter-md py-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span title={log.resource}>—</span>
                    </td>
                    {/* C13/E7: the resource id is a 20-character Firestore id. The
                        cell had a `title` but NO `truncate`/`max-w`, so it GREW to
                        fit the id instead of ellipsising and the tooltip never had
                        to appear. `block max-w-[160px] truncate` is what makes the
                        truncation (and therefore the tooltip) real. */}
                    <td className="px-gutter-md py-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <span dir="ltr" title={log.resourceId} className="block max-w-[160px] truncate font-warm-mono">
                        {log.resourceId || '—'}
                      </span>
                    </td>
                    {/* C13: the worst bidi case in the module - an email address
                        rendered with the default cell renderer in an RTL row. */}
                    <td className="px-gutter-md py-gutter-md">
                      <span dir="ltr" title={log.userEmail} className="block max-w-[160px] truncate">
                        {log.userEmail || '—'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-gutter-md py-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {formatLogDate(log)}
                    </td>
                    <td className="px-gutter-md py-gutter-md">
                      <button
                        type="button"
                        onClick={() => setDetailsLog(log)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-primary dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                      >
                        عرض
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Paging over a dataset that failed to load is meaningless - the
          "next page" button would page through an empty result set. */}
      {!loadFailed && (
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
          <span>
            {logs.length === 0
              ? '—'
              : (
                <>
                  <bdi dir="ltr">{`${(page * PAGE_SIZE) + 1}–${(page * PAGE_SIZE) + logs.length}`}</bdi>
                  {` من ${totalCount}`}
                </>
              )}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => goToPage(page - 1)}
              disabled={page === 0 || isFetching}
              className={pagerButton}
            >
              السابق
            </button>
            <span
              aria-current="page"
              dir="ltr"
              className="inline-flex h-10 min-w-10 items-center justify-center rounded-warm bg-light-primary px-3 font-warm-mono text-warm-mono-md text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
            >
              {page + 1}
            </span>
            <button
              type="button"
              onClick={() => goToPage(page + 1)}
              disabled={!data?.hasMore || isFetching}
              className={pagerButton}
            >
              التالي
            </button>
          </div>
        </div>
      )}

      <DetailsDrawer
        open={!!detailsLog}
        onOpenChange={() => setDetailsLog(null)}
        title="تفاصيل سجل التدقيق"
        fields={detailsFields}
      />
    </div>
  );
}
