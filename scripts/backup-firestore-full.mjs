import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BACKUP_DIR = path.join(ROOT, 'backups');
const SA_FILE = path.join(__dirname, 'service-account.json');
const COLLECTIONS_FILE = path.join(ROOT, 'src', 'constants', 'collections.ts');
const SPEC_ONLY = ['inventory_sequences'];
const PAGE_SIZE = 500;
const MAX_DEPTH = 64;

const argv = process.argv.slice(2);
const hasFlag = (n) => argv.includes(n);
const optOf = (n, d) => {
  const a = argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const positionalOf = (flag) => {
  const i = argv.indexOf(flag);
  const inline = argv.find((x) => x.startsWith(`${flag}=`));
  if (i < 0) return inline ? inline.slice(flag.length + 1) : null;
  const next = argv[i + 1];
  if (next === undefined || next.startsWith('--')) return inline ? inline.slice(flag.length + 1) : '';
  return next;
};
const VERIFY_TARGET = positionalOf('--verify');
const RESTORE_DOC_ONLY = hasFlag('--restore-doc');
const ONLY = new Set((optOf('only', '') || '').split(',').map((s) => s.trim()).filter(Boolean));

const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const rpad = (s, n) => String(s).padStart(n);

const sa = JSON.parse(fs.readFileSync(SA_FILE, 'utf8'));

async function saToken() {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url');
  const assertion = h + '.' + p + '.' + crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), sa.private_key).toString('base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }).then((r) => r.json());
  if (!t.access_token) throw new Error('TOKEN_FAIL ' + JSON.stringify(t).slice(0, 200));
  return t.access_token;
}

const token = await saToken();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)`;
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function decodeValue(v, depth) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object') return { $unrecognized: String(v) };
  if (depth > MAX_DEPTH) return { $tooDeep: true };
  if (has(v, 'stringValue')) return v.stringValue;
  if (has(v, 'nullValue')) return null;
  if (has(v, 'booleanValue')) return v.booleanValue === true || v.booleanValue === 'true';
  if (has(v, 'integerValue')) {
    const raw = String(v.integerValue);
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : { $integer: raw };
  }
  if (has(v, 'doubleValue')) {
    const n = Number(v.doubleValue);
    if (!Number.isFinite(n)) return { $double: String(v.doubleValue) };
    if (Number.isInteger(n)) return { $double: String(n) };
    return n;
  }
  if (has(v, 'timestampValue')) return { $timestamp: v.timestampValue };
  if (has(v, 'bytesValue')) return { $bytes: v.bytesValue };
  if (has(v, 'referenceValue')) return { $reference: v.referenceValue };
  if (has(v, 'geoPointValue')) return { $geoPoint: v.geoPointValue };
  if (has(v, 'arrayValue')) {
    const values = (v.arrayValue && v.arrayValue.values) || [];
    return values.map((el) => decodeValue(el, depth + 1));
  }
  if (has(v, 'mapValue')) {
    const map = v.mapValue || {};
    const decoded = decodeFields(map.fields, depth + 1);
    const exclude = map.excludeFieldPaths || [];
    if (exclude.length) return { $map: decoded, $exclude: [...exclude] };
    return decoded;
  }
  return { $unknown: v };
}

function decodeFields(fields, depth = 0) {
  const out = {};
  for (const k of Object.keys(fields || {}).sort()) out[k] = decodeValue(fields[k], depth);
  return out;
}

function docToEntry(doc) {
  return {
    _path: doc.name,
    id: String(doc.name).split('/').pop(),
    createTime: doc.createTime ?? null,
    updateTime: doc.updateTime ?? null,
    fields: decodeFields(doc.fields),
  };
}

function collectionsFromSource() {
  const src = fs.readFileSync(COLLECTIONS_FILE, 'utf8');
  return [...src.matchAll(/^\s*[A-Z0-9_]+:\s*'([a-z0-9_]+)',/gm)].map((m) => m[1]);
}

async function discoverCollectionIds() {
  const out = [];
  let pageToken;
  for (;;) {
    const url = `${base}/documents:listCollectionIds?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { method: 'POST', headers: H });
    if (res.status === 404) return { ids: out, ok: false, reason: 'listCollectionIds returned 404' };
    if (!res.ok) throw new Error(`listCollectionIds ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    for (const c of j.collectionIds || []) if (!String(c).startsWith('_')) out.push(String(c));
    pageToken = j.nextPageToken;
    if (!pageToken) break;
  }
  return { ids: out, ok: true, reason: null };
}

async function listCollectionDocs(coll) {
  const docs = [];
  let pageToken;
  let pages = 0;
  for (;;) {
    const url = `${base}/documents/${encodeURIComponent(coll)}?pageSize=${PAGE_SIZE}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { headers: H });
    if (res.status === 404) return { docs, pages, missing: true };
    if (!res.ok) throw new Error(`LIST ${coll} ${res.status}: ${(await res.text()).slice(0, 240)}`);
    const j = await res.json();
    for (const d of j.documents || []) docs.push(d);
    pages++;
    pageToken = j.nextPageToken;
    if (!pageToken) break;
  }
  return { docs, pages, missing: false };
}

