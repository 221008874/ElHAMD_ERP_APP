import crypto from 'node:crypto';
import fs from 'node:fs';

const sa = JSON.parse(fs.readFileSync(new URL('./service-account.json', import.meta.url), 'utf8'));
function b64urlJson(o) { return Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function b64url(buf) { return buf.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }
const now = Math.floor(Date.now() / 1000);
const header = { alg: 'RS256', typ: 'JWT' };
const claim = { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 900 };
const unsigned = `${b64urlJson(header)}.${b64urlJson(claim)}`;
const signer = crypto.createSign('RSA-SHA256');
signer.update(unsigned);
const jwt = `${unsigned}.${b64url(signer.sign(sa.private_key))}`;
const resp = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
});
const tok = await resp.json();
const url = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/collectionGroups/fiscal_periods/indexes`;
const deadline = Date.now() + 240000;
while (Date.now() < deadline) {
  const li = await fetch(url, { headers: { Authorization: `Bearer ${tok.access_token}` } });
  const liJson = await li.json();
  const target = (liJson.indexes ?? []).filter((i) => {
    const paths = (i.fields || []).map((f) => f.fieldPath);
    return paths.length >= 3 && paths[0] === 'status' && paths[1] === 'endDate' && paths[2] === 'startDate';
  });
  for (const i of target) {
    const f = (i.fields || []).map((x) => `${x.fieldPath}:${x.order}`).join(', ');
    console.log(Date.now(), i.state, `:: ${f}`);
  }
  const ready = target.some((i) => i.state === 'READY');
  if (ready) { console.log('READY'); process.exit(0); }
  await new Promise((r) => setTimeout(r, 8000));
}
console.log('TIMEOUT');
process.exit(1);