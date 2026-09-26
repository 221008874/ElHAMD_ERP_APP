import { useCallback } from 'react';
import { useNotifications } from '../hooks/useNotifications';
import { useToast } from '../../../components/feedback/toast/Toast';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { useTranslation } from '../../../i18n';
import type { Notification } from '../../../types/firebase/notifications';

const typeColors: Record<Notification['type'], string> = {
  info: 'bg-blue-500',
  warning: 'bg-amber-500',
  success: 'bg-emerald-500',
  error: 'bg-red-500',
};

export default function NotificationsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const {
    notifications,
    unreadCount,
    isLoading,
    isFetching,
    error,
    page,
    pageSize,
    pageCount,
    goToPage,
    changePageSize,
    markAsRead,
    markAllAsRead,
    isMarkingRead,
    isMarkingAllRead,
  } = useNotifications();

  const handleMarkAsRead = useCallback(async (id: string) => {
    try {
      await markAsRead(id);
      toast({ type: 'success', title: t('settings.notifications.markAsRead') });
    } catch {
      toast({ type: 'error', title: t('settings.notifications.error') });
    }
  }, [markAsRead, toast, t]);

  const handleMarkAllAsRead = useCallback(async () => {
    try {
      const result = await markAllAsRead();
      if (result.failedCount > 0) {
        toast({
          type: 'error',
          title: `${result.markedCount}/${result.unreadScanned} — ${t('settings.notifications.error')}`,
        });
      } else {
        toast({ type: 'success', title: t('settings.notifications.markAllRead') });
      }
    } catch {
      toast({ type: 'error', title: t('settings.notifications.error') });
    }
  }, [markAllAsRead, toast, t]);

  return (
    <EntityPageLayout title={t('settings.notifications.title')} description={`${unreadCount} ${t('settings.notifications.unread')}`}>
      <div className="flex items-center gap-3 mb-6">
        <button
          type="button"
          onClick={handleMarkAllAsRead}
          disabled={isMarkingAllRead || unreadCount === 0}
          className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
        >
          {isMarkingAllRead ? t('settings.loading') : t('settings.notifications.markAllRead')}
        </button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : error ? (
        <p className="py-8 text-center text-sm text-destructive">
          {t('settings.notifications.error')}: {error.message}
        </p>
      ) : notifications.length === 0 ? (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          {t('settings.notifications.noNotifications')}
        </div>
      ) : (
        <div className={isFetching ? 'space-y-3 opacity-60' : 'space-y-3'}>
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`rounded-lg border p-4 transition-colors ${n.isRead ? 'bg-background' : 'bg-muted/30'}`}
            >
              <div className="flex items-start gap-3">
                <div className={`mt-1 h-2 w-2 rounded-full ${typeColors[n.type]}`} />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{n.title}</span>
                    {!n.isRead && (
                      <span className="inline-block rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                        {t('settings.notifications.unread')}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{n.message}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {n.createdAt?.toDate?.()?.toLocaleString('ar-EG') ?? '—'}
                  </p>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleMarkAsRead(n.id)}
                      disabled={isMarkingRead || n.isRead}
                      className="text-sm font-medium text-primary hover:underline disabled:opacity-50"
                    >
                      {t('settings.notifications.markAsRead')}
                    </button>
                    {n.link && (
                      <a href={n.link} className="text-sm font-medium text-primary hover:underline">
                        {t('settings.notifications.viewDetails')}
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={goToPage}
        onPageSizeChange={changePageSize}
      />
    </EntityPageLayout>
  );
}
