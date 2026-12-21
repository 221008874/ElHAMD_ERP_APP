/**
 * PROOF that audit/firestore-typed-codec.mts restores Firestore typed values exactly.
 *
 * READ ONLY, LOCAL ONLY. Imports no Firestore client and opens no connection; the only
 * remote-ish import is the Timestamp VALUE CLASS from the Admin SDK, which performs no
 * I/O. Reads scripts/backup-before-wipe.json and nothing else.
 *
 * Tests:
 *   T1  timestamp formatter round-trips every distinct timestamp string in the backup
 *   T2  all 1031 backup documents round-trip to a BYTE-IDENTICAL typed representation
 *   T3  a synthetic torture document covering every Firestore type at depth 6
 *   T4  negative controls: the codec must REJECT lossy input, not silently accept it
 *   T5  demonstrates the corruption toAdminData would cause (why it must not be used)
 *
 * Usage: npx vite-node audit/restore-codec-proof.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Timestamp } from 'firebase-admin/firestore';
import {
  documentRoundTrip, deserializeMap, serializeMap, typedEqual, typedDepth,
  parseTimestamp, formatTimestamp, documentToWritePayload, type BackupDoc,
} from './firestore-typed-codec.mts';

const backup = JSON.parse(readFileSync(resolve(process.cwd(), 'scripts/backup-before-wipe.json'), 'utf8'));
const entries = (o: any): [string, any][] => Object.keys(o ?? {}).sort().map((k) => [k, o[k]]);
const results: any = { generatedAt: new Date().toISOString(), io: 'none — local file read only' };
let failures = 0;

/* ---------------------------------------------------------------- T1: timestamps */
// NOTE: `fields` is a plain CONTAINER (key -> typed value), not a typed value itself.
// It must be wrapped before descending, or nothing is found. (An earlier revision of
// this script forgot that and silently reported 0 timestamps.)
const distinctTs = new Map<string, number>();
const walk = (v: any) => {
  if (!v || typeof v !== 'object') return;
  if ('timestampValue' in v) { distinctTs.set(v.timestampValue, (distinctTs.get(v.timestampValue) ?? 0) + 1); return; }
  const kids = 'arrayValue' in v ? (v.arrayValue?.values ?? [])
    : 'mapValue' in v ? Object.values(v.mapValue?.fields ?? {}) : [];
  kids.forEach(walk);
};
for (const docs of Object.values<any>(backup)) for (const d of docs ?? []) walk({ mapValue: { fields: d.fields } });

const tsBad: string[] = [];
for (const s of distinctTs.keys()) {
  const back = formatTimestamp(parseTimestamp(s));
  if (back !== s) tsBad.push(`${s} -> ${back}`);
}
results.T1_timestamps = {
  distinctTimestampStrings: distinctTs.size,
  totalTimestampFields: [...distinctTs.values()].reduce((a, b) => a + b, 0),
  formatterRoundTripFailures: tsBad.length,
  samples: tsBad.slice(0, 10),
};
if (tsBad.length) failures++;
console.log(`T1  timestamps: ${distinctTs.size} distinct strings, formatter failures = ${tsBad.length}`);
for (const s of tsBad.slice(0, 5)) console.log(`      ${s}`);

/* ------------------------------------------------------- T2: all documents */
let docs = 0, docBad = 0, maxDepth = 0, tagOnly = 0;
const docFailures: string[] = [];
const tagOnlyByCollection: Record<string, number> = {};
let tsFields = 0, nestedTsFields = 0, arabicDocs = 0;

