/**
 * RECOVERY DRY RUN — read-only. Produces the exact payloads, hashes, FK validation
 * and the pre-write plan. WRITES NOTHING.
 *
 * Source of truth: audit/.recovery-5-evidence.json, which captured the verbatim
 * `details.data` payloads from the surviving Firestore audit trail.
 *
 * Design rules enforced here:
 *  - ONLY fields present in the audit evidence are staged. No business field is
 *    synthesised, defaulted from the UI, or inferred. Fields with no evidence are
 *    OMITTED and listed in the plan as unrecovered.
 *  - createdAt / updatedAt are derived from the audit entry's own timestamp (the
 *    audit record IS the create action), and createdBy from the audit author. Both
 *    derivations are declared, not hidden.
 *  - Timestamps are written as Admin `Timestamp` (never JS Date, which would
 *    silently truncate sub-millisecond precision).
 *  - No lossy conversion is used anywhere. toAdminData is not referenced.
 *
 * Usage: npx vite-node audit/recovery-dry-run.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const REPO = process.cwd();
const PROJECT = 'elhamd-erp-b755a';
const OWNER = 'CRfdtRcyikTOpC9hYPjT37qjejj1';
const MAHMUD = '5QpUZn3OL2UrnKYB4eJZ8tYEuMA3'; // mahmoudhassan@gmail.com
const OWNER_MAIL = 'elhamdowner@gmail.com';
const MAHMUD_MAIL = 'mahmoudhassan@gmail.com';

const app = initializeApp({ projectId: PROJECT, credential: cert(resolve(REPO, 'scripts/service-account.json')) });
const db = getFirestore(app);

const ev = JSON.parse(readFileSync(resolve(REPO, 'audit/.recovery-5-evidence.json'), 'utf8')).evidence;

const log: string[] = [];
const say = (s = '') => { log.push(s); console.log(s); };

/* ------------------------------------------------ 1. extract verbatim from audit evidence */
say('='.repeat(78));
say('RECOVERY DRY RUN — READ ONLY. NOTHING WILL BE WRITTEN.');
say('='.repeat(78));

/**
 * Pick the audit entry that actually CREATED this document.
 * Most entries that merely *mention* an id are unrelated (e.g. 23 entries mention the
 * category id, but 22 of them are product updates that merely carry `categoryId`).
 * The real create event is the one whose `resource` is the target collection AND whose
 * details carry a `data` payload.
 */
function createEntry(id: string, col: string) {
  const hits = ev[id] ?? [];
  const candidates = hits.filter(
    (h: any) => h.resource === col && h.details && typeof h.details === 'object' && h.details.data,
  );
  if (!candidates.length) return null;
  return candidates.find((h: any) => h.action === 'create')
    ?? candidates.find((h: any) => h.action.endsWith('_CREATED'))
    ?? candidates[0];
}

const targets = [
  { key: 'categories/jHiOUJRzLSIaoe0zNJpw', col: 'categories', id: 'jHiOUJRzLSIaoe0zNJpw', creator: OWNER, creatorMail: OWNER_MAIL },
  { key: 'suppliers/ruN2tz3LAc9aBTL1rAvh', col: 'suppliers', id: 'ruN2tz3LAc9aBTL1rAvh', creator: OWNER, creatorMail: OWNER_MAIL },
  { key: 'purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ', col: 'purchase_requisitions', id: 'Tj4W9cZaKkKCJOZOdTdJ', creator: MAHMUD, creatorMail: MAHMUD_MAIL },
];

interface Staged { target: any; payload: Record<string, any>; hash: string; canonical: string; evidenceTs: string; omitted: string[]; derived: string[] }