const ENCODING_RULES = {
  string: 'plain JSON string',
  integer: 'plain JSON number (integerValue within the safe-integer range)',
  integerTooLarge: '{ "$integer": "<decimal string>" } when integerValue exceeds Number.MAX_SAFE_INTEGER',
  double: 'plain JSON number; a doubleValue that is mathematically integral is wrapped as { "$double": "<value>" } so the integer/double distinction survives',
  boolean: 'plain JSON boolean',
  null: 'JSON null',
  timestamp: '{ "$timestamp": "<ISO-8601>" }',
  bytes: '{ "$bytes": "<base64>" }',
  reference: '{ "$reference": "<projects/.../documents/... path>" }',
  geoPoint: '{ "$geoPoint": { "latitude": n, "longitude": n } }',
  array: 'JSON array (arrayValue)',
  map: 'JSON object (mapValue); a map carrying excludeFieldPaths becomes { "$map": {...}, "$exclude": [...] }',
  unknown: '{ "$unknown": <raw api value> } or null for a value the api returned in an unrecognised shape',
};

async function buildDump() {
  const fromSource = collectionsFromSource();
  const discovery = await discoverCollectionIds();
  const live = discovery.ids;
  const names = [...new Set([...fromSource, ...SPEC_ONLY, ...live])]
    .filter((n) => !ONLY.size || ONLY.has(n))
    .sort();
  const declared = new Set(fromSource);
  console.log('='.repeat(100));
  console.log(' FIRESTORE FULL BACKUP — project ' + sa.project_id + '  database (default)');
  console.log('='.repeat(100));
  console.log(` service account : ${path.relative(ROOT, SA_FILE)} (client_email ${sa.client_email})`);
  console.log(` collections src : ${path.relative(ROOT, COLLECTIONS_FILE)} -> ${fromSource.length} name(s)`);
  console.log(` live discovery  : documents:listCollectionIds -> ${live.length} collection id(s)${discovery.ok ? '' : '  [DEGRADED: ' + discovery.reason + '] — the source list alone is used, so a collection missing from collections.ts would not be dumped'}`);
  console.log(` spec-only added : ${SPEC_ONLY.join(', ')}`);
  console.log(` to dump         : ${names.length} collection(s) (${[...new Set(live.filter((c) => !declared.has(c)))].length} of them only live in Firestore, not in the constants file)`);
  console.log(` pagination      : pageSize=${PAGE_SIZE}, every nextPageToken followed; a page count above 1 is the proof no 500-doc truncation happened`);
  console.log('');
  console.log('--- READING ' + '-'.repeat(86));
  const collections = {};
  const counts = {};
  const onlyLive = [];
  let total = 0;
  for (const name of names) {
    const { docs, pages, missing } = await listCollectionDocs(name);
    collections[name] = docs.map(docToEntry);
    counts[name] = docs.length;
    total += docs.length;
    if (!declared.has(name) && !SPEC_ONLY.includes(name)) onlyLive.push(name);
    const flag = missing ? '  [collection absent in Firestore]' : pages > 1 ? `  [${pages} pages]` : '';
    console.log(` ${pad(name, 30)} ${lpad(docs.length, 5)} doc(s)  ${lpad(pages, 2)} page(s)${flag}`);
  }
  const stamp = new Date().toISOString();
  const partial = ONLY.size > 0;
  const dump = {
    _meta: {
      tool: 'backup-firestore-full',
      format: 'firestore-json-dump/1',
      readOnly: true,
      partial,
      partialCollections: partial ? names : null,
      project: sa.project_id,
      database: '(default)',
      generatedAt: stamp,
      serviceAccount: sa.client_email,
      collectionsSource: path.relative(ROOT, COLLECTIONS_FILE).split(path.sep).join('/'),
      specOnlyCollections: SPEC_ONLY,
      discoveredOnlyCollections: onlyLive,
      pageSize: PAGE_SIZE,
      collectionCount: names.length,
      totalDocuments: total,
      counts,
      valueEncoding: ENCODING_RULES,
      restoreWith: 'backups/RESTORE.md (this is a JSON dump, not a gcloud firestore export snapshot)',
    },
    collections,
  };
  return { dump, stamp, total, counts, names };
}

