// READ-ONLY diagnostic: fetch the ruleset currently serving the `cloud.firestore`
// release for elhamd-erp-b755a and diff it against the local firestore.rules.
// Tells us whether production runs the rules this repo ships, or an older set
// from before the production_reservations / accounting-hardening commits.
//
// Same SA-JWT auth shape as deploy-rules.mjs, but no writes: only GETs.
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
const H = { Authorization: `Bearer ${token}` };

// 1. Current release → its ruleset.
const rel = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROJECT}/releases/cloud.firestore`, { headers: H }).then((r) => r.json());
if (!rel.rulesetName) {
  console.error('NO_RELEASE:', JSON.stringify(rel).slice(0, 500));
  process.exit(1);
}
console.log('RELEASE Ruleset   =', rel.rulesetName);
console.log('RELEASE updated   =', rel.updateTime ?? rel.createTime ?? '(n/a)');

// 2. Ruleset content.
const rs = await fetch(`https://firebaserules.googleapis.com/v1/${rel.rulesetName}`, { headers: H }).then((r) => r.json());
const deployed = rs.source?.files?.map((f) => f.content).join('\n') ?? '';
console.log('Deployed rules    =', deployed.length, 'chars');

const local = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
console.log('Local rules       =', local.length, 'chars');

if (deployed === local) {
  console.log('VERDICT: deployed ruleset is IDENTICAL to working-tree firestore.rules.');
} else {
  console.log('VERDICT: deployed ruleset DIFFERS from working-tree firestore.rules.');
  const probe = (label, anchor) => {
    console.log(`  contains "${anchor}": deployed=${deployed.includes(anchor)}  local=${local.includes(anchor)}`);
  };
  probe('production_reservations block', 'match /production_reservations/{reservationId}');
  probe('new stock reservation perms', "hasAnyPerm(['sales:write', 'sales:approve', 'production:write'])");
  probe('invoice paid gate', 'invoicePaidRequiresPostPerm()');
  probe('payment settled gate', 'paymentCannotLeaveSettled()');
  probe('employee payroll account', "validOptionalString(data, 'payrollExpenseAccountId')");
  // First divergence point, for the record.
  const n = Math.min(deployed.length, local.length);
  let i = 0;
  while (i < n && deployed[i] === local[i]) i++;
  console.log('  first char divergence at index', i, deployed.length > 0 ? `\n  deployed: …${deployed.slice(Math.max(0, i - 60), i + 60).replace(/\n/g, '\\n')}\n  local:    …${local.slice(Math.max(0, i - 60), i + 60).replace(/\n/g, '\\n')}` : '');
  fs.writeFileSync(path.join(__dirname, '..', '.tmp-deployed-rules.txt'), deployed, 'utf8');
}
