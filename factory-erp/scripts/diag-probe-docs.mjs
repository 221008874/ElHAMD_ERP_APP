// TEMPORARY probe: do the create-form submissions exist in Firestore at all?
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (p) => [b64({ alg: 'RS256', typ: 'JWT' }), b64(p)].join('.');

async function token() {
  const now = Math.floor(Date.now() / 1000);
  const header = b64({ alg: 'RS256', typ: 'JWT' });
  const claims = b64({
    iss: sa.client_email,
    sub: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/datastore',
  });
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const sig = signer.sign(sa.private_key, 'base64url');
  const assertion = `${header}.${claims}.${sig}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error(JSON.stringify(j));
  return j.access_token;
}

const t = await token();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;

async function list(collection) {
  const res = await fetch(`${base}/${collection}?pageSize=1000`, { headers: { Authorization: `Bearer ${t}` } });
  if (!res.ok) return { err: res.status + ' ' + (await res.text()).slice(0, 200) };
  const j = await res.json();
  return (j.documents || []).map((d) => {
    const f = d.fields || {};
    const s = (k) => (f[k]?.stringValue ?? f[k]?.integerValue ?? f[k]?.booleanValue ?? f[k]?.timestampValue ?? null);
    return { id: d.name.split('/').pop(), name: s('name'), code: s('code'), createdAt: s('createdAt'), createdBy: s('createdBy'), isActive: s('isActive'), deletedAt: s('deletedAt') };
  });
}

for (const c of ['suppliers', 'customers', 'warehouses', 'locations', 'products', 'categories']) {
  const r = await list(c);
  if (r.err) { console.log(`\n== ${c}: ${r.err}`); continue; }
  console.log(`\n== ${c}: ${r.length} docs`);
  for (const d of r) {
    console.log('   ' + JSON.stringify(d));
  }
}
