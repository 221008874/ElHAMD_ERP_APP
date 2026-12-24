// Deploy firestore.rules to the live project via Firebaserules REST API.
// Uses scripts/service-account.json (admin). Validates syntax server-side on
// ruleset create; aborts without touching the release if invalid.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = 'elhamd-erp-b755a';
const b64urlJson = (o) =>
  Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlBuf = (b) =>
  b.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

async function saToken() {
  const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64urlJson({ alg: 'RS256', typ: 'JWT' })}.${b64urlJson({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 900,
  })}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const jwt = `${unsigned}.${b64urlBuf(signer.sign(sa.private_key))}`;
  const tok = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${encodeURIComponent(jwt)}`,
  }).then((r) => r.json());
  if (!tok.access_token) throw new Error('SA token failed: ' + JSON.stringify(tok).slice(0, 200));
  return tok.access_token;
}

const token = await saToken();
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const source = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');

// 1. Current release (audit trail).
const cur = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROJECT}/releases/cloud.firestore`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
console.log('CURRENT_RELEASE=', JSON.stringify(cur).slice(0, 300));

// 2. Create ruleset (server-side syntax validation happens here).
const rs = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROJECT}/rulesets`, {
  method: 'POST',
  headers: H,
  body: JSON.stringify({ source: { files: [{ name: 'firestore.rules', content: source }] } }),
}).then((r) => r.json());
if (!rs.name) {
  console.error('RULESET_CREATE_FAILED:', JSON.stringify(rs).slice(0, 1000));
  process.exit(1);
}
console.log('RULESET_CREATED=', rs.name);

// 3. Release it (UpdateReleaseRequest wraps the Release resource).
const rel = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROJECT}/releases/cloud.firestore`, {
  method: 'PATCH',
  headers: H,
  body: JSON.stringify({
    release: { name: `projects/${PROJECT}/releases/cloud.firestore`, rulesetName: rs.name },
    updateMask: 'rulesetName',
  }),
}).then((r) => r.json());
console.log('RELEASE_UPDATED=', JSON.stringify(rel).slice(0, 300));
console.log('DEPLOY_RULES_DONE');
