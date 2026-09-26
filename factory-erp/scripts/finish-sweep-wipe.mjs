import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sa = JSON.parse(fs.readFileSync(path.join(__dirname, 'service-account.json'), 'utf8'));
const WIPE = path.join(__dirname, 'wipe-sweep-data.mjs');
const MAX_WAIT_MIN = Number((process.argv.find((a) => a.startsWith('--max-wait-min=')) || '').split('=')[1] || 420);
const BACKUP = (process.argv.find((a) => a.startsWith('--backup=')) || '').split('=')[1];
const BACKUP_SHA = (process.argv.find((a) => a.startsWith('--backup-sha=')) || '').split('=')[1];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);

if (!BACKUP || !BACKUP_SHA) {
  console.error('usage: node finish-sweep-wipe.mjs --backup=<path> --backup-sha=<sha> [--max-wait-min=N]');
  process.exit(1);
}
if (!fs.existsSync(BACKUP)) {
  console.error(`backup not found: ${BACKUP}`);
  process.exit(1);
}
const actual = crypto.createHash('sha256').update(fs.readFileSync(BACKUP)).digest('hex');
if (actual !== BACKUP_SHA) {
  console.error(`backup sha mismatch: expected ${BACKUP_SHA}, actual ${actual}`);
  process.exit(1);
}
log(`backup gate ok: ${BACKUP} (${fs.statSync(BACKUP).size} bytes)`);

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
  const s = crypto.createSign('RSA-SHA256');
  s.update(h + '.' + p);
  const assertion = h + '.' + p + '.' + s.sign(sa.private_key, 'base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }).then((r) => r.json()).catch(() => ({}));
  if (!t.access_token) throw new Error('TOKEN_FAIL');
  return t.access_token;
}

const token = await saToken();
const probe = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/document_counters?pageSize=1`;

const deadline = Date.now() + MAX_WAIT_MIN * 60000;
let attempt = 0;
for (;;) {
  let ok = false;
  try {
    const r = await fetch(probe, { headers: { Authorization: `Bearer ${token}` } });
    if (r.ok) ok = true;
    else if (r.status !== 429 && r.status !== 503) log(`probe returned ${r.status}, treating quota as available`);
  } catch (e) {
    log(`probe error: ${String(e.message).slice(0, 100)}`);
  }
  if (ok) {
    log(`read quota available${attempt ? ` after ${attempt} wait(s)` : ''}`);
    break;
  }
  if (Date.now() > deadline) {
    log(`read quota still exhausted after ${MAX_WAIT_MIN} min — nothing done. Rerun this script after the quota resets.`);
    process.exit(2);
  }
  attempt++;
  const wait = Math.min(600000, 60000 * Math.min(attempt, 10));
  log(`read quota exhausted (429), waiting ${Math.round(wait / 1000)}s — attempt ${attempt}`);
  await sleep(wait);
}

log('running the reviewed wipe (deletes are idempotent; this also resets the document counters)');
const res = spawnSync(process.execPath, [WIPE, '--execute', `--backup=${BACKUP}`, `--backup-sha=${BACKUP_SHA}`], {
  stdio: 'inherit',
});
log(`wipe exit code: ${res.status}`);
if (res.status === 0) log('FINISH SWEEP WIPE OK');
else log('FINISH SWEEP WIPE DID NOT COMPLETE — rerun this script');
process.exit(res.status === 0 ? 0 : 1);
