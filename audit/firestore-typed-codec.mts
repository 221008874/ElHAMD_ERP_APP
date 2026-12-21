/**
 * Firestore REST typed-value codec for RECOVERY.
 *
 * Converts between the REST typed-value representation stored in
 * scripts/backup-before-wipe.json and the values the Admin SDK accepts.
 *
 * WHY THIS EXISTS: an earlier attempt used a shape-based heuristic (guess
 * "is this a timestamp?" from the string's shape) and only walked top-level
 * fields. That heuristic cannot see nested timestamps, and a naive writer would
 * silently flatten every timestamp inside a map or array into a plain string.
 * This codec instead DRIVES DESERIALIZATION FROM THE ORIGINAL TYPED VALUE and
 * recurses through maps and arrays at every depth.
 *
 * PRECISION: timestamps are carried as `Timestamp` (seconds + nanoseconds), never
 * as `Date`. `Date` has millisecond resolution, so a JS-Date round trip loses
 * Firestore's sub-millisecond digits. Using `Timestamp` makes the round trip exact.
 *
 * DELIBERATELY NOT USED: `toAdminData` in audit/prod-recovery-manifest.mts.
 * See audit/restore-codec-proof.mts, which demonstrates the corruption it causes.
 */
import { GeoPoint, Timestamp } from 'firebase-admin/firestore';

export type Typed = Record<string, unknown>;
export interface BackupDoc { name: string; fields: Typed; createTime?: string; updateTime?: string }

/**
 * A document reference recovered from a backup. It cannot be resolved to a live
 * `DocumentReference` without a Firestore handle, so it is carried as a path and
 * resolved at write time via `.resolve(db)`. No referenceValue exists in the
 * 2026-09-17 backup; this exists so the codec is total, not because it is needed now.
 */
export class FirestoreRef {
  constructor(readonly path: string) {}
  resolve(db: any): any { return db.doc(this.path); }
  toString(): string { return this.path; }
}

/* ------------------------------------------------------------------ timestamps */

const RFC3339_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

/** RFC3339 UTC string -> exact Timestamp, preserving all 9 fractional digits. */
export function parseTimestamp(s: string): Timestamp {
  const m = RFC3339_UTC.exec(s);
  if (!m) throw new Error(`not a parseable RFC3339 UTC timestamp: ${JSON.stringify(s)}`);
  const [, Y, M, D, h, mi, se, frac] = m;
  const seconds = Math.floor(Date.UTC(+Y, +M - 1, +D, +h, +mi, +se) / 1000);
  const nanoseconds = frac ? Number(frac.padEnd(9, '0')) : 0;
  return new Timestamp(seconds, nanoseconds);
}

/**
 * Timestamp -> Firestore's canonical RFC3339 form.
 *
 * Firestore emits the fraction in groups of THREE digits — 0, 3, 6 or 9 — and never
 * trims to an arbitrary length. An earlier revision trimmed all trailing zeros, which
 * rewrote `...44.510Z` as `...44.51Z` and corrupted 102 distinct timestamps in the
 * backup (179 documents). The millisecond digits of a JS `Date` are deliberately not
 * used: they would both lose precision and contradict the nanosecond field.
 */
export function formatTimestamp(ts: Timestamp): string {
  const secondsIso = new Date(ts.seconds * 1000).toISOString().slice(0, 19); // "YYYY-MM-DDTHH:MM:SS"
  const nanos = ts.nanoseconds;
  if (nanos === 0) return `${secondsIso}Z`;
  if (nanos % 1_000_000 === 0) return `${secondsIso}.${String(nanos / 1_000_000).padStart(3, '0')}Z`;
  if (nanos % 1_000 === 0) return `${secondsIso}.${String(nanos / 1_000).padStart(6, '0')}Z`;
  return `${secondsIso}.${String(nanos).padStart(9, '0')}Z`;
}

/* -------------------------------------------------------------- deserialize */

