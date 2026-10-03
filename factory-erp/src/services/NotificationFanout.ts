import { notificationService } from './NotificationService';
import { getAuthHeaders } from '../lib/apiAuth';
import { surfaceWarning } from '../lib/surfaceError';
import type { Permission } from '../constants/permissions';
import type { NotificationCreate } from '../types/firebase/notifications';

export type NotificationLink = string;

const FANOUT_ENDPOINT = '/api/notifications/fanout';
const SURFACE_TITLE = 'تعذّر إرسال الإشعار';
const MAX_LINK_LENGTH = 200;

interface FanoutInput {
  key?: string;
  title: string;
  message: string;
  type: NotificationCreate['type'];
  link?: NotificationLink;
  userIds?: string[];
  permissions?: Permission[];
  excludeUserIds?: string[];
}

interface FanoutResponse {
  delivered?: number;
  error?: string;
  detail?: string;
}

function unique(values: readonly string[] | undefined): string[] {
  return [...new Set(values ?? [])];
}

function payloadOf(input: FanoutInput) {
  return {
    title: input.title,
    message: input.message,
    type: input.type,
    ...(input.link ? { link: input.link } : {}),
    userIds: unique(input.userIds),
    permissions: unique(input.permissions),
    excludeUserIds: unique(input.excludeUserIds),
  };
}

async function deliverDirect(userIds: readonly string[], input: FanoutInput): Promise<void> {
  const excluded = new Set(input.excludeUserIds ?? []);
  const payload = { title: input.title, message: input.message, type: input.type, link: input.link };
  await Promise.all(
    userIds
      .filter((id) => id && !excluded.has(id))
      .map((userId) => notificationService.send({ userId, ...payload })),
  );
}

function rejectionText(status: number, body: FanoutResponse | null): string {
  const reason = body?.error ?? 'Request rejected';
  return `Fanout rejected (${status}): ${reason}`;
}

export async function notifyUsers(input: FanoutInput): Promise<void> {
  const explicitUserIds = unique(input.userIds);
  const permissions = unique(input.permissions);
  if (explicitUserIds.length === 0 && permissions.length === 0) return;

  if (input.link && input.link.length > MAX_LINK_LENGTH) return;

  let rejection: string;
  let endpointUnavailable: boolean;

  try {
    const response = await fetch(FANOUT_ENDPOINT, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: JSON.stringify(payloadOf(input)),
    });

    if (response.ok) {
      const result = (await response.json().catch(() => null)) as FanoutResponse | null;
      if (result?.delivered === 0) {
        console.warn('[notifyUsers] notification fanout resolved to no recipients (non-fatal)');
      }
      return;
    }

    rejection = rejectionText(response.status, (await response.json().catch(() => null)) as FanoutResponse | null);
    endpointUnavailable = response.status === 404 || response.status === 405;
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('(401)')) {
      logAndSurface(err.message);
      return;
    }
    rejection = err instanceof Error ? err.message : 'Network error during notification fanout';
    endpointUnavailable = true;
  }

  if (endpointUnavailable && explicitUserIds.length > 0) {
    try {
      await deliverDirect(explicitUserIds, input);
      return;
    } catch (err: unknown) {
      logAndSurface(err instanceof Error ? err.message : 'Direct notification delivery failed');
      return;
    }
  }

  logAndSurface(rejection);
}

function logAndSurface(reason: string): void {
  console.error('[notifyUsers] notification fanout failed (non-fatal):', reason);
  // A WARNING, not an error: every caller of `notifyUsers` is a business
  // operation that has already committed and raised its own success toast by
  // the time this runs. Announcing it with `role="alert"` /
  // `aria-live="assertive"` told a screen reader the write had failed when it
  // had not — and the user saw a success and an error toast for one click.
  surfaceWarning({ title: SURFACE_TITLE, description: reason });
}
