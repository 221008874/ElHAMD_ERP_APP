'use client';

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import { notificationService } from '../../services/NotificationService';
import { useTranslation } from '../../i18n';
import type { Notification } from '../../types/firebase/notifications';

export function NotificationBell() {
  const { user } = useAuthStore();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);

  const fetchUnread = useCallback(async () => {
    if (!user?.firebaseUid) return;
    try {
      const count = await notificationService.getUnreadCount(user.firebaseUid);
      setUnreadCount(count);
    } catch {
      // silent
    }
  }, [user]);

  const fetchRecent = useCallback(async () => {
    if (!user?.firebaseUid) return;
    try {
      const list = await notificationService.getByUser(user.firebaseUid);
      setNotifications(list.slice(0, 10));
    } catch {
      // silent
    }
  }, [user]);

  useEffect(() => {
    let ignore = false;
    const load = async () => {
      if (ignore) return;
      await fetchUnread();
      await fetchRecent();
    };
    load();
    const interval = setInterval(() => {
      fetchUnread();
      fetchRecent();
    }, 30000);
    return () => { ignore = true; clearInterval(interval); };
  }, [fetchUnread, fetchRecent]);

  const handleMarkAsRead = async (id: string) => {
    try {
      await notificationService.markAsRead(id);
      setUnreadCount((prev) => Math.max(0, prev - 1));
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // silent
    }
  };

  const handleMarkAllAsRead = async () => {
    if (!user?.firebaseUid) return;
    try {
      await notificationService.markAllAsRead(user.firebaseUid);
      setUnreadCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    } catch {
      // silent
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-foreground hover:bg-accent hover:text-accent-foreground"
        aria-label={t('nav.notifications')}
        aria-expanded={open}
        aria-haspopup="dialog"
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
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label={t('settings.notifications.title')} className="absolute end-0 top-full z-50 mt-2 w-80 rounded-lg border bg-background shadow-lg">
            <div className="flex items-center justify-between border-b px-4 py-2">
              <span className="text-sm font-semibold">{t('settings.notifications.title')}</span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllAsRead}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t('settings.notifications.markAllRead')}
                </button>
              )}
            </div>
            <div className="max-h-80 overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="p-4 text-center text-sm text-muted-foreground">{t('settings.notifications.noNotifications')}</div>
              ) : (
                notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      handleMarkAsRead(n.id);
                      setOpen(false);
                      if (n.link) navigate(n.link);
                    }}
                    className={`flex w-full items-start gap-3 border-b px-4 py-3 text-start transition-colors hover:bg-accent last:border-b-0 ${n.isRead ? '' : 'bg-muted/30'}`}
                  >
                    <div className={`mt-1 h-2 w-2 rounded-full flex-shrink-0 ${n.isRead ? 'bg-muted' : 'bg-primary'}`} />
                    <div className="flex-1">
                      <p className="text-sm font-medium">{n.title}</p>
                      <p className="text-xs text-muted-foreground">{n.message}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
            {notifications.length > 0 && (
              <div className="border-t px-4 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    navigate('/settings/notifications');
                  }}
                  className="w-full text-center text-sm font-medium text-primary hover:underline"
                >
                  {t('settings.notifications.viewAll')}
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}