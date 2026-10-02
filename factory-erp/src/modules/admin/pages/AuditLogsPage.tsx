import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { AuditService } from '../../../services/AuditService';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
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

const ACTION_COLORS: Record<string, string> = {
  create: 'bg-blue-500',
  update: 'bg-amber-500',
  delete: 'bg-red-500',
  APPROVED: 'bg-emerald-500',
  REJECTED: 'bg-red-500',
  COMPLETED: 'bg-purple-500',
  STARTED: 'bg-cyan-500',
  GOODS_RECEIPT_CREATED: 'bg-teal-500',
};

const getActionBadgeClass = (action: string) => {
  return 'inline-block rounded-full px-2 py-0.5 text-xs font-medium text-white ' + (ACTION_COLORS[action] ?? 'bg-gray-500');
};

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
 * whole row below `sm` instead of squeezing five of them into 272px.
 */
const filterControl =
  'h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:w-44';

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
  // picker states the reason — the same treatment RolesPage gives the same read.
  const canReadUsers = hasPermission('users:read');
  const { data: userList, isError: userListFailed } = useUserList({
    pageSize: 200,
    enabled: canReadUsers,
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
  // `logs` is `[]` and the page used to render "لا توجد سجلات تدقيق" — a false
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
    ...primaryDiff.map((r) => ({ label: r.label, value: `${r.before} → ${r.after}` })),
    ...relatedDiffs.flatMap((g) =>
      g.rows.map((r) => ({ label: `فاتورة ${g.resourceId} · ${r.label}`, value: `${r.before} → ${r.after}` })),
    ),
    ...extraEntries,
  ] : [];

  if (!canRead) {
    return (
      <EntityPageLayout title={t('settings.auditLogs.title')} description={t('settings.auditLogs.description')}>
        <div className="rounded-md bg-destructive/15 p-4 text-sm text-destructive">
          {t('settings.auditLogs.noPermission')}
        </div>
      </EntityPageLayout>
    );
  }

  return (
    <EntityPageLayout title={t('settings.auditLogs.title')} description={t('settings.auditLogs.description')}>
      <div className="flex flex-wrap items-center gap-3">
        {/* C22: `className` now lands on the SelectField CONTAINER, so the
            native-input classes that used to sit here must move to
            `triggerClassName` — otherwise the button gets a second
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
          className="w-full sm:w-44"
          triggerClassName={filterControl}
          disabled={!userListKnown}
        />
        <input
          type="text"
          placeholder={t('settings.auditLogs.filterByResource')}
          aria-label={t('settings.auditLogs.filterByResource')}
          title={t('settings.auditLogs.filterByResource')}
          value={resourceFilter}
          onChange={(e) => { setResourceFilter(e.target.value); resetPaging(); }}
          className={filterControl}
        />
        <SelectField
          value={actionFilter}
          onChange={(e) => { setActionFilter(e.target.value); resetPaging(); }}
          options={actionOptions}
          placeholder={t('settings.auditLogs.filterByAction')}
          ariaLabel={t('settings.auditLogs.filterByAction')}
          className="w-full sm:w-44"
          triggerClassName={filterControl}
        />
        <input
          type="date"
          aria-label="من تاريخ"
          title="من تاريخ"
          value={fromDate}
          onChange={(e) => { setFromDate(e.target.value); resetPaging(); }}
          className={filterControl}
        />
        <input
          type="date"
          aria-label="إلى تاريخ"
          title="إلى تاريخ"
          value={toDate}
          onChange={(e) => { setToDate(e.target.value); resetPaging(); }}
          className={filterControl}
        />
        <button
          type="button"
          onClick={handleRefetch}
          className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-md border border-input bg-background px-4 text-sm font-medium shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('settings.auditLogs.refresh')}
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : loadFailed ? (
        // Must precede the empty state: on rejection `logs` is `[]`, and
        // "لا توجد سجلات تدقيق" is the one answer an auditor must never see in
        // place of "I could not load the log".
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-8 text-center text-sm">
          <p className="font-medium text-destructive">تعذّر تحميل سجلات التدقيق</p>
          <p className="mt-1 text-muted-foreground">{toUserMessage(error, { context: 'auditLogs' })}</p>
          <p className="mt-1 text-muted-foreground">
            لم يُعرض أي سجل. هذا يعني أن التحميل فشل، لا أنه لا توجد عمليات مسجّلة.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            className="mt-4 rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50"
          >
            {isFetching ? 'جارٍ إعادة المحاولة…' : 'حاول مرة أخرى'}
          </button>
        </div>
      ) : logs.length === 0 ? (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          {t('settings.auditLogs.noLogs')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          {/* `min-w-[760px]`: with only `w-full` the browser COMPRESSES the
              columns to fit the viewport instead of engaging the horizontal
              scroller, so at 320px a 6-column table gives ~45px per column and
              every id wraps. The minimum is what makes the wrapper scroll. */}
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              {/* D3: `whitespace-nowrap` so Arabic headers stay one line and the
                  header band keeps the same height as the rows beneath it. */}
              <tr className="border-b text-start text-muted-foreground">
                <th className="whitespace-nowrap px-4 py-2 font-medium">{t('settings.auditLogs.action')}</th>
                <th className="whitespace-nowrap px-4 py-2 font-medium">{t('settings.auditLogs.resource')}</th>
                <th className="whitespace-nowrap px-4 py-2 font-medium">معرّف السجل</th>
                <th className="whitespace-nowrap px-4 py-2 font-medium">{t('settings.auditLogs.user')}</th>
                <th className="whitespace-nowrap px-4 py-2 font-medium">{t('settings.auditLogs.timestamp')}</th>
                <th className="whitespace-nowrap px-4 py-2 font-medium">التفاصيل</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2">
                    <span className={getActionBadgeClass(log.action)}>
                      {ACTION_LABELS[log.action] ?? log.action}
                    </span>
                  </td>
                  {/* C14: a Latin module code (`purchase_orders`) was rendered
                      verbatim inside an Arabic cell. The human-readable value is
                      only available in the details drawer, so the cell shows an
                      em dash and keeps the raw code recoverable in `title`. */}
                  <td className="px-4 py-2 text-muted-foreground">
                    <span title={log.resource}>—</span>
                  </td>
                  {/* C13/E7: the resource id is a 20-character Firestore id. The
                      cell had a `title` but NO `truncate`/`max-w`, so it GREW to
                      fit the id instead of ellipsising and the tooltip never had
                      to appear. `block max-w-[160px] truncate` is what makes the
                      truncation (and therefore the tooltip) real. */}
                  <td className="px-4 py-2 text-muted-foreground">
                    <span dir="ltr" title={log.resourceId} className="block max-w-[160px] truncate font-mono">
                      {log.resourceId || '—'}
                    </span>
                  </td>
                  {/* C13: the worst bidi case in the module — an email address
                      rendered with the default cell renderer in an RTL row. */}
                  <td className="px-4 py-2">
                    <span dir="ltr" title={log.userEmail} className="block max-w-[160px] truncate">
                      {log.userEmail || '—'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">
                    {formatLogDate(log)}
                  </td>
                  <td className="px-4 py-2">
                    <button
                      type="button"
                      onClick={() => setDetailsLog(log)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
                    >
                      عرض
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Paging over a dataset that failed to load is meaningless — the
          "next page" button would page through an empty result set. */}
      {!loadFailed && (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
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
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => goToPage(page - 1)}
            disabled={page === 0 || isFetching}
            className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-md border bg-background px-3 font-medium shadow-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            السابق
          </button>
          <button
            type="button"
            onClick={() => goToPage(page + 1)}
            disabled={!data?.hasMore || isFetching}
            className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-md border bg-background px-3 font-medium shadow-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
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
    </EntityPageLayout>
  );
}
