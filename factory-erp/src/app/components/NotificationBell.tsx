'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import { notificationService, NOTIFICATION_BELL_LIMIT } from '../../services/NotificationService';
import { useTranslation } from '../../i18n';
import { useToast } from '../../components/feedback/toast/Toast';
import type { Notification } from '../../types/firebase/notifications';

const PANEL_ID = 'notification-bell-panel';

export function NotificationBell() {
  const { user, firebaseUser } = useAuthStore();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const uid = user?.firebaseUid ?? firebaseUser?.uid ?? null;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // These were four `catch { // silent }` blocks, which produced two real
  // dead-ends rather than being merely quiet:
  //   - a failed read left the badge at 0, which is indistinguishable from
  //     "you have no notifications";
  //   - `handleMarkAsRead` applied its state updates AFTER the await inside the
  //     try, so a failure left the row still unread with zero feedback — the
  //     user clicked, nothing happened, nothing was said.
  // `load()` calls BOTH `fetchUnread` and `fetchRecent`, so one failed poll used
  // to raise TWO toasts, and the 30s interval raised two more every half-minute
  // for as long as the account stayed broken. A permission or connectivity
  // failure is a persistent condition, not four events a minute, so this reports
  // once per episode: on the transition INTO failure, and again only after a
  // successful load has cleared it.
  const failureReportedRef = useRef(false);

  const reportLoadSuccess = useCallback(() => {
    failureReportedRef.current = false;
    setLoadFailed(false);
  }, []);

  const reportLoadFailure = useCallback(() => {
    setLoadFailed(true);
    if (failureReportedRef.current) return;
    failureReportedRef.current = true;
    toast({
      type: 'error',
      title: 'تعذّر تحميل الإشعارات',
      description: 'تحقق من الاتصال ثم أعد المحاولة.',
    });
  }, [toast]);

  const fetchUnread = useCallback(async () => {
    if (!uid) return;
    try {
      setUnreadCount(await notificationService.getUnreadCount(uid));
      reportLoadSuccess();
    } catch {
      reportLoadFailure();
    }
  }, [uid, reportLoadFailure, reportLoadSuccess]);

  const fetchRecent = useCallback(async () => {
    if (!uid) return;
    try {
      setNotifications(await notificationService.getByUser(uid, NOTIFICATION_BELL_LIMIT));
      reportLoadSuccess();
    } catch {
      reportLoadFailure();
    }
  }, [uid, reportLoadFailure, reportLoadSuccess]);

  useEffect(() => {
    const load = async () => {
      await fetchUnread();
      await fetchRecent();
    };
    void load();
    const interval = setInterval(() => {
      void fetchUnread();
      void fetchRecent();
    }, 30000);
    return () => clearInterval(interval);
  }, [fetchUnread, fetchRecent]);

  // Escape closes and returns focus to the trigger (audit F2): the panel used to
  // have no keyboard exit at all, so on a short/landscape viewport the only way
  // out was to hit the bell again — which the dismiss overlay was covering.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Outside-`pointerdown` instead of a `fixed inset-0` overlay (audit F2): the
  // overlay sat above the trigger, so the bell's own toggle was dead while the
  // panel was open and the overlay had no accessible treatment.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const closePanel = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  const handleMarkAsRead = async (id: string) => {
    try {
      await notificationService.markAsRead(id);
      setUnreadCount((prev) => Math.max(0, prev - 1));
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // The local state is deliberately NOT mutated on failure, so the row
      // stays unread and can be retried. The user is told why nothing happened.
      toast({
        type: 'error',
        title: 'تعذّر تعليم الإشعار كمقروء',
        description: 'لم يتم حفظ التغيير. حاول مرة أخرى.',
      });
    }
  };

  const handleMarkAllAsRead = async () => {
    if (!uid) return;
    try {
      await notificationService.markAllAsRead(uid);
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      await fetchUnread();
    } catch {
      toast({
        type: 'error',
        title: 'تعذّر تعليم كل الإشعارات كمقروءة',
        description: 'لم يتم حفظ التغيير. حاول مرة أخرى.',
      });
    }
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-warm text-light-on-surface transition-colors hover:bg-light-surface-container hover:text-light-primary dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:hover:text-dark-primary"
        aria-label={t('nav.notifications')}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? PANEL_ID : undefined}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 003.4 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute -top-1 -start-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id={PANEL_ID}
          role="dialog"
          aria-label={t('settings.notifications.title')}
          // `w-[min(20rem,calc(100vw-2rem))]` (audit A10): a fixed `w-80`
          // overflowed a 320px viewport by ~24px.
          className="absolute end-0 top-full z-50 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant px-4 py-2 dark:border-dark-outline-variant">
            <span className="font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">{t('settings.notifications.title')}</span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllAsRead}
                className="font-warm-label text-warm-label-sm whitespace-nowrap text-light-primary hover:underline dark:text-dark-primary"
              >
                {t('settings.notifications.markAllRead')}
              </button>
            )}
          </div>
          {/* `min(…,60dvh)` (audit F2): a flat `max-h-80` overflowed a short or
              landscape viewport, making the newest notifications unreachable. */}
          <div className="max-h-[min(20rem,60dvh)] overflow-y-auto">
            {notifications.length === 0 ? (
              // A failed load must not read as "you have no notifications".
              // This is the same false-negative class as the audit-log page
              // rendering "there are no logs" when the read was denied.
              loadFailed ? (
                <div className="p-4 text-center">
                  <p className="font-warm-label text-warm-label-sm text-light-error dark:text-dark-error">تعذّر تحميل الإشعارات</p>
                  <button
                    type="button"
                    onClick={() => { void fetchUnread(); void fetchRecent(); }}
                    className="mt-2 whitespace-nowrap font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
                  >
                    إعادة المحاولة
                  </button>
                </div>
              ) : (
                <div className="p-4 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{t('settings.notifications.noNotifications')}</div>
              )
            ) : (
              notifications.map((n) => (
                // A <button> may not contain <p> (flow content other than
                // phrasing) — that invalid HTML broke the a11y tree (audit F2).
                // Spans keep the line breaks without leaving the button content
                // model.
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    handleMarkAsRead(n.id);
                    setOpen(false);
                    if (n.link) navigate(n.link);
                  }}
                  className={`flex w-full items-start gap-3 border-b border-light-outline-variant px-4 py-3 text-start transition-colors last:border-b-0 hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high ${n.isRead ? '' : 'bg-light-primary/5 dark:bg-dark-primary/10'}`}
                >
                  <span className={`mt-1 h-2 w-2 flex-shrink-0 rounded-full ${n.isRead ? 'bg-light-outline-variant dark:bg-dark-outline-variant' : 'bg-light-primary dark:bg-dark-primary'}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface">{n.title}</span>
                    <span className="line-clamp-2 block font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={n.message}>
                      {n.message}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
          {notifications.length > 0 && (
            <div className="border-t px-4 py-2">
              <button
                type="button"
                onClick={() => {
                  closePanel();
                  navigate('/settings/notifications');
                }}
                className="w-full whitespace-nowrap text-center font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
              >
                {t('settings.notifications.viewAll')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}