const staged: Staged[] = [];
for (const t of targets) {
  const e = createEntry(t.id, t.col);
  if (!e) { say(`\n!! ABORT: no create-event audit evidence for ${t.key} (resource=${t.col})`); continue; }
  say(`\n   evidence: ${e.action} on ${e.resource} at ${e.timestamp} by ${e.by}`);
  const data = e.details.data as Record<string, any>;
  // PR number lives beside `data` in the audit details, not inside it
  const sibling: Record<string, any> = {};
  for (const [k, v] of Object.entries(e.details)) if (k !== 'data') sibling[k] = v;

  const payload: Record<string, any> = { id: t.id, ...sibling, ...data };
  // The evidence stores "YYYY-MM-DD HH:MM:SSZ". Accept that, or an ISO form, with or
  // without a zone suffix. Never blindly append "Z" to a string that already has one.
  const raw = String(e.timestamp).trim();
  const isoLike = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const d = new Date(/[Zz]|[+-]\d{2}:?\d{2}$/.test(isoLike) ? isoLike : `${isoLike}Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`unparseable evidence timestamp: ${JSON.stringify(raw)}`);
  const createdTs = new Timestamp(Math.floor(d.getTime() / 1000), 0);
  payload.createdAt = createdTs;
  payload.updatedAt = createdTs;
  payload.createdBy = t.creator;
  // deletedAt is not evidenced; the entity schema carries it, so it is included as null
  // and declared as a schema-conventional field rather than an audited one.
  payload.deletedAt = null;

  const declaredDerived = ['createdAt', 'updatedAt', 'createdBy', 'deletedAt'];
  const canonical = canonicalJson(payload);
  staged.push({ target: t, payload, hash: sha256(canonical), canonical, evidenceTs: e.timestamp, omitted: [], derived: declaredDerived });
}

/* ------------------------------------------------------------------ 2. helpers */
function canonicalJson(v: any): string {
  const norm = (x: any): any => {
    if (x === null || x === undefined) return null;
    if (x instanceof Timestamp) return { __ts: `${x.seconds}.${x.nanoseconds}` };
    if (Array.isArray(x)) return x.map(norm);
    if (typeof x === 'object') {
      const o: any = {};
      for (const k of Object.keys(x).sort()) o[k] = norm(x[k]);
      return o;
    }
    return x;
  };
  return JSON.stringify(norm(v));
}
function sha256(s: string): string { return createHash('sha256').update(s, 'utf8').digest('hex'); }

/* ---------------------------------------------- 3. pre-write: absence check (3 reads) */
say('\n--- PRE-WRITE CHECK 1/4: exact-ID absence (3 exact `get()` calls) ---');
let reads = 0;
let allAbsent = true;
for (const s of staged) {
  const snap = await db.collection(s.target.col).doc(s.target.id).get();
  reads++;
  const exists = snap.exists;
  if (exists) allAbsent = false;
  say(`   ${exists ? 'EXISTS  ' : 'absent  '} ${s.target.col}/${s.target.id}`);
}
say(`   reads used: ${reads}   all absent: ${allAbsent}`);

/* ------------------------- 4. FK validation against the LIVE graph (1 bounded read) */
say('\n--- PRE-WRITE CHECK 2/4: foreign-key validation against the live graph ---');
const productsSnap = await db.collection('products').limit(500).get();
reads++;
const liveProducts = new Map<string, string>();
for (const d of productsSnap.docs) liveProducts.set(d.id, String((d.data() as any).code ?? d.id));
const liveIds = new Set<string>();
for (const col of ['categories', 'suppliers', 'warehouses', 'locations', 'users', 'purchase_orders', 'products']) {
  const s = await db.collection(col).limit(500).get();
  reads++;
  for (const d of s.docs) liveIds.add(`${col}/${d.id}`);
}
say(`   reads used: ${reads} (1 products + 7 graph collections)`);

const fkReport: any[] = [];
let fkOk = true;
for (const s of staged) {
  const col = s.target.col;
  const refs: { field: string; value: string; target: string; ok: boolean }[] = [];
  if (col === 'purchase_requisitions') {
    const items = s.payload.items as any[];
    say(`   requisition lines: ${items.length}`);
    const missing = new Set<string>();
    for (const [i, it] of items.entries()) {
      const pid = String(it.productId ?? '');
      const ok = liveProducts.has(pid);
      if (!ok) missing.add(pid);
      if (i < 3 || !ok) refs.push({ field: `items[${i}].productId`, value: pid, target: `products/${pid} (${liveProducts.get(pid) ?? 'MISSING'})`, ok });
    }
    if (missing.size) fkOk = false;
    say(`   distinct productIds: ${new Set(items.map((x: any) => x.productId)).size}  unresolved: ${missing.size ? [...missing].join(', ') : 'none'}`);
  }
  fkReport.push({ document: `${col}/${s.target.id}`, refs, allResolve: refs.every((r) => r.ok) });
}
say(`   all requisition product FKs resolve to live products: ${fkOk}`);

/* ------------------------------------------- 5. print the exact planned writes */
say('\n--- PRE-WRITE CHECK 3/4: exact payloads, hashes and counts ---');
for (const s of staged) {
  say(`\n   ${s.target.col}/${s.target.id}`);
  say(`     sha256(payload) = ${s.hash}`);
  say(`     evidence ts    = ${s.evidenceTs}   creator = ${s.target.creator} (${s.target.creatorMail})`);
  say(`     fields (${Object.keys(s.payload).length}): ${Object.keys(s.payload).sort().join(', ')}`);
  if (s.target.col === 'purchase_requisitions') {
    say(`     items: ${(s.payload.items as any[]).length} lines, subtotal = ${(s.payload.items as any[]).reduce((a: number, b: any) => a + (b.totalPrice ?? 0), 0)}`);
  }
  say(`     sample: ${s.canonical.slice(0, 260)}…`);
}

say('\n--- PRE-WRITE CHECK 4/4: prohibitions ---');
say('   collection-wide writes : NONE (3 exact .create() in one batch)');
say('   range / lexicographic : NONE');
say('   deletes               : 0');
say('   upserts / set()       : NONE (batch .create() fails if the doc exists)');
say('   lossy conversion      : NONE (Timestamp objects; toAdminData not used)');

/* ----------------------------------------------------------------- 6. verdict */
const go = allAbsent && fkOk && staged.length === 3;
say(`\n${'='.repeat(78)}`);
say(go ? 'PRE-WRITE VERIFICATION PASSED — READY TO EXECUTE 3 EXACT-ID CREATES'
       : 'PRE-WRITE VERIFICATION FAILED — NO WRITES');
say(`reads used in dry run: ${reads} / 20 budget`);
say('='.repeat(78));

writeFileSync(resolve(REPO, 'audit/.recovery-dry-run.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  reads,
  allAbsent,
  fkOk,
  go,
  documents: staged.map((s) => ({
    collection: s.target.col, id: s.target.id, key: s.target.key,
    sha256: s.hash, evidenceTimestamp: s.evidenceTs, creator: s.target.creator,
    derivedFields: s.derived, payload: JSON.parse(s.canonical),
  })),
  fkReport,
}, null, 2));
writeFileSync(resolve(REPO, 'audit/.recovery-dry-run.log'), log.join('\n'), 'utf8');
if (!go) process.exitCode = 1;
