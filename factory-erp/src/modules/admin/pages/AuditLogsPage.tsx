import { useState, useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { AuditService } from '../../../services/AuditService';
import { useToast } from '../../../components/feedback/toast/Toast';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { useTranslation } from '../../../i18n';

import { SelectField } from '../../../components/forms/SelectField';
import { userOption } from '../../../lib/selectLabels';
import { matchAuditUserFilter } from '../../../lib/auditUserFilter';
import { useUserList } from '../../../hooks/useUsers';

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

export default function AuditLogsPage() {
  const { t } = useTranslation();
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const [actionFilter, setActionFilter] = useState('');
  const [userFilter, setUserFilter] = useState('');
  const [resourceFilter, setResourceFilter] = useState('');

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

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['audit-logs', actionFilter, userFilter, resourceFilter, selectedUserEmail],
    queryFn: async () => {
      if (!canRead) return [];
      const logs = await AuditService.getRecent(200);
      return logs.filter((log) => {
        if (actionFilter && log.action !== actionFilter) return false;
        if (!matchAuditUserFilter(log, userFilter, userList?.data ?? [])) return false;
        if (resourceFilter && !log.resource.toLowerCase().includes(resourceFilter.toLowerCase())) return false;
        return true;
      });
    },
    enabled: canRead,
    staleTime: 10 * 1000,
  });

  const handleRefetch = useCallback(() => {
    refetch();
    toast({ type: 'info', title: t('settings.loading') });
  }, [refetch, toast, t]);

  const actionOptions = useMemo(
    () => [...new Set(data?.map((log) => log.action) ?? [])].map((a) => ({ value: a, label: ACTION_LABELS[a] ?? a })),
    [data]
  );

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
          onChange={(e) => setUserFilter(e.target.value)}
          options={userOptions}
          placeholder={t('settings.auditLogs.filterByUser')}
          className="w-64"
        />
        <input
          type="text"
          placeholder={t('settings.auditLogs.filterByResource')}
          value={resourceFilter}
          onChange={(e) => setResourceFilter(e.target.value)}
          className="rounded-md border bg-background px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <SelectField
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          options={actionOptions}
          placeholder={t('settings.auditLogs.filterByAction')}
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
      ) : !data || data.length === 0 ? (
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
                <th className="px-4 py-2 font-medium">{t('settings.auditLogs.user')}</th>
                <th className="px-4 py-2 font-medium">{t('settings.auditLogs.timestamp')}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((log) => (
                <tr key={log.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2">
                    <span className={getActionBadgeClass(log.action)}>
                      {ACTION_LABELS[log.action] ?? log.action}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{log.resource}</td>
                  <td className="px-4 py-2">{log.userEmail}</td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {log.timestamp instanceof Date
                      ? log.timestamp.toLocaleString('ar-EG')
                      : new Date(log.timestamp as unknown as number).toLocaleString('ar-EG')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </EntityPageLayout>
  );
}