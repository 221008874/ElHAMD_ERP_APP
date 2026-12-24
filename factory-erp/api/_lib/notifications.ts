import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { AuthResult } from './auth.js';
import { createAuditRef, writeAuditInBatch } from './audit.js';

export const MAX_FANOUT_BODY_BYTES = 64 * 1024;

export const FANOUT_ADMIN_PERMISSION = 'settings:write';

const NOTIFICATION_TYPES = ['info', 'warning', 'success', 'error'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const FANOUT_TARGET_PERMISSIONS = 20;
export const FANOUT_TARGET_USER_IDS = 500;
export const FANOUT_EXCLUDED_USER_IDS = 500;
const MAX_TITLE_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_LINK_LENGTH = 200;
const MAX_RELATED_ID_LENGTH = 64;
const WRITE_CHUNK_SIZE = 400;

const PERMISSION_RE = /^[a-z]+:[a-z]+$/;
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const LINK_RE = /^\/[A-Za-z0-9_\-/]*$/;
const RELATED_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const FANOUT_CAPABILITY_PERMISSIONS = new Set([
  'accounting:post',
  'inventory:transfer',
  'inventory:write',
  // HR staff must be able to announce an unsaved attendance day to the HR
  // audience; without this an hr:write-only role gets a 403 and the reminder
  // silently never reaches anyone.
  'hr:write',
  'procurement:approve',
  'procurement:write',
  'production:approve',
  'sales:approve',
  'users:delete',
]);

export interface FanoutRequest {
  title: string;
  message: string;
  type: NotificationType;
  link?: string;
  relatedId?: string;
  permissions: string[];
  userIds: string[];
  excludeUserIds: string[];
}

export type FanoutParseResult =
  | { ok: true; value: FanoutRequest }
  | { ok: false; error: string };

type StringArrayResult = { ok: true; value: string[] } | { ok: false; error: string };

export function fanoutTargeting(request: FanoutRequest): 'userIds' | 'permissions' {
  return request.userIds.length > 0 ? 'userIds' : 'permissions';
}

export function grantsFanoutCapability(permissions: readonly string[]): boolean {
  return permissions.some(
    (permission) =>
      permission === FANOUT_ADMIN_PERMISSION
      || FANOUT_CAPABILITY_PERMISSIONS.has(permission),
  );
}

function readStringArray(
  value: unknown,
  max: number,
  limitError: string,
  validate: (entry: string) => boolean,
  entryError: string,
): StringArrayResult {
  if (value === undefined || value === null) return { ok: true, value: [] };
  if (!Array.isArray(value)) return { ok: false, error: 'Invalid field types' };

  const entries: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length === 0) return { ok: false, error: 'Invalid field types' };
    if (!validate(item)) return { ok: false, error: entryError };
    if (!entries.includes(item)) entries.push(item);
  }
  if (entries.length > max) return { ok: false, error: limitError };
  return { ok: true, value: entries };
}

export function parseFanoutRequest(body: Record<string, unknown>): FanoutParseResult {
  const { title, message, type, link, relatedId } = body;

  if (typeof title !== 'string' || title.trim().length === 0) {
    return { ok: false, error: 'Missing required fields' };
  }
  if (title.length > MAX_TITLE_LENGTH) {
    return { ok: false, error: `Title must be at most ${MAX_TITLE_LENGTH} characters` };
  }
  if (typeof message !== 'string' || message.trim().length === 0) {
    return { ok: false, error: 'Missing required fields' };
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, error: `Message must be at most ${MAX_MESSAGE_LENGTH} characters` };
  }
  if (typeof type !== 'string' || !NOTIFICATION_TYPES.includes(type as NotificationType)) {
    return { ok: false, error: 'Invalid notification type' };
  }

  let normalizedLink: string | undefined;
  if (link !== undefined && link !== null) {
    if (typeof link !== 'string' || link.length > MAX_LINK_LENGTH || !LINK_RE.test(link)) {
      return { ok: false, error: 'Invalid link' };
    }
    normalizedLink = link;
  }

  let normalizedRelatedId: string | undefined;
  if (relatedId !== undefined && relatedId !== null) {
    if (
      typeof relatedId !== 'string'
      || relatedId.length > MAX_RELATED_ID_LENGTH
      || !RELATED_ID_RE.test(relatedId)
    ) {
      return { ok: false, error: 'Invalid related id' };
    }
    normalizedRelatedId = relatedId;
  }

  const permissions = readStringArray(
    body.permissions,
    FANOUT_TARGET_PERMISSIONS,
    `At most ${FANOUT_TARGET_PERMISSIONS} permissions may be targeted`,
    (entry) => PERMISSION_RE.test(entry),
    'Invalid permission key',
  );
  if (!permissions.ok) return { ok: false, error: permissions.error };

  const userIds = readStringArray(
    body.userIds,
    FANOUT_TARGET_USER_IDS,
    `At most ${FANOUT_TARGET_USER_IDS} recipients may be targeted`,
    (entry) => UID_RE.test(entry),
    'Invalid user id',
  );
  if (!userIds.ok) return { ok: false, error: userIds.error };

  const excludeUserIds = readStringArray(
    body.excludeUserIds,
    FANOUT_EXCLUDED_USER_IDS,
    `At most ${FANOUT_EXCLUDED_USER_IDS} exclusions are accepted`,
    (entry) => UID_RE.test(entry),
    'Invalid user id',
  );
  if (!excludeUserIds.ok) return { ok: false, error: excludeUserIds.error };

  if (permissions.value.length === 0 && userIds.value.length === 0) {
    return { ok: false, error: 'Missing required fields' };
  }

  return {
    ok: true,
    value: {
      title: title.trim(),
      message: message.trim(),
      type: type as NotificationType,
      ...(normalizedLink ? { link: normalizedLink } : {}),
      ...(normalizedRelatedId ? { relatedId: normalizedRelatedId } : {}),
      permissions: permissions.value,
      userIds: userIds.value,
      excludeUserIds: excludeUserIds.value,
    },
  };
}

