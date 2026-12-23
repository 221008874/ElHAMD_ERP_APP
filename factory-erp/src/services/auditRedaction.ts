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

// ── Write-sentinel sanitisation ─────────────────────────────────────────────

/**
 * The `_methodName` of a Firestore `FieldValue` sentinel, or null.
 *
 * Detection is by `_methodName` rather than `instanceof FieldValue` on purpose:
 * this module also runs in unit tests that mock `firebase/firestore` wholesale,
 * where the class does not exist, and a sentinel is recognisable by its shape.
 * The real SDK's own sentinels carry exactly this property (see
 * `AccountingService`, which relies on the same fact).
 */
function fieldValueMethod(value: object): string | null {
  const method = (value as { _methodName?: unknown })._methodName;
  return typeof method === 'string' ? method : null;
}

interface SanitizedValue {
  /** false only for `deleteField`: the key must be omitted entirely. */
  keep: boolean;
  value: unknown;
}

/**
 * Audit metadata must be plain data.
 *
 * `details.before` / `details.after` snapshot write payloads, and a payload may
 * carry a Firestore `FieldValue` sentinel -- the common case is a form clearing
 * an optional field, which sends `deleteField()`. `transaction.set()` and
 * `addDoc()` REJECT `deleteField()` (and the increment/array sentinels)
 * without `{ merge: true }`, so a single cleared optional field aborted the
 * whole business transaction with
 * "deleteField() cannot be used with set() unless you pass {merge:true}"
 * -- the audit write, not the business write, was the failure.
 *
 * A sentinel is not a value: `deleteField` is represented by the key's
 * ABSENCE (which is what the document looks like afterwards), and the other
 * operations are named explicitly. `serverTimestamp` stays as-is because it is
 * legal in `set()` and carries its real meaning.
 */
export function sanitizeAuditMetadata<T>(metadata: T): T {
  const result = sanitizeValue(metadata);
  return (result.keep ? result.value : null) as T;
}

function sanitizeValue(value: unknown): SanitizedValue {
  if (value === null || value === undefined) return { keep: true, value };
  if (Array.isArray(value)) {
    // A sentinel inside an array cannot delete a key; it is replaced so the
    // array stays writable and the position is not silently lost.
    return {
      keep: true,
      value: value.map((entry) => {
        const result = sanitizeValue(entry);
        return result.keep ? result.value : null;
      }),
    };
  }
  if (typeof value !== 'object') return { keep: true, value };
  if (value instanceof Date) return { keep: true, value };

  const method = fieldValueMethod(value);
  if (method) {
    if (method === 'serverTimestamp') return { keep: true, value };
    if (method === 'deleteField') return { keep: false, value: undefined };
    return { keep: true, value: `[${method}]` };
  }

  // Timestamps, document references and other opaque values pass through.
  if (!isPlainObject(value)) return { keep: true, value };

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const result = sanitizeValue(entry);
    if (result.keep) out[key] = result.value;
  }
  return { keep: true, value: out };
}
