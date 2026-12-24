import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationService, NOTIFICATION_PAGE_SIZE } from '../../../services/NotificationService';
import { useAuthStore } from '../../../stores/authStore';

const QUERY_KEY = 'notifications';

export function useNotifications() {
  const { user, firebaseUser } = useAuthStore();
  const queryClient = useQueryClient();
  // Legacy user docs may lack the denormalized firebaseUid field (it is
  // required by the User type but not backfilled); fall back to the live
  // Auth uid so notifications keep working for those accounts.
  const uid = user?.firebaseUid ?? firebaseUser?.uid ?? null;

  const [pageSize, setPageSize] = useState(NOTIFICATION_PAGE_SIZE);
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<unknown[]>([]);

  const listQuery = useQuery({
    queryKey: [QUERY_KEY, 'list', uid, page, pageSize],
    queryFn: () => {
      if (!uid) return Promise.resolve({ data: [], hasMore: false, lastCursor: undefined });
      return notificationService.getByUserPage(uid, {
        limitCount: pageSize,
        cursor: cursors[page],
      });
    },
    enabled: !!uid,
    placeholderData: (prev) => prev,
    staleTime: 30 * 1000,
  });

  const unreadCountQuery = useQuery({
    queryKey: [QUERY_KEY, 'unread-count', uid],
    queryFn: () => {
      if (!uid) return Promise.resolve(0);
      return notificationService.getUnreadCount(uid);
    },
    enabled: !!uid,
    staleTime: 15 * 1000,
  });

  const markAsReadMutation = useMutation({
    mutationFn: (id: string) => notificationService.markAsRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: () => {
      if (!uid) {
        return Promise.resolve({ markedCount: 0, failedCount: 0, failures: [], unreadScanned: 0, capped: false });
      }
      return notificationService.markAllAsRead(uid);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
    },
  });

  const pageData = listQuery.data;

  // Cursors are recorded on navigation, not in an effect: the cursor of the
  // page just loaded is exactly the cursor the next page needs.
  const goToPage = useCallback((next: number) => {
    if (next < 0) return;
    const last = pageData?.hasMore ? page + 1 : page;
    if (next > last) return;
    setCursors((prev) => {
      const carried = prev.slice(0, page + 1);
      if (pageData?.lastCursor) carried[page + 1] = pageData.lastCursor;
      return carried;
    });
    setPage(next);
  }, [page, pageData]);

  const changePageSize = useCallback((size: number) => {
    setPageSize(size);
    setPage(0);
    setCursors([]);
  }, []);

  return {
    notifications: pageData?.data ?? [],
    unreadCount: unreadCountQuery.data ?? 0,
    isLoading: listQuery.isLoading,
    isFetching: listQuery.isFetching,
    error: listQuery.error ?? unreadCountQuery.error ?? null,
    page,
    pageSize,
    pageCount: pageData?.hasMore ? page + 2 : page + 1,
    goToPage,
    changePageSize,
    markAsRead: markAsReadMutation.mutateAsync,
    markAllAsRead: markAllAsReadMutation.mutateAsync,
    isMarkingRead: markAsReadMutation.isPending,
    isMarkingAllRead: markAllAsReadMutation.isPending,
  };
}