function writeRestoreDoc() {
  const text = `# RESTORE — Firestore JSON dump (${sa.project_id})

## What this file is

Everything in \`backups/\` is a **JSON document dump produced by
\`scripts/backup-firestore-full.mjs\`**, not a native
\`gcloud firestore export\` snapshot. The dump holds, for every document:

| key | meaning |
| --- | --- |
| \`_path\` | the canonical Firestore resource name, \`projects/<project>/databases/(default)/documents/<collection>/<id>\` — use this verbatim as the REST path |
| \`id\` | the document id (the last path segment of \`_path\`) |
| \`fields\` | the decoded field map (see value encoding below) |
| \`createTime\` / \`updateTime\` | when the API last reported them, informational only |

## What that means for restore fidelity

A native \`gcloud firestore export\` writes an internal binary/LevelDB-style
snapshot that \`gcloud firestore import\` can replay into an existing database
with server-side fidelity, including server-managed metadata. This dump is
plain JSON, so a restore is a **client-driven replay** and the following is
genuinely lost or must be reconstructed:

- **Not restorable from this file at all** (never documents, never in the dump):
  Firestore server configuration — TTL policies, CME/KMS keys, the Security
  Rules and composite indexes of the target database, App Check, and the
  scheduled-query / PITR settings.
- **Server-assigned timestamps change**: \`createTime\` / \`updateTime\` are
  server-generated. A replayed document gets *new* ones. \`createdAt\` /
  \`updatedAt\` inside \`fields\` are ordinary application fields and DO survive.
- **The dump is not a point-in-time snapshot**: the dump reads one collection
  at a time, so cross-collection consistency is only as good as the run. For
  a consistent snapshot, use \`gcloud firestore export\` (or read-after-write
  timestamps) instead.
- **Document id is authoritative, ordering fields must be present**: restoring
  with the original \`_path\` keeps \`createdAt\` etc. intact, which matters
  because a Firestore \`orderBy\` query silently *excludes* documents that lack
  the ordering field.
- **Bytes, references, geo-points and integral doubles** are wrapped in
  \`$bytes\` / \`$reference\` / \`$geoPoint\` / \`$double\` objects so a naive
  replay cannot turn them into the wrong type. The encoder below understands
  them; hand-rolled \`curl\` with plain JSON will not.

## Value encoding used in the dump

` +
    Object.entries(ENCODING_RULES).map(([k, v]) => `- \`${k}\`: ${v}`).join('\n') + `

## Restore, one document at a time (service account)

\`\`\`bash
# 1. mint an access token from the service account key
node -e "const fs=require('fs'),c=require('crypto');const sa=JSON.parse(fs.readFileSync('scripts/service-account.json','utf8'));\
const h=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT'})).toString('base64url');const n=Math.floor(Date.now()/1000);\
const p=Buffer.from(JSON.stringify({iss:sa.client_email,scope:'https://www.googleapis.com/auth/datastore',\
aud:'https://oauth2.googleapis.com/token',iat:n,exp:n+3600})).toString('base64url');\
const a=h+'.'+p+'.'+c.sign('RSA-SHA256',Buffer.from(h+'.'+p),sa.private_key).toString('base64url');\
fetch('https://oauth2.googleapis.com/token',{method:'POST',\
headers:{'Content-Type':'application/x-www-form-urlencoded'},\
body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:a})})\
.then(r=>r.json()).then(j=>console.log(j.access_token))" > sa.token

# 2. re-encode one decoded field map and write it back
curl -X PATCH "https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/products/<docId>" \\
  -H "Authorization: Bearer $(cat sa.token)" \\
  -H "Content-Type: application/json" \\
  -d '{"fields":{"code":{"stringValue":"ABC"},"createdAt":{"timestampValue":"2026-09-24T21:17:22.646Z"}}}'
\`\`\`

On Windows the token file is \`sa.token\` in the shell's working directory; the
token is valid for one hour, so mint a fresh one per restore session. Delete
\`sa.token\` afterwards — it is a bearer credential.

\`PATCH\` on \`<collection>/<id>\` upserts: it creates the document when it is
missing and overwrites the whole field map when it is not. For a partial
restore add \`?updateMask.fieldPaths=a&updateMask.fieldPaths=b\` so untouched
fields survive.

## Restore, whole dump (encoder + batched writer)

This re-encodes the decoded values back into the REST typed-value format and
replays the dump with \`:batchWrite\` in chunks of 400 — the same transport the
wipe script uses, so the two are mirror images.

\`\`\`js
import fs from 'node:fs';

const dump = JSON.parse(fs.readFileSync('backups/<file>.json', 'utf8'));
const project = dump._meta.project;
const root = \`https://firestore.googleapis.com/v1/projects/\${project}/databases/(default)/documents\`;

const encode = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? { integerValue: String(v) }
      : { doubleValue: v };
  }
  if (typeof v === 'object') {
    if ('$integer' in v) return { integerValue: v.$integer };
    if ('$double' in v) return { doubleValue: Number(v.$double) };
    if ('$timestamp' in v) return { timestampValue: v.$timestamp };
    if ('$bytes' in v) return { bytesValue: v.$bytes };
    if ('$reference' in v) return { referenceValue: v.$reference };
    if ('$geoPoint' in v) return { geoPointValue: v.$geoPoint };
    if ('$map' in v) {
      return {
        mapValue: {
          fields: encodeFields(v.$map),
          ...(v.$exclude?.length ? { excludeFieldPaths: v.$exclude } : {}),
        },
      };
    }
    if ('$unknown' in v) throw new Error('cannot encode $unknown value: ' + JSON.stringify(v.$unknown));
    return { mapValue: { fields: encodeFields(v) } };
  }
  throw new Error('cannot encode ' + typeof v);
};

const encodeFields = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, encode(v)]));

const writes = [];
for (const [coll, docs] of Object.entries(dump.collections)) {
  for (const d of docs) {
    writes.push({ update: { name: d._path, fields: encodeFields(d.fields) } });
  }
}
console.log('documents to restore:', writes.length);

for (let i = 0; i < writes.length; i += 400) {
  const chunk = writes.slice(i, i + 400);
  const res = await fetch(\`\${root}:batchWrite\`, {
    method: 'POST',
    headers: {
      Authorization: \`Bearer \${process.env.FIRESTORE_TOKEN}\`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: chunk }),
  });
  const body = await res.json();
  const failed = (Array.isArray(body) ? body : []).filter((r) => r && r.error);
  console.log(\`chunk \${i / 400 + 1}: \${chunk.length} write(s), \${failed.length} failure(s)\`);
  if (failed.length) console.log(JSON.stringify(failed.slice(0, 3), null, 2));
}
\`\`\`

Set \`FIRESTORE_TOKEN\` from step 1 above. Note that \`update\` in a batch write
is a full overwrite of the field map — restore into an empty database, or
switch to \`updateMask\` writes when merging.

## Verify a dump before trusting it

\`\`\`bash
node scripts/backup-firestore-full.mjs --verify backups/<file>.json
\`\`\`

The verify mode re-reads the file, recomputes the SHA-256, recounts every
collection, rejects duplicate or id-less documents and compares the counts
against the ones recorded in \`_meta\` at write time.
`;
  fs.writeFileSync(path.join(BACKUP_DIR, 'RESTORE.md'), text, 'utf8');
  return path.join(BACKUP_DIR, 'RESTORE.md');
}

function humanSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MiB';
}

function printReport({ file, dump, sha, size, total, counts }) {
  console.log('');
  console.log('--- BACKUP REPORT ' + '-'.repeat(82));
  console.log(` file            : ${file}`);
  console.log(` size            : ${rpad(size, 12)} bytes  (${humanSize(size)})`);
  console.log(` sha-256         : ${sha}`);
  console.log(` total documents : ${lpad(total, 12)}`);
  console.log(` collections     : ${lpad(Object.keys(counts).length, 12)}`);
  console.log('');
  console.log('--- PER-COLLECTION COUNTS ' + '-'.repeat(72));
  const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1));
  for (const n of names) {
    const inDump = (dump.collections[n] || []).length;
    console.log(` ${pad(n, 30)} ${rpad(counts[n], 6)} doc(s)${inDump === counts[n] ? '' : '  !! dump entry count ' + inDump}`);
  }
  console.log('');
  console.log(' sha-256 of the written file (recompute to confirm a copy is intact):');
  console.log('   ' + sha);
}

async function runBackup() {
  const { dump, stamp, total, counts, names } = await buildDump();
  const partial = ONLY.size > 0;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const fileName = `${partial ? 'PARTIAL-' : ''}pre-sweep-wipe-${stamp.replace(/:/g, '-')}.json`;
  const file = path.join(BACKUP_DIR, fileName);
  const body = JSON.stringify(dump, null, 2);
  fs.writeFileSync(file, body, 'utf8');
  const bytes = fs.readFileSync(file);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  const restoreDoc = writeRestoreDoc();
  printReport({ file, dump, sha, size: bytes.length, total, counts });
  console.log('');
  console.log(` generated at    : ${stamp}  (filename uses '-' instead of ':' so Windows accepts it)`);
  console.log(` restore notes   : ${restoreDoc}`);
  if (partial) {
    console.log('');
    console.log(` PARTIAL DUMP: only ${names.length} collection(s) were requested with --only=${[...ONLY].join(',')}.`);
    console.log(' This file is NOT a restore source and must never be handed to the wipe tool as a backup.');
  }
  console.log('');
  console.log(' PASS: backup written. No document was created, updated or deleted by this tool.');
  return 0;
}

