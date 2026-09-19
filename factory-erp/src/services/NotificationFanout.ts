import { usersService } from './UsersService';
import { rolesService } from './RolesService';
import { notificationService } from './NotificationService';
import type { Permission } from '../constants/permissions';
import type { NotificationCreate } from '../types/firebase/notifications';

/** Page route for a notification's deep link. */
export type NotificationLink = string;

interface FanoutInput {
  /** Arbitrary doc id — only used for dedup within one fanout batch. */
  key?: string;
  title: string;
  message: string;
  type: NotificationCreate['type'];
  link?: NotificationLink;
  /** Direct recipient user ids (takes precedence over permission targeting). */
  userIds?: string[];
  /** Recipients = every active user whose role grants ANY of these permissions. */
  permissions?: Permission[];
  /** Users to exclude (e.g. the actor who caused the event). */
  excludeUserIds?: string[];
}

/**
 * Fan out one business event to the users who should see it.
 *
 * Never throws: notifications are a side channel and must not fail (or
 * roll back) the business operation that produced the event. Failures are
 * logged and swallowed.
 */
export async function notifyUsers(input: FanoutInput): Promise<void> {
  try {
    let recipientIds: string[];

    if (input.userIds && input.userIds.length > 0) {
      recipientIds = [...new Set(input.userIds)];
    } else if (input.permissions && input.permissions.length > 0) {
      const [usersRes, roles] = await Promise.all([
        usersService.listActive({ pageSize: 500 }),
        rolesService.getAllRoles(),
      ]);
      const roleIds = new Set(
        roles
          .filter((r) => input.permissions!.some((p) => (r.permissions as string[]).includes(p)))
          .map((r) => r.id),
      );
      recipientIds = [...new Set(usersRes.data.filter((u) => roleIds.has(u.roleId)).map((u) => u.id))];
    } else {
      return;
    }

    const excluded = new Set(input.excludeUserIds ?? []);
    const payload = { title: input.title, message: input.message, type: input.type, link: input.link };
    await Promise.all(
      recipientIds
        .filter((id) => id && !excluded.has(id))
        .map((userId) => notificationService.send({ userId, ...payload })),
    );
  } catch (e) {
    console.error('[notifyUsers] notification fanout failed (non-fatal):', input.title, e);
  }
}