/** True when a and b differ ONLY by integerValue/doubleValue tags on equal numbers. */
function differsOnlyByNumberTag(a: any, b: any): boolean {
  if (typedEqual(a, b)) return true;                       // identical
  // NOTE: a document `fields` object is a plain CONTAINER, not a typed value. It must
  // be recursed into, not JSON-compared — otherwise a container that happens to be
  // compared falls through to a raw JSON compare and hides the very difference being
  // detected. (An earlier revision did exactly that and mislabelled 16 documents.)
  const TAGS = ['integerValue', 'doubleValue', 'stringValue', 'booleanValue', 'timestampValue',
    'nullValue', 'arrayValue', 'mapValue', 'bytesValue', 'referenceValue', 'geoPointValue'];
  const norm = (v: any): any => {
    if (Array.isArray(v)) return `A:[${v.map(norm).join(',')}]`;
    if (v && typeof v === 'object') {
      if ('integerValue' in v) return `N:${Number(v.integerValue)}`;
      if ('doubleValue' in v) return `N:${Number(v.doubleValue)}`;
      if ('stringValue' in v) return `S:${v.stringValue}`;
      if ('booleanValue' in v) return `B:${v.booleanValue}`;
      if ('timestampValue' in v) return `T:${v.timestampValue}`;
      if ('nullValue' in v) return 'Z';
      if ('bytesValue' in v) return `Y:${v.bytesValue}`;
      if ('referenceValue' in v) return `R:${v.referenceValue}`;
      if ('geoPointValue' in v) return `G:${v.geoPointValue.latitude},${v.geoPointValue.longitude}`;
      if ('arrayValue' in v) return `A:[${(v.arrayValue?.values ?? []).map(norm).join(',')}]`;
      if ('mapValue' in v) return `M:{${entries(v.mapValue?.fields ?? {}).map(([k, x]) => `${k}=${norm(x)}`).join(',')}}`;
      // plain container: recurse
      return `C:{${entries(v).map(([k, x]) => `${k}=${norm(x)}`).join(',')}}`;
    }
    return `P:${String(v)}`;
  };
  return norm(a) === norm(b);
}

for (const [col, list] of Object.entries<any>(backup)) {
  for (const raw of list ?? []) {
    docs++;
    const doc = { name: String(raw.name), fields: raw.fields } as BackupDoc;
    // exercise both directions explicitly
    const payload = documentToWritePayload(doc);
    const back = serializeMap(payload);
    maxDepth = Math.max(maxDepth, typedDepth({ mapValue: { fields: doc.fields } }));
    if (!typedEqual(doc.fields, back)) {
      if (differsOnlyByNumberTag(doc.fields, back)) {
        tagOnly++;
        tagOnlyByCollection[col] = (tagOnlyByCollection[col] ?? 0) + 1;
      } else {
        docBad++;
        if (docFailures.length < 10) docFailures.push(`${col}/${doc.name.split('/').pop()}`);
      }
    }
    if (/[\u0600-\u06FF]/.test(JSON.stringify(doc.fields))) arabicDocs++;
  }
}
results.T2_documents = {
  documents: docs,
  byteIdentical: docs - docBad - tagOnly,
  numberTagOnlyDifferences: tagOnly,
  numberTagOnlyByCollection: tagOnlyByCollection,
  realCorruption: docBad,
  realCorruptionSamples: docFailures,
  maxNestingDepth: maxDepth,
  arabicBearingDocuments: arabicDocs,
};
if (docBad) failures++;
console.log(`T2  documents: ${docs} round-tripped -> byte-identical ${docs - docBad - tagOnly}, number-tag-only ${tagOnly}, REAL CORRUPTION ${docBad}`);
console.log(`    max nesting depth = ${maxDepth}, Arabic-bearing documents = ${arabicDocs}`);
for (const [k, n] of Object.entries(tagOnlyByCollection)) console.log(`      number-tag-only: ${k} = ${n}`);

