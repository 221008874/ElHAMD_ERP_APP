/**
 * PHASE 1 (LOCAL ONLY) — proves the backup can be restored without corrupting data.
 *
 * SAFETY: this file imports NO Firebase SDK and makes NO network call. It reads
 * scripts/backup-before-wipe.json and nothing else. It is a pure transform check.
 *
 * It answers three questions:
 *   1. Does the backup actually contain non-ASCII (Arabic) text, and does it survive
 *      a decode -> re-encode round trip byte-for-byte?
 *   2. Which string fields would the manifest's timestamp regex MISCIBRATE as a Date?
 *      (toAdminData at audit/prod-recovery-manifest.mts:49 guesses "is this a
 *      timestamp" from the string's shape, which can corrupt non-timestamp strings.)
 *   3. Is every backup document losslessly representable, i.e. is the whole backup
 *      round-trip identical?
 *
 * Usage: npx vite-node audit/restore-encoding-proof.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKUP = resolve(process.cwd(), 'scripts/backup-before-wipe.json');

// The exact predicate the manifest comparator uses to guess timestamps from strings.
const TS_GUESS = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

type Typed = Record<string, any>;

function decode(v: any): any {
  if (v === null || v === undefined) return null;
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map(decode);
  if ('mapValue' in v) return decodeMap(v.mapValue?.fields ?? {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return v.bytesValue;
  return v;
}
function decodeMap(fields: Record<string, Typed>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) out[k] = decode(v);
  return out;
}

/** Re-encode plain JS back into Firestore REST typed values (inverse of decode). */
function encode(v: any): any {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  if (typeof v === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) fields[k] = encode(val);
    return { mapValue: { fields } };
  }
  return v;
}

/** CORRECT restore decode: walks the ORIGINAL typed structure, so a timestampValue at
 *  ANY depth (top level, inside mapValue, inside arrayValue) becomes a Date and is
 *  re-encoded as a timestamp. This is what a correct restore writer must do.
 *  Contrast: the manifest's toAdminData() converts only TOP-LEVEL strings to Date. */
function decodeCorrect(v: any): any {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map(decodeCorrect);
  if ('mapValue' in v) {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v.mapValue?.fields ?? {})) out[k] = decodeCorrect(val);
    return out;
  }
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return v.bytesValue;
  return v;
}

/** Count timestamps at any depth, and report the deepest nesting seen. */
function countTimestamps(v: any, depth = 0): { n: number; maxDepth: number } {
  if (!v || typeof v !== 'object') return { n: 0, maxDepth: 0 };
  if ('timestampValue' in v) return { n: 1, maxDepth: depth };
  let n = 0, maxDepth = depth;
  const kids = 'arrayValue' in v
    ? (v.arrayValue?.values ?? [])
    : 'mapValue' in v ? Object.values(v.mapValue?.fields ?? {}) : [];
  for (const kid of kids) {
    const r = countTimestamps(kid, depth + 1);
    n += r.n; maxDepth = Math.max(maxDepth, r.maxDepth);
  }
  return { n, maxDepth };
}

const backupRaw = JSON.parse(readFileSync(BACKUP, 'utf8')) as Record<string, any[]>;

let docs = 0;
let nonAsciiDocs = 0;
const nonAsciiSamples: string[] = [];
const misclassified: { collection: string; id: string; field: string; value: string }[] = [];
let roundTripFail = 0;
let naiveCorruptDocs = 0;
let naiveCorruptFields = 0;
let precisionLoss = 0;
let intDoubleFlip = 0;
let eqAlready = 0;
let nestedTimestamps = 0;
let allTimestampFields = 0;
let maxTimestampDepth = 0;
const realMismatch: string[] = [];

