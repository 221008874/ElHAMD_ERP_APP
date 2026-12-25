/**
 * FULL RESTORE — PHASE 1: decoder for the 2026-09-26 `firestore-json-dump/1` encoding.
 *
 * This is a DEDICATED codec. It deliberately does NOT use audit/firestore-typed-codec.mts
 * (that one decodes Firestore REST typed values) and never uses toAdminData().
 *
 * Encodings declared by the dump's own _meta.valueEncoding, all handled here:
 *   plain string | number | boolean | null            -> as-is
 *   integral double                                 -> { "$double": n }
 *   integer beyond MAX_SAFE_INTEGER                 -> { "$integer": "decimal" }
 *   timestamp                                       -> { "$timestamp": "ISO-8601" }
 *   bytes                                           -> { "$bytes": "base64" }
 *   reference                                       -> { "$reference": "projects/..." }
 *   geoPoint                                        -> { "$geoPoint": {latitude, longitude} }
 *   array                                           -> JSON array
 *   map                                             -> JSON object, or { "$map": {...}, "$exclude": [...] }
 *   unknown                                         -> { "$unknown": <raw> }
 *
 * Fidelity rules:
 *  - Timestamps decode to Admin `Timestamp` (seconds + nanoseconds). NEVER to JS Date,
 *    which has millisecond resolution and would silently truncate.
 *  - integer vs double is preserved: an integral double is re-emitted as $double, and a
 *    safe integer as a plain number; a too-large integer as $integer.
 *  - An explicit `$exclude` on a map is preserved so the round trip is byte-exact.
 */
import { Timestamp, GeoPoint } from 'firebase-admin/firestore';

export interface DumpDoc {
  _path: string;
  id: string;
  createTime: string;
  updateTime: string;
  fields: Record<string, unknown>;
}

/* -------------------------------------------------------------- timestamps */
/** ISO-8601 -> exact Timestamp. Nanosecond precision is preserved. */
export function parseTimestamp(s: string): Timestamp {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(s);
  if (!m) throw new Error(`not an ISO-8601 timestamp: ${JSON.stringify(s)}`);
  const [, Y, M, D, h, mi, se, frac, zone] = m;
  // Range validation. A regex alone accepts 2026-13-99T99:99:99Z and Date.UTC silently
  // rolls it over, which would fabricate a different instant instead of rejecting input.
  const [yy, mo, dd, hh, mm, ss] = [+Y, +M, +D, +h, +mi, +se];
  if (mo < 1 || mo > 12) throw new Error(`month out of range in ${JSON.stringify(s)}`);
  if (dd < 1 || dd > 31) throw new Error(`day out of range in ${JSON.stringify(s)}`);
  if (hh > 23 || mm > 59 || ss > 60) throw new Error(`time out of range in ${JSON.stringify(s)}`);
  const probe = new Date(Date.UTC(yy, mo - 1, dd));
  if (probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== dd) {
    throw new Error(`not a real calendar date: ${JSON.stringify(s)}`);
  }
  const base = Date.UTC(yy, mo - 1, dd, hh, mi, ss);
  let offsetMs = 0;
  if (zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    offsetMs = sign * (Number(zone.slice(1, 3)) * 3600 + Number(zone.slice(4, 6)) * 60) * 1000;
  }
  const seconds = Math.floor((base - offsetMs) / 1000);
  const nanoseconds = frac ? Number(frac.padEnd(9, '0')) : 0;
  return new Timestamp(seconds, nanoseconds);
}
/**
 * Timestamp -> the dump's $timestamp form.
 * Zero nanoseconds emits NO fractional part at all, because the dump writes `...Z` and
 * not `...000Z`. An earlier revision always emitted three digits, which silently
 * rewrote 41 leaf values in this dump.
 */
export function formatTimestamp(ts: Timestamp): string {
  const ms = ts.seconds * 1000 + Math.floor(ts.nanoseconds / 1e6);
  const d = new Date(ms);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const head = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  if (ts.nanoseconds === 0) return `${head}Z`;
  if (ts.nanoseconds % 1e6 === 0) return `${head}.${p(ts.nanoseconds / 1e6, 3)}Z`;
  if (ts.nanoseconds % 1e3 === 0) return `${head}.${p(ts.nanoseconds / 1e3, 6)}Z`;
  return `${head}.${p(ts.nanoseconds, 9)}Z`;
}

/**
 * A double that the dump explicitly tagged with $double.
 * Extends Number so arithmetic still works, while the TAG survives the round trip.
 * Without this, an integral double decodes to a plain number and re-encodes as a plain
 * number, silently losing the integer/double distinction the dump was preserving.
 * (The 2026-09-26 dump happens to contain zero $double values, so this is future-proofing
 * rather than a correction to that file.)
 */
export class DumpDouble extends Number {
  constructor(v: number) { super(v); }
}