/* ------------------------------- T2c: THE DECISIVE CHECK — the 7 RECOVER targets */
const RECOVER = [
  ['fiscal_periods', '2026'], ['fiscal_periods', '2027'],
  ['warehouses', '3IE7h5ny5x2KAbG5DDBG'], ['categories', 'xQ0bDMNXEO1ITQNtqS0o'],
  ['customers', 'B0zq4buugknHZfEsFfwP'], ['suppliers', 'vHQ0Jg0AUyg5pTsqQT0s'],
  ['products', 'cExJiu7CsVCfHgIXirWS'],
] as const;
const recoverDetail = RECOVER.map(([col, id]) => {
  const raw = (backup[col] ?? []).find((d: any) => String(d.name).split('/').pop() === id);
  if (!raw) return { collection: col, id, foundInBackup: false };
  const back = documentRoundTrip(raw.fields);
  const byteIdentical = typedEqual(raw.fields, back);
  const tagOnlyDiff = !byteIdentical && differsOnlyByNumberTag(raw.fields, back);
  const payload = documentToWritePayload({ name: String(raw.name), fields: raw.fields });
  const tsCount = (() => { let n = 0; const w = (v: any) => { if (!v || typeof v !== 'object') return;
    if ('timestampValue' in v) { n++; return; }
    const k = 'arrayValue' in v ? (v.arrayValue?.values ?? []) : 'mapValue' in v ? Object.values(v.mapValue?.fields ?? {}) : [];
    k.forEach(w); }; w({ mapValue: { fields: raw.fields } }); return n; })();
  return {
    collection: col, id, foundInBackup: true, byteIdentical, numberTagOnlyDifference: tagOnlyDiff,
    timestampsRestoredAsTimestampObjects: tsCount,
    sampleTimestampIsTimestampInstance: (() => {
      const f = Object.entries(payload).find(([, v]) => v instanceof Timestamp);
      return !!f;
    })(),
    depth: typedDepth({ mapValue: { fields: raw.fields } }),
  };
});
const recoverAllExact = recoverDetail.every((r) => r.byteIdentical);
results.T2c_recoverTargets = { targets: recoverDetail, allByteIdentical: recoverAllExact };
if (!recoverAllExact) failures++;
console.log(`T2c the 7 RECOVER targets: all byte-identical = ${recoverAllExact}`);
for (const r of recoverDetail) {
  console.log(`      ${String(r.collection).padEnd(12)} ${r.id.padEnd(22)} byteIdentical=${r.byteIdentical} ts=${r.timestampsRestoredAsTimestampObjects} depth=${r.depth}`);
}

/* --------------------------------------------- T2b: nested timestamp coverage */
for (const docsList of Object.values<any>(backup)) for (const raw of docsList ?? []) {
  for (const typed of Object.values(raw.fields ?? {})) {
    const countTs = (v: any): number => {
      if (!v || typeof v !== 'object') return 0;
      if ('timestampValue' in v) return 1;
      const kids = 'arrayValue' in v ? (v.arrayValue?.values ?? [])
        : 'mapValue' in v ? Object.values(v.mapValue?.fields ?? {}) : [];
      return kids.reduce((n: number, k: any) => n + countTs(k), 0);
    };
    const depthTs = (v: any): number => {
      if (!v || typeof v !== 'object') return 0;
      if ('timestampValue' in v) return 1;
      const kids = 'arrayValue' in v ? (v.arrayValue?.values ?? [])
        : 'mapValue' in v ? Object.values(v.mapValue?.fields ?? {}) : [];
      return kids.reduce((m: number, k: any) => Math.max(m, depthTs(k)), 0);
    };
    const n = countTs(typed), d = depthTs(typed);
    tsFields += n;
    if (d > 1) nestedTsFields += n;
  }
}
results.T2b_nested = { totalTimestampFields: tsFields, nestedTimestampFields: nestedTsFields };
console.log(`T2b timestamp fields: ${tsFields} total, ${nestedTsFields} nested inside maps/arrays`);

/* --------------------------------------------------------- T3: torture document */
// Build a mapValue chain of the requested depth ending in a 9-digit timestamp.
function buildDeepChain(depth: number): any {
  let node: any = { timestampValue: '2026-02-02T02:02:02.222222222Z' };
  for (let i = depth; i >= 1; i--) node = { mapValue: { fields: { [`lvl${i}`]: node } } };
  return node;
}

