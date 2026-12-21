/**
 * Audit-log PII redaction.
 *
 * `audit_logs` is append-only and readable by any holder of `audit:read`,
 * which is a much wider audience than `users:read`. The generic audited write
 * paths snapshot the whole document into `details.before` / `details.after`,
 * so without redaction a single user update would copy that user's email,
 * phone and contact block into a log anyone with audit access can read.
 *
 * Two layers:
 *  - a global set of credential/secret field names, redacted in every
 *    collection (a secret in an audit trail is never acceptable);
 *  - a per-collection set for personal data that is legitimate on the
 *    document itself but must not be duplicated into the audit log.
 *
 * The audit trail only needs to answer "what changed and who did it", so the
 * redacted values are replaced by a fixed placeholder: the diff still shows
 * that the field moved without disclosing the value.
 */

export const AUDIT_REDACTION_PLACEHOLDER = '[redacted]';

const GLOBAL_REDACTED_FIELDS: ReadonlySet<string> = new Set([
  'password',
  'passwordHash',
  'passwordhash',
  'newPassword',
  'currentPassword',
  'confirmPassword',
  'secret',
  'token',
  'idToken',
  'refreshToken',
  'apiKey',
  'credentials',
]);

const COLLECTION_REDACTED_FIELDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['users', new Set(['email', 'phone', 'mobile', 'contact', 'photoURL'])],
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isOpaqueValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date) return true;
  const candidate = value as { toDate?: unknown; seconds?: unknown; _seconds?: unknown };
  if (typeof candidate.toDate === 'function') return true;
  if (typeof candidate.seconds === 'number' || typeof candidate._seconds === 'number') return true;
  return !isPlainObject(value);
}

function redactValue(value: unknown, fields: ReadonlySet<string>): unknown {
  if (isOpaqueValue(value)) return value;
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, fields));
  if (!isPlainObject(value)) return value;

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (fields.has(key)) {
      out[key] = AUDIT_REDACTION_PLACEHOLDER;
      continue;
    }
    out[key] = redactValue(entry, fields);
  }
  return out;
}

function fieldsFor(collectionName: string): ReadonlySet<string> {
  const scoped = COLLECTION_REDACTED_FIELDS.get(collectionName);
  if (!scoped) return GLOBAL_REDACTED_FIELDS;
  return new Set([...GLOBAL_REDACTED_FIELDS, ...scoped]);
}

/** Redact one value using the field set resolved for `collectionName`. */
export function redactAuditValue(value: unknown, collectionName: string): unknown {
  if (isOpaqueValue(value)) return value;
  return redactValue(value, fieldsFor(collectionName));
}

/** Redact a whole audit metadata payload (before/after snapshots, details, …). */
export function redactAuditMetadata<T>(metadata: T, collectionName: string): T {
  if (metadata === null || metadata === undefined) return metadata;
  if (typeof metadata !== 'object') return metadata;
  if (Array.isArray(metadata)) {
    return metadata.map((entry) => redactAuditMetadata(entry, collectionName)) as unknown as T;
  }
  if (isOpaqueValue(metadata)) return metadata;
  return redactValue(metadata, fieldsFor(collectionName)) as T;
}

/** True when the key must never be copied into an audit entry. */
export function isRedactedAuditField(key: string, collectionName?: string): boolean {
  if (GLOBAL_REDACTED_FIELDS.has(key)) return true;
  if (!collectionName) return false;
  return COLLECTION_REDACTED_FIELDS.get(collectionName)?.has(key) ?? false;
}
