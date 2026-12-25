import { useCallback } from 'react';
import { Bell, CheckCheck, Inbox } from 'lucide-react';
import { useNotifications } from '../hooks/useNotifications';
import { useToast } from '../../../components/feedback/toast/Toast';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { useTranslation } from '../../../i18n';
import { arDateTime } from '../../../lib/arLocale';
import type { Notification } from '../../../types/firebase/notifications';
import { toUserMessage } from '../../../lib/errorMessages';

const typeColors: Record<Notification['type'], string> = {
  info: 'bg-light-info dark:bg-dark-info',
  warning: 'bg-light-warning dark:bg-dark-warning',
  success: 'bg-light-success dark:bg-dark-success',
  error: 'bg-light-error dark:bg-dark-error',
};

const outlineButtonCls =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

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
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header: title + unread badge + the "mark all read" primary action.
          The action sits in the header block (not as an orphaned first child of
          the content column) and stays outside the notification list. */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            {t('settings.notifications.title')}
          </h1>
          <span className="inline-flex items-center gap-1 rounded-full bg-light-primary-container px-3 py-1 font-warm-mono text-warm-mono-sm text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container">
            <bdi dir="ltr">{unreadCount}</bdi>
            <span>{t('settings.notifications.unread')}</span>
          </span>
        </div>
        <button
          type="button"
          onClick={handleMarkAllAsRead}
          disabled={isMarkingAllRead || unreadCount === 0}
          className={outlineButtonCls}
        >
          <CheckCheck className="h-[20px] w-[20px]" aria-hidden="true" />
          <span>{isMarkingAllRead ? t('settings.loading') : t('settings.notifications.markAllRead')}</span>
        </button>
      </header>

      {isLoading ? (
        <div className="flex items-center justify-center py-section" role="status" aria-label={t('settings.loading')}>
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary dark:border-t-transparent" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <Bell className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p>
            {/* `error.message` was the raw query rejection — English (or a
                Firestore code) under an Arabic label. Localised at the render. */}
            {`${t('settings.notifications.error')}: ${toUserMessage(error, { fallback: 'تعذّر تحميل الإشعارات.' })}`}
          </p>
        </div>
      ) : notifications.length === 0 ? (
        <div className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-low/60 p-section text-center text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low/50 dark:text-dark-on-surface-variant">
          <Inbox className="h-8 w-8" aria-hidden="true" />
          <p className="font-warm-body text-warm-body-md">{t('settings.notifications.noNotifications')}</p>
        </div>
      ) : (
        <section
          aria-label={t('settings.notifications.title')}
          className={`flex flex-col gap-gutter-md transition-opacity duration-200 ${isFetching ? 'opacity-60' : ''}`}
        >
          {notifications.map((n) => (
            <article
              key={n.id}
              className={`flex flex-wrap items-start justify-between gap-gutter-md rounded-warm-md border p-gutter-md ${
                n.isRead
                  ? 'border-light-outline-variant bg-light-surface-container-low/60 dark:border-dark-outline-variant dark:bg-dark-surface-container-low/50'
                  : 'border-light-primary/40 bg-light-surface-container-lowest dark:border-dark-primary/40 dark:bg-dark-surface-container-low'
              }`}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`h-3 w-3 shrink-0 rounded-full ${typeColors[n.type]}`}
                    aria-hidden="true"
                  />
                  <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                    {n.title}
                  </h2>
                  {!n.isRead && (
                    <span className="inline-block whitespace-nowrap rounded-full bg-light-primary-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container">
                      {t('settings.notifications.unread')}
                    </span>
                  )}
                </div>
                <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {n.message}
                </p>
                {/* The timestamp is formatted in ar-EG (Arabic-Indic digits, Arabic
                    day-period marker), so it is not forced to `dir="ltr"` the way
                    the mockup's ISO string is. `<bdi>` isolates the run instead. */}
                <bdi className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {arDateTime(n.createdAt)}
                </bdi>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleMarkAsRead(n.id)}
                  disabled={isMarkingRead || n.isRead}
                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                >
                  {t('settings.notifications.markAsRead')}
                </button>
                {n.link && (
                  <a
                    href={n.link}
                    className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary/10 px-gutter-md font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary/15 dark:text-dark-primary dark:hover:bg-dark-primary/20 dark:focus-visible:ring-dark-primary"
                  >
                    {t('settings.notifications.viewDetails')}
                  </a>
                )}
              </div>
            </article>
          ))}
        </section>
      )}

      {/* Server-side pager (bounded page reads, page-size selector and the
          first/prev/next/last controls all live in the shared control). */}
      <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md pb-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <PaginationControls
          pageIndex={page}
          pageCount={pageCount}
          totalItems={-1}
          pageSize={pageSize}
          onPageChange={goToPage}
          onPageSizeChange={changePageSize}
        />
      </div>
    </div>
  );
}
