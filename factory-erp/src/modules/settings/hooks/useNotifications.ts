import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationService } from '../../../services/NotificationService';
import { useAuthStore } from '../../../stores/authStore';

const QUERY_KEY = 'notifications';

export function useNotifications() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();

  const listQuery = useQuery({
    queryKey: [QUERY_KEY, 'list', user?.firebaseUid],
    queryFn: () => {
      if (!user?.firebaseUid) return Promise.resolve([]);
      return notificationService.getByUser(user.firebaseUid);
    },
    enabled: !!user?.firebaseUid,
    staleTime: 30 * 1000,
  });

  const unreadCountQuery = useQuery({
    queryKey: [QUERY_KEY, 'unread-count', user?.firebaseUid],
    queryFn: () => {
      if (!user?.firebaseUid) return Promise.resolve(0);
      return notificationService.getUnreadCount(user.firebaseUid);
    },
    enabled: !!user?.firebaseUid,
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
      if (!user?.firebaseUid) return Promise.resolve();
      return notificationService.markAllAsRead(user.firebaseUid);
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