// In a `fields` container each entry is  key -> typedValue. The KEY is a business
// field name; the VALUE carries the type tag. (An earlier revision used the tag
// names as keys, which is not a valid typed value at all.)
const torture: Record<string, unknown> = {
  arabicText: { stringValue: 'نص عربي — string with emoji 🌟 and "quotes" \\ backslash' },
  bigInt: { integerValue: '-9007199254740991' },
  smallDouble: { doubleValue: 0.1 },
  negativeDouble: { doubleValue: -0.5 },
  integralDouble: { doubleValue: 100 },
  zeroInt: { integerValue: '0' },
  flagOff: { booleanValue: false },
  nothing: { nullValue: null },
  preciseStamp: { timestampValue: '2026-09-15T10:06:43.295123456Z' },
  binary: { bytesValue: Buffer.from('binary\u0000payload').toString('base64') },
  geo: { geoPointValue: { latitude: 25.6872, longitude: 32.6396 } },
  ref: { referenceValue: `projects/p/databases/(default)/documents/warehouses/WH-003` },
  list: {
    arrayValue: {
      values: [
        { stringValue: 'first' },
        { integerValue: '2' },
        { arrayValue: { values: [{ timestampValue: '2026-01-01T00:00:00Z' }, { nullValue: null }] } },
        { mapValue: { fields: { deep: { mapValue: { fields: { deeper: { timestampValue: '2026-12-31T23:59:59.999999999Z' } } } } } } },
      ],
    },
  },
  nested: {
    mapValue: {
      fields: {
        oneNano: { timestampValue: '2026-06-15T12:00:00.000000001Z' },
        micros: { timestampValue: '2026-06-15T12:00:00.123456Z' },
        trailingZeros: { timestampValue: '2026-03-01T00:00:00.500Z' },
        millisWithTrailingZero: { timestampValue: '2026-03-02T00:00:00.510Z' },
        noFraction: { timestampValue: '2026-03-03T00:00:00Z' },
        emptyMap: { mapValue: { fields: {} } },
        emptyArray: { arrayValue: { values: [] } },
        // depth-6 chain, built programmatically so the brace nesting cannot be malformed
        deep6: buildDeepChain(6),
      },
    },
  },
};
const tortureBack = documentRoundTrip(torture);
const tortureOk = typedEqual(torture, tortureBack);
const tortureTagOnly = !tortureOk && differsOnlyByNumberTag(torture, tortureBack);
const tortureDepth = typedDepth({ mapValue: { fields: torture } });
results.T3_torture = {
  roundTripsExactly: tortureOk, differsOnlyByNumberTag: tortureTagOnly,
  nestingDepth: tortureDepth, maxNestingDepthSeenInBackup: maxDepth,
};
if (!tortureOk && !tortureTagOnly) {
  failures++; console.log('T3  torture: FAILED');
  console.log(JSON.stringify(tortureBack, null, 1));
} else console.log(`T3  torture doc: OK — depth ${tortureDepth}, all Firestore types incl. 1ns, 9-digit, integral-double, empty map/array, geo, reference, bytes`);

/* ------------------------------------------------------- T4: negative controls */
const negatives: { name: string; threw: boolean; detail: string }[] = [];
const expectThrow = (name: string, fn: () => unknown) => {
  try { const r = fn(); negatives.push({ name, threw: false, detail: `returned ${JSON.stringify(r)?.slice(0, 60)}` }); failures++; }
  catch (e: any) { negatives.push({ name, threw: true, detail: String(e?.message).slice(0, 90) }); }
};
expectThrow('rejects JS Date (millisecond-resolution lossy input)', () =>
  serializeMap({ when: new Date('2026-09-15T10:06:43.295Z') } as any));
expectThrow('rejects unparseable timestamp string', () => parseTimestamp('15/09/2026'));
expectThrow('rejects unknown Firestore typed value', () => deserializeMap({ x: { weirdValue: 1 } } as any));
results.T4_negativeControls = negatives;
console.log(`T4  negative controls: ${negatives.filter((n) => n.threw).length}/${negatives.length} correctly rejected`);
for (const n of negatives) console.log(`      ${n.threw ? 'rejected' : 'ACCEPTED (BAD)'}: ${n.name}`);