/** REST typed value -> Admin-SDK-writable JS value. Recurses through maps/arrays. */
export function deserializeValue(v: unknown): any {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object') return v;
  if ('nullValue' in (v as any)) return null;
  if ('stringValue' in (v as any)) return (v as any).stringValue;
  if ('booleanValue' in (v as any)) return (v as any).booleanValue;
  if ('integerValue' in (v as any)) return Number((v as any).integerValue);
  if ('doubleValue' in (v as any)) return Number((v as any).doubleValue);
  if ('timestampValue' in (v as any)) return parseTimestamp((v as any).timestampValue);
  if ('bytesValue' in (v as any)) return Buffer.from((v as any).bytesValue, 'base64');
  if ('referenceValue' in (v as any)) return new FirestoreRef((v as any).referenceValue);
  if ('geoPointValue' in (v as any)) {
    const g = (v as any).geoPointValue ?? {};
    return new GeoPoint(g.latitude, g.longitude);
  }
  if ('arrayValue' in (v as any)) {
    return ((v as any).arrayValue?.values ?? []).map((x: unknown) => deserializeValue(x));
  }
  if ('mapValue' in (v as any)) return deserializeMap((v as any).mapValue?.fields ?? {});
  throw new Error(`unknown Firestore typed value: ${JSON.stringify(v).slice(0, 120)}`);
}

/** Document `fields` container -> plain object. Walks EVERY entry, at top level. */
export function deserializeMap(fields: Typed): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields ?? {})) out[k] = deserializeValue(v);
  return out;
}

/* ------------------------------------------------------------------ serialize */

/** Admin-SDK-writable JS value -> REST typed value. Recurses through maps/arrays. */
export function serializeValue(v: unknown): any {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (v instanceof Timestamp) return { timestampValue: formatTimestamp(v) };
  if (Buffer.isBuffer(v)) return { bytesValue: v.toString('base64') };
  if (v instanceof GeoPoint) return { geoPointValue: { latitude: v.latitude, longitude: v.longitude } };
  if (v instanceof FirestoreRef) return { referenceValue: v.path };
  if (Array.isArray(v)) return { arrayValue: { values: v.map((x) => serializeValue(x)) } };
  if (v instanceof Date) {
    // Accepted but lossy: a caller passing a Date has already discarded the
    // nanosecond field. Surfaced rather than silently accepted.
    throw new Error(
      'refusing to serialize a JS Date: it has millisecond resolution and would ' +
      'truncate Firestore sub-millisecond precision. Pass a Timestamp instead.',
    );
  }
  if (typeof v === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      fields[k] = serializeValue(val);
    }
    return { mapValue: { fields } };
  }
  throw new Error(`cannot serialize value of type ${typeof v}`);
}

/** plain object -> REST typed-value `fields` container. */
export function serializeMap(data: Record<string, unknown>): Typed {
  const out: Typed = {};
  for (const [k, v] of Object.entries(data ?? {})) out[k] = serializeValue(v);
  return out;
}

/* ------------------------------------------------------------- document round trip */

/** Full backup document -> Admin-SDK-writable payload. */
export function documentToWritePayload(doc: BackupDoc): Record<string, any> {
  return deserializeMap(doc.fields);
}

/** Full backup document -> REST `fields` container, via the SDK value space. */
export function documentRoundTrip(fields: Typed): Typed {
  return serializeMap(deserializeMap(fields));
}

/** Deterministic deep compare of two typed-value trees. */
export function typedEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (typeof a !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== (b as unknown[]).length) return false;
    return a.every((x, i) => typedEqual(x, (b as unknown[])[i]));
  }
  const ka = Object.keys(a as object).sort();
  const kb = Object.keys(b as object).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => typedEqual((a as any)[k], (b as any)[k]));
}

/** Depth of the deepest typed value in a tree, for reporting. */
export function typedDepth(v: unknown, depth = 0): number {
  if (!v || typeof v !== 'object') return depth;
  if (Array.isArray(v)) {
    return v.length ? typedDepth(v[0], depth + 1) : depth + 1;
  }
  const children = 'arrayValue' in (v as any)
    ? ((v as any).arrayValue?.values ?? [])
    : 'mapValue' in (v as any)
      ? Object.values((v as any).mapValue?.fields ?? {})
      : [];
  let max = depth + 1;
  for (const c of children) max = Math.max(max, typedDepth(c, depth + 1));
  return max;
}
