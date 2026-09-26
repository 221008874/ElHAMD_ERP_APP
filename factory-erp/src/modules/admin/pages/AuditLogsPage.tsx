import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { AuditService } from '../../../services/AuditService';
import { useToast } from '../../../components/feedback/toast/Toast';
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
  const { data: userList } = useUserList({ pageSize: 200 });

  const userOptions = useMemo(
    () => (userList?.data ?? []).map((u) => userOption(u)),
    [userList]
  );

  const selectedUserEmail = useMemo(
    () => (userList?.data ?? []).find((u) => u.id === userFilter)?.email,
    [userList, userFilter],
  );

  const { data, isLoading, isFetching, refetch } = useQuery({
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

  const resetPaging = useCallback(() => {
    setPage(0);
    setCursors([]);
  }, []);

  const handleRefetch = useCallback(() => {
    resetPaging();
    refetch();
    toast({ type: 'info', title: t('settings.loading') });
  }, [refetch, resetPaging, toast, t]);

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
    { label: 'معرّف السجل', value: detailsLog.resourceId || '—' },
    { label: 'المستخدم', value: detailsLog.userEmail || '—' },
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
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <SelectField
          value={userFilter}
          onChange={(e) => { setUserFilter(e.target.value); resetPaging(); }}
          options={userOptions}
          placeholder={t('settings.auditLogs.filterByUser')}
          className="w-64"
        />
        <input
          type="text"
          placeholder={t('settings.auditLogs.filterByResource')}
          value={resourceFilter}
          onChange={(e) => { setResourceFilter(e.target.value); resetPaging(); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <SelectField
          value={actionFilter}
          onChange={(e) => { setActionFilter(e.target.value); resetPaging(); }}
          options={actionOptions}
          placeholder={t('settings.auditLogs.filterByAction')}
          className="rounded-md border bg-background px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <input
          type="date"
          aria-label="من تاريخ"
          title="من تاريخ"
          value={fromDate}
          onChange={(e) => { setFromDate(e.target.value); resetPaging(); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <input
          type="date"
          aria-label="إلى تاريخ"
          title="إلى تاريخ"
          value={toDate}
          onChange={(e) => { setToDate(e.target.value); resetPaging(); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button
          type="button"
          onClick={handleRefetch}
          className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-accent"
        >
          {t('settings.auditLogs.refresh')}
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : logs.length === 0 ? (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          {t('settings.auditLogs.noLogs')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-start text-muted-foreground">
                <th className="px-4 py-2 font-medium">{t('settings.auditLogs.action')}</th>
                <th className="px-4 py-2 font-medium">{t('settings.auditLogs.resource')}</th>
                <th className="px-4 py-2 font-medium">معرّف السجل</th>
                <th className="px-4 py-2 font-medium">{t('settings.auditLogs.user')}</th>
                <th className="px-4 py-2 font-medium">{t('settings.auditLogs.timestamp')}</th>
                <th className="px-4 py-2 font-medium">التفاصيل</th>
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
                  <td className="px-4 py-2 text-muted-foreground">{log.resource}</td>
                  <td className="px-4 py-2 text-muted-foreground">
                    <span title={log.resourceId}>{log.resourceId || '—'}</span>
                  </td>
                  <td className="px-4 py-2">{log.userEmail}</td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {formatLogDate(log)}
                  </td>
                  <td className="px-4 py-2">
                    <button
                      type="button"
                      onClick={() => setDetailsLog(log)}
                      className="text-sm font-medium text-primary hover:underline"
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

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>
          {logs.length === 0
            ? '—'
            : `${(page * PAGE_SIZE) + 1}–${(page * PAGE_SIZE) + logs.length} من ${totalCount}`}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => goToPage(page - 1)}
            disabled={page === 0 || isFetching}
            className="rounded-md border bg-background px-3 py-1.5 font-medium shadow-sm hover:bg-accent disabled:opacity-50"
          >
            السابق
          </button>
          <button
            type="button"
            onClick={() => goToPage(page + 1)}
            disabled={!data?.hasMore || isFetching}
            className="rounded-md border bg-background px-3 py-1.5 font-medium shadow-sm hover:bg-accent disabled:opacity-50"
          >
            التالي
          </button>
        </div>
      </div>

      <DetailsDrawer
        open={!!detailsLog}
        onOpenChange={() => setDetailsLog(null)}
        title="تفاصيل سجل التدقيق"
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
