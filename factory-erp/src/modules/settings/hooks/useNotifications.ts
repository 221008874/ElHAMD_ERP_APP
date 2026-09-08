import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationService } from '../../../services/NotificationService';
import { useAuthStore } from '../../../stores/authStore';

const QUERY_KEY = 'notifications';

export function useNotifications() {
  const { user, firebaseUser } = useAuthStore();
  const queryClient = useQueryClient();
  // Legacy user docs may lack the denormalized firebaseUid field (it is
  // required by the User type but not backfilled); fall back to the live
  // Auth uid so notifications keep working for those accounts.
  const uid = user?.firebaseUid ?? firebaseUser?.uid ?? null;

  const listQuery = useQuery({
    queryKey: [QUERY_KEY, 'list', uid],
    queryFn: () => {
      if (!uid) return Promise.resolve([]);
      return notificationService.getByUser(uid);
    },
    enabled: !!uid,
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
      if (!uid) return Promise.resolve();
      return notificationService.markAllAsRead(uid);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
    },
  });

  return {
    notifications: listQuery.data ?? [],
    unreadCount: unreadCountQuery.data ?? 0,
    isLoading: listQuery.isLoading,
    markAsRead: markAsReadMutation.mutateAsync,
    markAllAsRead: markAllAsReadMutation.mutateAsync,
    isMarkingRead: markAsReadMutation.isPending,
    isMarkingAllRead: markAllAsReadMutation.isPending,
  };
}