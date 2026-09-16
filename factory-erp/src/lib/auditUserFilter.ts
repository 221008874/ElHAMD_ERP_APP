import type { AuditLog } from '../types/firebase/audit_logs';

/**
 * Match an audit log against the user-filter dropdown value.
 *
 * The dropdown stores the user id (`userOption` value) while audit logs
 * carry the actor's email, so a selected id is resolved back to its email
 * first. Unknown ids (e.g. a user outside the loaded page) fall back to
 * id/email equality so the filter never silently matches everything.
 */
export function matchAuditUserFilter(
  log: Pick<AuditLog, 'userId' | 'userEmail'>,
  userFilter: string,
  users: Array<{ id: string; email: string }>,
): boolean {
  if (!userFilter) return true;
  const email = users.find((u) => u.id === userFilter)?.email;
  if (email) return log.userEmail === email;
  return log.userId === userFilter || log.userEmail === userFilter;
}