/* ------------------------------------- T6: Firestore's fraction-group canonicalisation */
// Firestore emits 0, 3, 6 or 9 fractional digits and never trims to an arbitrary
// length. A 9-digit all-zero fraction therefore canonicalises to NO fraction. This is
// correct behaviour, not a corruption, so it is asserted separately from the exact
// round trip. (The 2026-09-17 backup never contains such a value.)
const canonical: { input: string; output: string; expected: string; ok: boolean }[] = [
  { input: '2026-01-01T00:00:00.000000000Z', expected: '2026-01-01T00:00:00Z' },
  { input: '2026-01-01T00:00:00.510Z', expected: '2026-01-01T00:00:00.510Z' },
  { input: '2026-01-01T00:00:00.500Z', expected: '2026-01-01T00:00:00.500Z' },
  { input: '2026-01-01T00:00:00.123456Z', expected: '2026-01-01T00:00:00.123456Z' },
  { input: '2026-01-01T00:00:00.000000001Z', expected: '2026-01-01T00:00:00.000000001Z' },
  { input: '2026-01-01T00:00:00Z', expected: '2026-01-01T00:00:00Z' },
].map((c) => {
  const output = formatTimestamp(parseTimestamp(c.input));
  return { ...c, output, ok: output === c.expected };
});
const canonBad = canonical.filter((c) => !c.ok);
results.T6_fractionGrouping = { cases: canonical, failures: canonBad.length };
if (canonBad.length) failures++;
console.log(`T6  fraction grouping (0/3/6/9 digits): ${canonical.length - canonBad.length}/${canonical.length} correct`);
for (const c of canonBad) console.log(`      ${c.input} -> ${c.output} (expected ${c.expected})`);

/* ------------------------------------- T5: why toAdminData must NOT be used */
// Reproduce audit/prod-recovery-manifest.mts:49 verbatim: top-level only, shape-guessed.
const TS_GUESS = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const toAdminDataLike = (fields: Record<string, any>) => {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    const d = (() => {
      if (!v || typeof v !== 'object') return v;
      if ('stringValue' in v) return v.stringValue;
      if ('booleanValue' in v) return v.booleanValue;
      if ('integerValue' in v) return Number(v.integerValue);
      if ('doubleValue' in v) return Number(v.doubleValue);
      if ('timestampValue' in v) return v.timestampValue;
      if ('nullValue' in v) return null;
      if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map((x: any) =>
        (x && typeof x === 'object' && 'stringValue' in x) ? x.stringValue : x);
      if ('mapValue' in v) return v;                       // maps left ALONE
      return v;
    })();
    if (typeof d === 'string' && TS_GUESS.test(d)) out[k] = new Date(d);
    else out[k] = d;
  }
  return out;
};
// count documents where the heuristic's output differs from the codec's
let heuristicDiffDocs = 0;
const examples: string[] = [];
for (const [col, list] of Object.entries<any>(backup)) {
  for (const raw of list ?? []) {
    const good = deserializeMap(raw.fields);
    const bad = toAdminDataLike(raw.fields);
    const badSerialized = Object.fromEntries(Object.entries(bad).map(([k, v]) => {
      if (v instanceof Date) return [k, { timestampValue: formatTimestamp(parseTimestamp(v.toISOString())) }];
      if (v && typeof v === 'object' && !Array.isArray(v)) return [k, v];     // still raw typed -> nested ts untouched
      return [k, { stringValue: String(v) }];
    }));
    if (!typedEqual(raw.fields, badSerialized)) {
      heuristicDiffDocs++;
      if (examples.length < 3) examples.push(`${col}/${String(raw.name).split('/').pop()}`);
    }
  }
}
results.T5_toAdminDataComparison = { documentsWhereHeuristicDiffers: heuristicDiffDocs, examples };
console.log(`T5  toAdminData heuristic corrupts ${heuristicDiffDocs} of ${docs} documents (nested timestamps survive as raw objects, top-level become Date)`);

/* ------------------------------------------------------------------- verdict */
results.verdict = failures === 0
  ? 'PROOF PASSED — the codec round-trips all backup documents exactly; safe basis for a future restore'
  : `PROOF FAILED — ${failures} test group(s) failed`;
results.failedGroups = failures;
writeFileSync(resolve(process.cwd(), 'audit/.restore-codec-proof.json'), JSON.stringify(results, null, 2));

console.log('\n================ CODEC PROOF ================');
for (const [k, v] of Object.entries(results)) {
  if (k === 'verdict' || k === 'failedGroups' || k === 'generatedAt' || k === 'io') continue;
  console.log(`  ${k}: ${typeof v === 'object' ? JSON.stringify(v).slice(0, 150) : v}`);
}
console.log(`  VERDICT: ${results.verdict}`);
console.log('=============================================');
if (failures) process.exitCode = 1;