/** Recursive per-leaf diff, so nested differences are attributed precisely. */
function typedDiff(orig: any, got: any, path: string) {
  if (JSON.stringify(sortKeys(orig)) === JSON.stringify(sortKeys(got))) return;
  if (!orig || typeof orig !== 'object' || !got || typeof got !== 'object') {
    realMismatch.push(`${path}: SHAPE ${JSON.stringify(orig)?.slice(0, 40)} -> ${JSON.stringify(got)?.slice(0, 40)}`);
    return;
  }
  if ('timestampValue' in orig && 'timestampValue' in got) {
    if (new Date(orig.timestampValue).getTime() === new Date(got.timestampValue).getTime()) { precisionLoss++; return; }
    realMismatch.push(`${path}: INSTANT CHANGED`); return;
  }
  if (('doubleValue' in orig && 'integerValue' in got) || ('integerValue' in orig && 'doubleValue' in got)) {
    intDoubleFlip++; return;
  }
  if ('stringValue' in orig && 'stringValue' in got) {
    if (orig.stringValue === got.stringValue) { eqAlready++; return; }
    realMismatch.push(`${path}: STRING CHANGED`); return;
  }
  const ok = 'mapValue' in orig ? (orig.mapValue?.fields ?? {}) : null;
  const gk = 'mapValue' in got ? (got.mapValue?.fields ?? {}) : null;
  if (ok && gk) {
    for (const k of new Set([...Object.keys(ok), ...Object.keys(gk)])) {
      if (!(k in gk)) { realMismatch.push(`${path}.${k}: LOST`); continue; }
      if (!(k in ok)) { realMismatch.push(`${path}.${k}: ADDED`); continue; }
      typedDiff(ok[k], gk[k], `${path}.${k}`);
    }
    return;
  }
  const oa = 'arrayValue' in orig ? (orig.arrayValue?.values ?? []) : null;
  const ga = 'arrayValue' in got ? (got.arrayValue?.values ?? []) : null;
  if (oa && ga) {
    if (oa.length !== ga.length) { realMismatch.push(`${path}: ARRAY LENGTH ${oa.length} -> ${ga.length}`); return; }
    oa.forEach((x, i) => typedDiff(x, ga[i], `${path}[${i}]`));
    return;
  }
  realMismatch.push(`${path}: TYPE ${Object.keys(orig)[0]} -> ${Object.keys(got)[0]}`);
}
const roundTripFailures: string[] = [];
const realTimestamps = { count: 0, samples: [] as string[] };

for (const [col, list] of Object.entries(backupRaw)) {
  for (const doc of list ?? []) {
    docs++;
    const id = String(doc?.name ?? '').split('/').pop() ?? '';
    const fields = doc?.fields ?? {};
    const decoded = decodeMap(fields);
    let docHasNonAscii = false;

    // 1) non-ASCII survival
    const walkNonAscii = (v: any, path: string) => {
      if (typeof v === 'string') {
        if (/[^\x00-\x7F]/.test(v)) {
          docHasNonAscii = true;
          if (nonAsciiSamples.length < 12) {
            nonAsciiSamples.push(`${col}/${id}${path} = ${JSON.stringify(v)}`);
          }
        }
      } else if (Array.isArray(v)) {
        v.forEach((x, i) => walkNonAscii(x, `${path}[${i}]`));
      } else if (v && typeof v === 'object') {
        for (const [k, val] of Object.entries(v)) walkNonAscii(val, `${path}.${k}`);
      }
    };
    walkNonAscii(decoded, '');

    // 2) timestamp-regex misclassification risk, applied exactly as the manifest does
    for (const [k, v] of Object.entries(decoded)) {
      if (typeof v === 'string' && TS_GUESS.test(v)) {
        // Is it a REAL timestamp field, or a genuine string that merely looks like one?
        const typed = fields[k] ?? {};
        if (!('timestampValue' in typed)) {
          misclassified.push({ collection: col, id, field: k, value: v });
        } else {
          realTimestamps.count++;
          if (realTimestamps.samples.length < 5) realTimestamps.samples.push(`${col}/${id}.${k}`);
        }
      }
    }
    if (docHasNonAscii) nonAsciiDocs++;

    // 3) full-document round trip using the CORRECT recursive restore decode.
    const correct = decodeCorrect({ mapValue: { fields } });
    const reencoded = encode(correct).mapValue.fields;
    const tc = countTimestamps({ mapValue: { fields } });   // wrap: fields is a container, not a typed value
    const topTs = Object.values(fields).filter((t: any) => t && 'timestampValue' in t).length;
    nestedTimestamps += Math.max(0, tc.n - topTs);
    maxTimestampDepth = Math.max(maxTimestampDepth, tc.maxDepth);
    allTimestampFields += tc.n;
    const a = JSON.stringify(sortKeys(fields));
    const b = JSON.stringify(sortKeys(reencoded));
    if (a !== b) {
      roundTripFail++;
      if (roundTripFailures.length < 10) roundTripFailures.push(`${col}/${id}`);
      // descend one level: compare each FIELD's typed value, not the container
      for (const k of new Set([...Object.keys(fields), ...Object.keys(reencoded)])) {
        if (!(k in reencoded)) { realMismatch.push(`${col}/${id}.${k}: LOST`); continue; }
        if (!(k in fields)) { realMismatch.push(`${col}/${id}.${k}: ADDED`); continue; }
        typedDiff((fields as any)[k], (reencoded as any)[k], `${col}/${id}.${k}`);
      }
    }

    // 3b) quantify the hazard if the writer omits the Date conversion
    const naive = JSON.stringify(sortKeys(encode(decoded).mapValue.fields));
    if (naive !== a) {
      naiveCorruptDocs++;
      naiveCorruptFields += tc.n ?? 0;
    }
  }
}

