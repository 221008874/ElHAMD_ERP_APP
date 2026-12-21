import crypto from 'node:crypto';
import fs from 'node:fs';

const sa = JSON.parse(fs.readFileSync(new URL('./service-account.json', import.meta.url), 'utf8'));

function b64urlJson(o) { return Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function b64url(buf) { return buf.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }

const now = Math.floor(Date.now() / 1000);
const header = { alg: 'RS256', typ: 'JWT' };
const claim = { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 };
const unsigned = `${b64urlJson(header)}.${b64urlJson(claim)}`;
const signer = crypto.createSign('RSA-SHA256');
signer.update(unsigned);
const sig = signer.sign(sa.private_key);
const jwt = `${unsigned}.${b64url(sig)}`;

const resp = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
});
const tok = await resp.json();
if (!tok.access_token) {
  console.error('TOKEN_FAIL', JSON.stringify(tok));
  process.exit(1);
}
console.log('TOKEN_OK expires=' + tok.expires_in);

// Create the composite index for fiscal_periods (status ASC, endDate ASC, startDate ASC)
const project = sa.project_id;
const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/collectionGroups/fiscal_periods/indexes`;
const body = {
  queryScope: 'COLLECTION',
  fields: [
    { fieldPath: 'status', order: 'ASCENDING' },
    { fieldPath: 'endDate', order: 'ASCENDING' },
    { fieldPath: 'startDate', order: 'ASCENDING' },
  ],
};
const cre = await fetch(url, {
  method: 'POST',
  headers: { Authorization: `Bearer ${tok.access_token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const creTxt = await cre.text();
console.log('CREATE_STATUS', cre.status);
console.log(creTxt.slice(0, 500));

// List existing indexes to confirm
const li = await fetch(url, { headers: { Authorization: `Bearer ${tok.access_token}` } });
const liJson = await li.json();
for (const idx of liJson.indexes ?? []) {
  const f = (idx.fields || []).map((x) => `${x.fieldPath}:${x.order}`).join(', ');
  console.log(` - ${idx.state} ${idx.name.split('/').pop()} :: ${f}`);
}