function runRestoreDocOnly() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = writeRestoreDoc();
  console.log(` restore notes refreshed: ${file}`);
  console.log(' No Firestore read and no Firestore write was issued by this mode.');
  return 0;
}

function runVerify() {
  if (!VERIFY_TARGET) {
    console.error('backup: --verify needs a dump path, e.g. --verify backups/<file>.json');
    return 2;
  }
  const file = path.resolve(VERIFY_TARGET);
  if (!fs.existsSync(file)) {
    console.error(`backup: no dump at ${file}`);
    return 2;
  }
  const bytes = fs.readFileSync(file);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  let dump = null;
  let parseError = null;
  try {
    dump = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    parseError = e.message;
  }
  console.log('='.repeat(100));
  console.log(' FIRESTORE FULL BACKUP — VERIFY — ' + path.basename(file));
  console.log('='.repeat(100));
  console.log(` file            : ${file}`);
  console.log(` size            : ${rpad(bytes.length, 12)} bytes  (${humanSize(bytes.length)})`);
  console.log(` sha-256         : ${sha}`);
  if (parseError || !dump) {
    console.log(` parse           : FAILED  ${parseError || 'not an object'}`);
    console.log('');
    console.log(' VERIFY FAILED: the dump is not readable JSON.');
    return 1;
  }
  const meta = dump._meta || {};
  const problems = [];
  if (meta.format !== 'firestore-json-dump/1') problems.push(`unexpected _meta.format ${JSON.stringify(meta.format)}`);
  if (meta.project !== sa.project_id) problems.push(`dump project ${meta.project} != service account project ${sa.project_id}`);
  const counts = {};
  let total = 0;
  const noId = [];
  const dupes = [];
  for (const [coll, docs] of Object.entries(dump.collections || {})) {
    if (!Array.isArray(docs)) {
      problems.push(`${coll}: value is not an array`);
      continue;
    }
    counts[coll] = docs.length;
    total += docs.length;
    const seen = new Set();
    for (const d of docs) {
      if (!d || typeof d !== 'object' || !d.id) {
        noId.push(coll);
        continue;
      }
      if (seen.has(d.id)) dupes.push(`${coll}/${d.id}`);
      seen.add(d.id);
      if (typeof d._path !== 'string' || !d._path.endsWith('/' + d.id)) problems.push(`${coll}/${d.id}: _path does not end with the id`);
      if (!d.fields || typeof d.fields !== 'object') problems.push(`${coll}/${d.id}: fields is not an object`);
    }
  }
  if (noId.length) problems.push(`${noId.length} document entr(ies) without an id (first: ${noId[0]})`);
  if (dupes.length) problems.push(`${dupes.length} duplicate id(s) (first: ${dupes[0]})`);
  const metaCounts = meta.counts || {};
  for (const coll of new Set([...Object.keys(metaCounts), ...Object.keys(counts)])) {
    if ((metaCounts[coll] ?? null) !== (counts[coll] ?? null)) {
      problems.push(`${coll}: _meta.counts says ${metaCounts[coll] ?? 'absent'}, file holds ${counts[coll] ?? 'absent'}`);
    }
  }
  if (meta.totalDocuments !== undefined && meta.totalDocuments !== total) {
    problems.push(`_meta.totalDocuments ${meta.totalDocuments} != recounted ${total}`);
  }
  console.log(` generated at    : ${meta.generatedAt || 'unknown'}`);
  console.log(` format          : ${meta.format || 'unknown'}`);
  console.log(` project         : ${meta.project || 'unknown'}`);
  console.log(` collections     : ${lpad(Object.keys(counts).length, 12)}`);
  console.log(` documents       : ${lpad(total, 12)}  (recounted from the file, not trusted from _meta)`);
  console.log(` _meta claims    : ${lpad(meta.totalDocuments ?? 'n/a', 12)} documents in ${meta.collectionCount ?? 'n/a'} collections`);
  console.log('');
  console.log('--- PROBLEMS ' + '-'.repeat(84));
  if (!problems.length) console.log('  none — the file is a complete, self-consistent dump of every document it claims.');
  for (const p of problems.slice(0, 60)) console.log('  ! ' + p);
  if (problems.length > 60) console.log(`  ... and ${problems.length - 60} more`);
  console.log('');
  console.log(` sha-256 again   : ${sha}`);
  console.log(problems.length
    ? ` VERIFY FAILED: ${problems.length} problem(s).`
    : ' VERIFY OK: the dump parses, every document has an id and a _path, and the counts match the recorded ones.');
  return problems.length ? 1 : 0;
}

process.exit(VERIFY_TARGET !== null ? runVerify() : RESTORE_DOC_ONLY ? runRestoreDocOnly() : await runBackup());
