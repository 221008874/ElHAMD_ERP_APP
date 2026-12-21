import crypto from 'node:crypto';
import fs from 'node:fs';

const sa = JSON.parse(fs.readFileSync(new URL('./service-account.json', import.meta.url), 'utf8'));

function b64url(s) {
  return Buffer.from(s).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function b64urlJson(o) {
  return b64url(JSON.stringify(o));
}

const now = Math.floor(Date.now() / 1000);
const header = { alg: 'RS256', typ: 'JWT' };
const claim = {
  iss: sa.client_email,
  scope: 'https://www.googleapis.com/auth/datastore',
  aud: 'https://oauth2.googleapis.com/token',
  iat: now,
  exp: now + 3600,
};
const unsigned = `${b64urlJson(header)}.${b64urlJson(claim)}`;
const signer = crypto.createSign('RSA-SHA256');
signer.update(unsigned);
const sig = signer.sign(sa.private_key, 'base64');
const jwt = `${unsigned}.${b64url(sig.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))}`;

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
console.log('TOKEN_OK', tok.expires_in);
console.log(tok.access_token);