export function isDeliverableUser(data: Record<string, unknown>): boolean {
  if (data.isActive !== true) return false;
  if (data.deletedAt !== null && data.deletedAt !== undefined) return false;
  return typeof data.firebaseUid === 'string' && data.firebaseUid.length > 0;
}

function isUsableRole(data: Record<string, unknown>): boolean {
  return data.isActive !== false;
}

function roleGrantsAny(permissions: unknown, wanted: readonly string[]): boolean {
  if (!Array.isArray(permissions) || wanted.length === 0) return false;
  return permissions.some((permission) => typeof permission === 'string' && wanted.includes(permission));
}

export async function resolveRecipients(
  db: Firestore,
  request: FanoutRequest,
): Promise<string[]> {
  const explicitUserIds = request.userIds;
  const targetedRoleIds = new Set<string>();

  if (explicitUserIds.length === 0) {
    const roleSnapshot = await db.collection('roles').get();
    for (const roleDoc of roleSnapshot.docs) {
      const data = (roleDoc.data() ?? {}) as Record<string, unknown>;
      if (!isUsableRole(data)) continue;
      if (roleGrantsAny(data.permissions, request.permissions)) targetedRoleIds.add(roleDoc.id);
    }
  }

  const excluded = new Set(request.excludeUserIds);
  const userSnapshot = await db.collection('users').get();
  const recipients = new Set<string>();

  for (const userDoc of userSnapshot.docs) {
    const data = (userDoc.data() ?? {}) as Record<string, unknown>;
    if (!isDeliverableUser(data)) continue;
    const uid = data.firebaseUid as string;
    if (excluded.has(uid)) continue;

    if (explicitUserIds.length > 0) {
      if (explicitUserIds.includes(uid)) recipients.add(uid);
      continue;
    }

    const roleId = data.roleId;
    if (typeof roleId === 'string' && targetedRoleIds.has(roleId)) recipients.add(uid);
  }

  return [...recipients].sort();
}

export async function deliverFanout(
  db: Firestore,
  request: FanoutRequest,
  recipientIds: readonly string[],
  actor: AuthResult,
): Promise<number> {
  const chunks: string[][] = [];
  for (let i = 0; i < recipientIds.length; i += WRITE_CHUNK_SIZE) {
    chunks.push(recipientIds.slice(i, i + WRITE_CHUNK_SIZE));
  }
  if (chunks.length === 0) chunks.push([]);

  const targeting = fanoutTargeting(request);
  let delivered = 0;

  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index] ?? [];
    const batch = db.batch();

    for (const uid of chunk) {
      batch.set(db.collection('notifications').doc(), {
        userId: uid,
        title: request.title,
        message: request.message,
        type: request.type,
        isRead: false,
        ...(request.link ? { link: request.link } : {}),
        ...(request.relatedId ? { relatedId: request.relatedId } : {}),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: actor.uid,
      });
    }

    if (index === chunks.length - 1) {
      writeAuditInBatch(batch, createAuditRef(), {
        action: 'NOTIFICATION_FANOUT',
        resource: 'notifications',
        resourceId: 'notifications',
        userId: actor.uid,
        details: {
          targeting,
          delivered: recipientIds.length,
          permissionCount: request.permissions.length,
          excludedCount: request.excludeUserIds.length,
          type: request.type,
          relatedId: request.relatedId ?? null,
        },
      });
    }

    await batch.commit();
    delivered += chunk.length;
  }

  return delivered;
}

export function fanoutDatabase(): Firestore {
  return getFirestore();
}