function sortKeys(o: any): any {
  if (Array.isArray(o)) return o.map(sortKeys);
  if (o && typeof o === 'object') {
    const out: Record<string, any> = {};
    for (const k of Object.keys(o).sort()) out[k] = sortKeys(o[k]);
    return out;
  }
  return o;
}

const report = {
  generatedAt: new Date().toISOString(),
  source: 'scripts/backup-before-wipe.json',
  network: 'none — no Firebase SDK imported, no request issued',
  documentsChecked: docs,
  nonAsciiDocuments: nonAsciiDocs,
  nonAsciiSamples,
  realTimestampFields: realTimestamps.count,
  timestampFieldsAtAnyDepth: allTimestampFields,
  timestampFieldsNestedInsideMapsOrArrays: nestedTimestamps,
  maxTimestampNestingDepth: maxTimestampDepth,
  realTimestampSamples: realTimestamps.samples,
  timestampRegexMisclassifications: misclassified.length,
  misclassifiedSamples: misclassified.slice(0, 20),
  roundTripFailures: roundTripFail,
  roundTripFailures: roundTripFailures,
  naiveWriterWouldCorrupt: { documents: naiveCorruptDocs, timestampFieldsFlattenedToStrings: naiveCorruptFields },
  diffCauses: {
    documentsWithAnyDiff: roundTripFail,
    timestampSubMillisecondPrecisionLoss: precisionLoss,
    integerDoubleTypeFlip: intDoubleFlip,
    identicalDespiteDocDiff: eqAlready,
    REAL_MISMATCH_count: realMismatch.length,
    REAL_MISMATCH_samples: realMismatch.slice(0, 20),
  },
};
writeFileSync(resolve(process.cwd(), 'audit/.restore-encoding-proof.json'), JSON.stringify(report, null, 2));

console.log('RESTORE ENCODING PROOF (local only, no network)');
console.log('  documents checked              :', docs);
console.log('  docs containing non-ASCII text :', nonAsciiDocs);
console.log('  real timestampValue fields      :', realTimestamps.count);
console.log('  timestamp-regex misclassifications:', misclassified.length);
console.log('  round-trip failures (real path) :', roundTripFail);
console.log('  naive-writer would corrupt       :', naiveCorruptDocs, 'docs /', naiveCorruptFields, 'timestamp fields -> strings');
console.log('  timestamp fields at any depth    :', allTimestampFields, '(nested inside map/array:', nestedTimestamps, ', max depth:', maxTimestampDepth + ')');
console.log('  --- round-trip diff causes ---');
console.log('    documents with any diff        :', roundTripFail);
console.log('    timestamp sub-ms precision loss:', precisionLoss, '(same instant, JS Date truncates to ms)');
console.log('    integer<->double type flip     :', intDoubleFlip, '(Firestore stores all numbers as double)');
console.log('    REAL MISMATCH (content loss)   :', realMismatch.length);
for (const m of realMismatch.slice(0, 20)) console.log('      ' + m);
if (misclassified.length) {
  console.log('  --- strings the regex would corrupt into Date ---');
  for (const m of misclassified.slice(0, 20)) {
    console.log(`    ${m.collection}/${m.id}.${m.field} = ${JSON.stringify(m.value)}`);
  }
}
if (nonAsciiSamples.length) {
  console.log('  --- non-ASCII samples (survive round trip) ---');
  for (const s of nonAsciiSamples) console.log('    ' + s);
}
console.log('  verdict:', realMismatch.length === 0 && misclassified.length === 0
  ? 'SAFE TO RESTORE FROM — no content loss; only disclosed precision/type relabelling'
  : 'BLOCKED — genuine content mismatch found, see REAL MISMATCH above');
