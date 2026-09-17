/**
 * G10 — Audit before/after diff helpers (financial documents first).
 *
 * Convention (additive, append-only): audited financial mutations store
 * changed-field snapshots under `details.before` / `details.after`, plus an
 * optional `details.invoices` map (`{ [invoiceId]: { before, after } }`) for
 * payment paths that also move invoice balances. No existing audit action
 * names or semantics are changed; old entries simply lack these keys.
 *
 * Pure module — no Firebase/permission imports — so the drawer and unit
 * tests can use it directly.
 */

export type AuditFieldMap = Record<string, unknown>;

export interface AuditFieldDiff {
  key: string;
  label: string;
  before: string;
  after: string;
}

export interface AuditRelatedDiff {
  resourceId: string;
  rows: AuditFieldDiff[];
}

export function isFieldMap(value: unknown): value is AuditFieldMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `paidAmount` → `Paid Amount`, `postedEntryId` → `Posted Entry Id`. */
export function prettyAuditField(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Human-readable scalar rendering (mirrors the drawer convention). */
export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const maybeTs = value as { toDate?: unknown };
    if (typeof maybeTs.toDate === 'function') {
      try {
        const d = (maybeTs.toDate as () => unknown)();
        if (d instanceof Date) return d.toISOString();
        return String(d);
      } catch {
        return '—';
      }
    }
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    const s = JSON.stringify(value);
    return s.length > 200 ? s.slice(0, 200) + '…' : s;
  } catch {
    return '—';
  }
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * Diff two changed-field maps. Rows cover the keys of `after` (the values
 * written); each row compares against the stored `before` value. Keys that
 * exist only in `before` are unchanged context and are skipped, so whole-doc
 * `before` snapshots (the pre-existing `updateWithAudit` convention) still
 * render as a clean changed-fields diff. Returns [] when either side is not
 * a map (old entries predate the feature) or nothing changed.
 */
export function diffFieldMaps(before: unknown, after: unknown): AuditFieldDiff[] {
  if (!isFieldMap(before) || !isFieldMap(after)) return [];
  const rows: AuditFieldDiff[] = [];
  for (const key of Object.keys(after)) {
    const b = before[key];
    const a = after[key];
    if (valuesEqual(b, a)) continue;
    rows.push({
      key,
      label: prettyAuditField(key),
      before: formatAuditValue(b),
      after: formatAuditValue(a),
    });
  }
  return rows;
}

/**
 * Related-document changes stored under `details.invoices`
 * (payment paths that also move invoice paidAmount/balance/status).
 * Graceful: absent/malformed maps yield [].
 */
export function extractRelatedDiffs(details: AuditFieldMap | undefined | null): AuditRelatedDiff[] {
  if (!isFieldMap(details)) return [];
  const invoices = details.invoices;
  if (!isFieldMap(invoices)) return [];
  const out: AuditRelatedDiff[] = [];
  for (const [resourceId, change] of Object.entries(invoices)) {
    if (!isFieldMap(change)) continue;
    const rows = diffFieldMaps(change.before, change.after);
    if (rows.length === 0) continue;
    out.push({ resourceId, rows });
  }
  return out;
}

/** Structural diff keys — never rendered as flat detail entries. */
const DIFF_STRUCTURE_KEYS = new Set(['before', 'after', 'invoices']);

/**
 * Remaining flat detail entries for the drawer: every stored details key
 * except the diff structure and keys already shown as diff rows. Old entries
 * (no before/after) return every stored entry, exactly as before.
 */
export function remainingDetailEntries(
  details: AuditFieldMap | undefined | null,
  coveredKeys: ReadonlySet<string>,
): Array<{ label: string; value: string }> {
  if (!isFieldMap(details)) return [];
  return Object.entries(details)
    .filter(([k]) => !DIFF_STRUCTURE_KEYS.has(k) && !coveredKeys.has(k))
    .map(([label, v]) => ({ label, value: formatAuditValue(v) }));
}

