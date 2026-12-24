import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));

async function saToken() {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600,
  })).toString('base64url');
  const s = crypto.createSign('RSA-SHA256');
  s.update(h + '.' + p);
  const assertion = h + '.' + p + '.' + s.sign(sa.private_key, 'base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }).then((r) => r.json());
  if (!t.access_token) throw new Error('TOKEN_FAIL');
  return t.access_token;
}

const token = await saToken();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)`;
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

// Discover all collections in Firestore
const collRes = await fetch(`${base}/documents:listCollectionIds`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({})
}).then(res => res.json());

const allCollections = collRes.collectionIds || [];
const targetCollections = allCollections.filter(c => c !== 'users' && c !== 'roles');

console.log(`Discovered ${allCollections.length} collections in Firestore.`);
console.log(`PRESERVING (WILL NOT DELETE): users, roles`);
console.log(`WIPING ${targetCollections.length} collections:\n`, targetCollections.join(', '));

// Fetch and backup
const backup = {};
let totalDocsToDelete = 0;

for (const coll of targetCollections) {
  let pageToken;
  const docs = [];
  do {
    const u = `${base}/documents/${coll}?pageSize=1000${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const r = await fetch(u, { headers: H }).then(x => x.json());
    if (r.documents) {
      docs.push(...r.documents);
    }
    pageToken = r.nextPageToken;
  } while (pageToken);

  backup[coll] = docs;
  totalDocsToDelete += docs.length;
  console.log(`Fetched ${docs.length} docs from ${coll}`);
}

console.log(`\nTotal documents to delete: ${totalDocsToDelete}`);

// Write backup file first
const backupPath = path.join(__dirname, 'backup-before-wipe.json');
fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf8');
console.log(`Backup saved to: ${backupPath}`);

// Delete in batches of 500
let deletedCount = 0;
for (const coll of targetCollections) {
  const docs = backup[coll];
  if (!docs || docs.length === 0) continue;

  const names = docs.map(d => d.name);
  for (let i = 0; i < names.length; i += 500) {
    const chunk = names.slice(i, i + 500);
    const writes = chunk.map(name => ({ delete: name }));
    const res = await fetch(`${base}/documents:batchWrite`, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({ writes })
    });
    if (!res.ok) {
      const err = await res.text();
      console.error(`Error deleting batch from ${coll}:`, err);
    } else {
      deletedCount += chunk.length;
    }
  }
  console.log(`Deleted ${docs.length} docs from ${coll}`);
}

console.log(`\nWipe completed. Successfully deleted ${deletedCount} documents.`);

// Verify remaining collections
const verifyCollRes = await fetch(`${base}/documents:listCollectionIds`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({})
}).then(res => res.json());

console.log('\nRemaining collections in Firestore:');
for (const c of verifyCollRes.collectionIds || []) {
  const u = `${base}/documents/${c}?pageSize=1000&mask.fieldPaths=_none_`;
  const res = await fetch(u, { headers: H }).then(x => x.json());
  console.log(`  - ${c}: ${res.documents ? res.documents.length : 0} docs`);
}
