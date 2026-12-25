// READ-ONLY diagnostic: fetch the ruleset currently serving the `cloud.firestore`
// release for elhamd-erp-b755a and diff it against the local firestore.rules.
// Tells us whether production runs the rules this repo ships, or an older set
// from before the production_reservations / accounting-hardening commits.
//
// Same SA-JWT auth shape as deploy-rules.mjs, but no writes: only GETs.
//
// Usage:
//   node scripts/check-deployed-rules.mjs            # report only, always exit 0
//   node scripts/check-deployed-rules.mjs --check    # exit 1 when they differ
//
// Credentials come from FIREBASE_SERVICE_ACCOUNT (JSON) when set -- that is how
// CI supplies them -- and otherwise from scripts/service-account.json. With
// neither, the script reports SKIPPED and exits 0, so a workflow without the
// secret is not a red build.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = 'elhamd-erp-b755a';
const CHECK = process.argv.includes('--check');
const b64urlJson = (o) =>
  Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlBuf = (b) =>
  b.toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** The service account, from the environment (CI) or the local ignored file. */
function loadServiceAccount() {
  const fromEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (fromEnv) return JSON.parse(fromEnv);
  const file = path.join(__dirname, 'service-account.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  return null;
}

/**
 * Compare rulesets by content, not by bytes: a rules file deployed from Linux
 * comes back with LF while a Windows checkout has CRLF, and a trailing newline
 * is not a rules difference. Anything else -- including whitespace inside the
 * file -- still counts as drift.
 */
function normalize(rules) {
  return rules.replace(/\r\n/g, '\n').replace(/\s+$/, '');
}

async function saToken(sa) {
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

const sa = loadServiceAccount();
if (!sa) {
  console.log('SKIPPED: no service account (set FIREBASE_SERVICE_ACCOUNT or add scripts/service-account.json).');
  process.exit(0);
}

const token = await saToken(sa);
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

if (normalize(deployed) === normalize(local)) {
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
  if (CHECK) {
    console.error('\nFAIL: production is serving a different ruleset than the one committed here.');
    process.exit(1);
  }
}