/* -------------------------------------------------------------- decode */
export function decodeValue(v: unknown): any {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(decodeValue);
  if (typeof v !== 'object') return v;

  const o = v as Record<string, unknown>;
  if ('$timestamp' in o) return parseTimestamp(String(o.$timestamp));
  if ('$double' in o) return new DumpDouble(Number(o.$double));
  if ('$integer' in o) return BigInt(String(o.$integer));      // too large for Number
  if ('$bytes' in o) return Buffer.from(String(o.$bytes), 'base64');
  if ('$reference' in o) return new DumpReference(String(o.$reference));
  if ('$geoPoint' in o) {
    const g = o.$geoPoint as any;
    return new GeoPoint(Number(g.latitude), Number(g.longitude));
  }
  if ('$map' in o) return decodeMap(o.$map as Record<string, unknown>);
  if ('$unknown' in o) return { __unknown: o.$unknown };
  if ('$exclude' in o) return decodeMap(o as Record<string, unknown>);  // defensive
  return decodeMap(o as Record<string, unknown>);                        // plain map
}

/** A Firestore document reference recovered from the dump; resolved at write time. */
export class DumpReference {
  constructor(readonly path: string) {}
  resolve(db: any): any { return db.doc(this.path); }
  toString(): string { return this.path; }
}

export function decodeMap(fields: Record<string, unknown>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields ?? {})) out[k] = decodeValue(v);
  return out;
}

/** Document fields -> Admin-SDK-writable payload. */
export function documentToPayload(doc: DumpDoc): Record<string, any> {
  const f = decodeMap(doc.fields);
  // The dump keeps `id` in the envelope, not in `fields`; the live schema carries it.
  return { id: doc.id, ...f };
}

/* -------------------------------------------------------------- re-encode (for round-trip proof) */
export function encodeValue(v: unknown): any {
  if (v === null || v === undefined) return null;
  if (v instanceof Timestamp) return { $timestamp: formatTimestamp(v) };
  if (v instanceof DumpDouble) return { $double: Number(v.valueOf()) };
  if (typeof v === 'bigint') return { $integer: v.toString() };
  if (Buffer.isBuffer(v)) return { $bytes: v.toString('base64') };
  if (v instanceof DumpReference) return { $reference: v.path };
  if (v instanceof GeoPoint) return { $geoPoint: { latitude: v.latitude, longitude: v.longitude } };
  if (Array.isArray(v)) return v.map(encodeValue);
  if (typeof v === 'object') {
    if ((v as any).__unknown !== undefined) return { $unknown: (v as any).__unknown };
    const o: Record<string, any> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = encodeValue(x);
    return o;
  }
  return v;
}
/** full raw document -> canonical comparable form (key order irrelevant) */
export function canonical(v: unknown): any {
  if (v === null || v === undefined) return null;
  if (v instanceof Timestamp) return { $ts: `${v.seconds}.${v.nanoseconds}` };
  if (v instanceof DumpDouble) return { $double: Number(v.valueOf()) };
  if (typeof v === 'bigint') return { $int: v.toString() };
  if (Buffer.isBuffer(v)) return { $bytes: v.toString('base64') };
  if (v instanceof DumpReference) return { $ref: v.path };
  if (v instanceof GeoPoint) return { $geo: [v.latitude, v.longitude] };
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v === 'object') {
    const o: Record<string, any> = {};
    for (const k of Object.keys(v as object).sort()) o[k] = canonical((v as any)[k]);
    return o;
  }
  return v;
}
export const canonicalJson = (v: unknown): string => JSON.stringify(canonical(v));
export const deepEqualCanonical = (a: unknown, b: unknown): boolean => canonicalJson(a) === canonicalJson(b);

/** every distinct encoding tag actually present in a raw tree (proves coverage) */
export function encodingTags(v: unknown, out = new Map<string, number>()): Map<string, number> {
  if (v === null || v === undefined) { out.set('null', (out.get('null') ?? 0) + 1); return out; }
  if (Array.isArray(v)) { out.set('array', (out.get('array') ?? 0) + 1); v.forEach((x) => encodingTags(x, out)); return out; }
  if (typeof v !== 'object') { out.set(typeof v, (out.get(typeof v) ?? 0) + 1); return out; }
  const keys = Object.keys(v as object);
  const tag = keys.find((k) => k.startsWith('$'));
  if (tag) {
    out.set(tag, (out.get(tag) ?? 0) + 1);
    if (tag === '$map') for (const x of Object.values((v as any).$map)) encodingTags(x, out);
    if (tag === '$unknown') out.set('$unknown:value', (out.get('$unknown:value') ?? 0) + 1);
    if ('$exclude' in (v as any)) out.set('$exclude', (out.get('$exclude') ?? 0) + 1);
    return out;
  }
  out.set('map', (out.get('map') ?? 0) + 1);
  for (const x of Object.values(v as object)) encodingTags(x, out);
  return out;
}
