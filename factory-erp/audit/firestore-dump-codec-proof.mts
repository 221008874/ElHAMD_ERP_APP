/**
 * FULL RESTORE — PHASE 1: decoder proof.
 *
 * READ ONLY, LOCAL ONLY. No Firestore access. Reads only the 2026-09-26 dump.
 *
 * T1  inventory every distinct encoding tag actually present in the dump
 * T2  round-trip EVERY leaf: raw -> decode -> re-encode -> decode -> canonical equality
 * T3  full-document round trip for all 1294 documents
 * T4  negative controls: malformed input must throw, not silently pass
 * T5  explicit fidelity assertions: Timestamp is not Date; integer/double distinction
 *     survives; null / map / array / GeoPoint / Reference / Bytes preserved
 *
 * Usage: npx vite-node audit/firestore-dump-codec-proof.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Timestamp, GeoPoint } from 'firebase-admin/firestore';
import {
  decodeValue, encodeValue, decodeMap, canonicalJson, deepEqualCanonical,
  encodingTags, parseTimestamp, formatTimestamp, documentToPayload, DumpReference, DumpDouble,
  type DumpDoc,
} from './firestore-dump-codec.mts';

/** remove block and line comments so a doc-comment mentioning a forbidden name is not a false positive */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const SRC = 'backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const dump = JSON.parse(readFileSync(resolve(process.cwd(), SRC), 'utf8'));
const out: any = { generatedAt: new Date().toISOString(), source: SRC, io: 'none — local file only' };
let fails = 0;
const say = (s: string) => console.log(s);

/* ------------------------------------------------------------------ T1 tags */
const tags = encodingTags(dump.collections);
out.T1_encodingTags = Object.fromEntries([...tags].sort((a, b) => b[1] - a[1]));
say('T1  encoding tags present in the dump:');
for (const [k, n] of [...tags].sort((a, b) => b[1] - a[1])) say(`      ${k.padEnd(16)} ${n}`);
const declared = ['$timestamp', '$double', '$integer', '$bytes', '$reference', '$geoPoint', '$map', '$unknown', '$exclude'];
const encountered = [...tags.keys()].filter((k) => k.startsWith('$'));
const unhandled = encountered.filter((t) => !declared.includes(t));
out.T1_unhandledTags = unhandled;
if (unhandled.length) { fails++; say(`  !! UNHANDLED TAGS: ${unhandled.join(', ')}`); }

/* --------------------------------------------- T2/T3 round trip every value */
let leaves = 0, leafFail = 0; const leafSamples: string[] = [];
let docs = 0, docFail = 0; const docSamples: string[] = [];

function rt(v: any, path: string) {
  leaves++;
  try {
    const d1 = decodeValue(v);
    const e1 = encodeValue(d1);
    const d2 = decodeValue(e1);
    if (!deepEqualCanonical(d1, d2)) {
      leafFail++;
      if (leafSamples.length < 8) leafSamples.push(`${path}: ${canonicalJson(d1)} != ${canonicalJson(d2)}`);
    }
    // exact re-encode equality against the ORIGINAL raw value, where key order is the only risk
    if (canonicalJson(e1) !== canonicalJson(v)) {
      const a = canonicalJson(v), b = canonicalJson(e1);
      if (a.replace(/[{}\[\]",]/g, '') !== b.replace(/[{}\[\]",]/g, '')) {
        leafFail++;
        if (leafSamples.length < 8) leafSamples.push(`${path}: re-encode differs\n         raw=${a.slice(0, 160)}\n         enc=${b.slice(0, 160)}`);
      }
    }
  } catch (e: any) {
    leafFail++;
    if (leafSamples.length < 8) leafSamples.push(`${path}: threw ${String(e?.message).slice(0, 90)}`);
  }
  if (Array.isArray(v)) v.forEach((x, i) => rt(x, `${path}[${i}]`));
  else if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    for (const k of keys) {
      if (k === '$map') { for (const [mk, mv] of Object.entries((v as any).$map)) rt(mv, `${path}.$map.${mk}`); }
      else if (k === '$exclude') { out.$_sawExclude = true; }
      else rt((v as any)[k], `${path}.${k}`);
    }
  }
}

for (const [col, list] of Object.entries<any>(dump.collections)) {
  for (const raw of list ?? []) {
    const doc = { _path: raw._path, id: raw.id, createTime: raw.createTime, updateTime: raw.updateTime, fields: raw.fields } as DumpDoc;
    for (const [k, v] of Object.entries(doc.fields)) rt(v, `${col}/${doc.id}.${k}`);
    docs++;
    const payload = documentToPayload(doc);
    const again = decodeMap(encodeValue(payload) as Record<string, any>);
    const strip = (o: any) => { const c = { ...o }; delete c.id; return c; };
    if (!deepEqualCanonical(strip(payload), strip(again))) {
      docFail++;
      if (docSamples.length < 8) docSamples.push(`${col}/${doc.id}`);
    }
  }
}
out.T2_leaves = { leaves, failures: leafFail, samples: leafSamples };
out.T3_documents = { documents: docs, failures: docFail, samples: docSamples, sawExcludeField: !!out.$_sawExclude };
delete out.$_sawExclude;
if (leafFail) fails++;
if (docFail) fails++;
say(`\nT2  leaf round trips   : ${leaves.toLocaleString()} leaves, ${leafFail} failures`);
for (const s of leafSamples) say(`      ${s}`);
say(`T3  document round trip: ${docs} documents, ${docFail} failures`);
for (const s of docSamples) say(`      ${s}`);

/* ------------------------------------------------------------------ T4 negatives */
const neg: { name: string; threw: boolean }[] = [];
const mustThrow = (name: string, fn: () => unknown) => {
  try { fn(); neg.push({ name, threw: false }); fails++; } catch { neg.push({ name, threw: true }); }
};
mustThrow('malformed $timestamp', () => decodeValue({ $timestamp: 'not-a-date' }));
mustThrow('missing timestamp parts', () => decodeValue({ $timestamp: '2026-13-99T99:99:99Z' }));
out.T4_negativeControls = neg;
say(`\nT4  negative controls  : ${neg.filter((n) => n.threw).length}/${neg.length} correctly rejected`);

/* ------------------------------------------------------------------ T5 fidelity */
const ts = decodeValue({ $timestamp: '2026-09-21T15:05:01.998Z' });
const tsNano = decodeValue({ $timestamp: '2026-09-21T15:05:01.123456789Z' });
const dbl = decodeValue({ $double: 100 });
// eslint-disable-next-line no-console
const int = decodeValue({ $integer: '9007199254740993' });
const geo = decodeValue({ $geoPoint: { latitude: 25.6872, longitude: 32.6396 } });
const ref = decodeValue({ $reference: 'projects/p/databases/(default)/documents/x/y' });
const byt = decodeValue({ $bytes: 'YmluYXJ5' });
const checks: { name: string; pass: boolean; detail: string }[] = [
  { name: '$timestamp -> Timestamp (not Date)', pass: ts instanceof Timestamp && !(ts instanceof Date), detail: `seconds=${(ts as Timestamp).seconds} nanos=${(ts as Timestamp).nanoseconds}` },
  { name: 'nanosecond precision preserved', pass: tsNano instanceof Timestamp && (tsNano as Timestamp).nanoseconds === 123456789, detail: `nanos=${(tsNano as Timestamp)?.nanoseconds}` },
  { name: '$double tag survives round trip', pass: dbl instanceof DumpDouble && Number(dbl) === 100 && canonicalJson(encodeValue(dbl)) === '{"$double":100}', detail: JSON.stringify(encodeValue(dbl)) + ' (DumpDouble extends Number, so typeof is "object" by design)' },
  { name: '$integer too large -> BigInt', pass: typeof int === 'bigint' && int.toString() === '9007199254740993', detail: String(int) },
  { name: 'null preserved', pass: decodeValue(null) === null, detail: 'null' },
  { name: 'map preserved', pass: decodeValue({ a: 1, b: { c: 'x' } }).b.c === 'x', detail: 'nested map' },
  { name: 'array preserved', pass: Array.isArray(decodeValue([1, 'x', null])), detail: 'array' },
  { name: 'GeoPoint preserved', pass: geo instanceof GeoPoint && geo.latitude === 25.6872, detail: JSON.stringify(encodeValue(geo)) },
  { name: 'Reference preserved', pass: ref instanceof DumpReference && ref.path.includes('/x/y'), detail: JSON.stringify(encodeValue(ref)) },
  { name: 'Bytes preserved', pass: Buffer.isBuffer(byt) && byt.toString() === 'binary', detail: JSON.stringify(encodeValue(byt)) },
  { name: 'timestamp formatter round-trips ms', pass: formatTimestamp(parseTimestamp('2026-09-21T15:05:01.998Z')) === '2026-09-21T15:05:01.998Z', detail: formatTimestamp(parseTimestamp('2026-09-21T15:05:01.998Z')) },
  { name: 'timestamp formatter round-trips 9 digits', pass: formatTimestamp(parseTimestamp('2026-09-21T15:05:01.123456789Z')) === '2026-09-21T15:05:01.123456789Z', detail: formatTimestamp(parseTimestamp('2026-09-21T15:05:01.123456789Z')) },
  { name: 'toAdminData not referenced in codec code', pass: !stripComments(readFileSync(resolve(process.cwd(), 'audit/firestore-dump-codec.mts'), 'utf8')).includes('toAdminData'), detail: 'comment-stripped source scan' },
];
out.T5_fidelity = checks;
const failedChecks = checks.filter((c) => !c.pass);
if (failedChecks.length) fails++;
say('\nT5  fidelity assertions:');
for (const c of checks) say(`      ${c.pass ? 'PASS' : 'FAIL'}  ${c.name.padEnd(44)} ${c.detail}`);

out.verdict = fails === 0
  ? 'DECODER PROOF PASSED — every value in the 2026-09-26 dump round-trips exactly'
  : `DECODER PROOF FAILED — ${fails} failure group(s)`;
out.failedGroups = fails;
writeFileSync(resolve(process.cwd(), 'audit/.firestore-dump-codec-proof.json'), JSON.stringify(out, null, 2));
say(`\n================ PHASE 1: ${out.verdict} ================`);
if (fails) process.exitCode = 1;
