#!/usr/bin/env node
/**
 * SA-02 — static fixture-coupling analyser.
 *
 * Purpose
 * -------
 * `firestore.rules` `roles` create is a bare `hasPerm('roles:write')` today (SA-02
 * pending). The planned subset rule makes a *client-side* role fixture write
 * unreliable: whether a fixture can be planted depends on which permissions the
 * acting role happens to hold. Every role fixture that exists only to *establish
 * preconditions* for another assertion must therefore be planted with rules
 * disabled, not through a client write.
 *
 * This script performs ZERO Firestore I/O. It only reads the test source as text
 * and reports, deterministically:
 *
 *   1. every `roleId` used to build an `authenticatedContext`
 *   2. every role document id that is planted (privileged seed vs client write)
 *   3. the diff: referenced-but-never-planted roles
 *   4. every *client-write* role fixture, classified as
 *        - SETUP     : planted to satisfy a precondition of another assertion
 *        - SUBJECT   : the role document IS the thing under test
 *
 * Run: node audit/static/role-fixture-coupling.mjs [--json]
 * Exit: 0 always (report only). Exit 1 only on an internal parse failure.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const TARGET = resolve(ROOT, 'src', 'services', '__tests__', 'SecurityRules.test.ts');

const src = readFileSync(TARGET, 'utf8');
const lines = src.split(/\r?\n/);

/** Line number (1-based) where `idx` sits. */
const lineOf = (idx) => src.slice(0, idx).split(/\r?\n/).length;

/**
 * Split the file into "privileged" regions (inside a
 * `withSecurityRulesDisabled(async (ctx) => { ... })` block) and "client" regions.
 * Brace-depth walk; good enough for a lint-style scan of a formatted test file.
 */
function privilegedMask() {
  const mask = new Array(lines.length).fill(false);
  let depth = 0;
  let privilegedDepth = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (privilegedDepth < 0 && /withSecurityRulesDisabled\s*\(/.test(line)) {
      privilegedDepth = depth;
    }
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (privilegedDepth >= 0 && depth <= privilegedDepth) privilegedDepth = -1;
      }
    }
    if (privilegedDepth >= 0) mask[i] = true;
  }
  return mask;
}

const PRIV = privilegedMask();

// ── 1. roleId references ─────────────────────────────────────────────────────
// Two distinct shapes matter and must not be conflated:
//   CLAIM  : `authenticatedContext('u', { roleId: 'x' })`  - a session claim that
//            `hasPerm()` resolves through a real `get(/roles/x)`, so a role
//            document MUST exist.
//   PAYLOAD: `{ roleId: 'x' }` inside a document body        - data under test,
//            NOT a fixture. Its missing role document is the point of the
//            assertion, so it must never be reported as an unplanted fixture.
// The first argument is a string literal or an in-scope identifier, e.g.
// `authenticatedContext('u', { roleId: 'x' })` or `authenticatedContext(uid, { ... })`.
const CLAIM = /authenticatedContext\(\s*(?:'[^']*'|[A-Za-z_$][\w$]*)\s*,\s*\{\s*roleId:\s*'([^']+)'/g;
const PAYLOAD = /\{\s*roleId:\s*'([^']+)'\s*\}/g;

const referenced = new Map(); // roleId -> [{line, shape}]
for (let i = 0; i < lines.length; i++) {
  CLAIM.lastIndex = 0;
  let m;
  while ((m = CLAIM.exec(lines[i])) !== null) {
    const list = referenced.get(m[1]) ?? [];
    list.push({ line: i + 1, shape: 'CLAIM', privileged: PRIV[i] });
    referenced.set(m[1], list);
  }
  PAYLOAD.lastIndex = 0;
  while ((m = PAYLOAD.exec(lines[i])) !== null) {
    const list = referenced.get(m[1]) ?? [];
    if (!list.some((r) => r.shape === 'CLAIM')) list.push({ line: i + 1, shape: 'PAYLOAD' });
    else list.push({ line: i + 1, shape: 'PAYLOAD' });
    referenced.set(m[1], list);
  }
}

// ── 2. planted role documents ────────────────────────────────────────────────
// (a) seedRoles() map literal, either `'role-id': roleObject,` or
//     `'role-id': { name, permissions, isSystem },`
const SEED_MAP = /^\s*'([a-z0-9-]+)':\s*(?:\{|[A-Za-z_$])/i;
let inSeedMap = false;
const seedRoles = new Map();
for (let i = 0; i < lines.length; i++) {
  if (/async function seedRoles\(/.test(lines[i])) inSeedMap = true;
  if (!inSeedMap) continue;
  const m = lines[i].match(SEED_MAP);
  // The seedRoles() map literal lives *inside* the privileged block by design, so
  // PRIV is intentionally not consulted here - it only classifies setDoc sites.
  if (m && !/^\s*'roles':/.test(lines[i])) seedRoles.set(m[1], { line: i + 1 });
  if (/^\s{2}\}\);\s*$/.test(lines[i])) inSeedMap = false;
}

// (b) explicit setDoc(doc(<db>, 'roles', '<id>'), ...) - matched across the
//     whole source (the call may be wrapped across several lines).
const PLANT = /setDoc\(\s*doc\(\s*([A-Za-z0-9_().]+?)\s*,\s*'roles'\s*,\s*'([^']+)'\s*\)/gs;
const planted = new Map(); // id -> [{line, privileged, db}]
for (const m of src.matchAll(PLANT)) {
  const line = lineOf(m.index);
  const list = planted.get(m[2]) ?? [];
  list.push({ line, privileged: PRIV[line - 1] === true, db: m[1] });
  planted.set(m[2], list);
}

// ── 3. CLAIMed-but-never-planted ─────────────────────────────────────────────
// A role referenced only as a PAYLOAD is not an unplanted fixture.
const unplantedClaims = [...referenced.entries()]
  .filter(([id, sites]) => sites.some((s) => s.shape === 'CLAIM') && !seedRoles.has(id) && !planted.has(id))
  .map(([id, sites]) => ({ id, lines: sites.filter((s) => s.shape === 'CLAIM').map((s) => s.line) }))
  .sort((a, b) => a.id.localeCompare(b.id));

// ── 4. client-write role fixtures ────────────────────────────────────────────
const clientWrites = [];
for (const [id, sites] of planted) {
  for (const s of sites) {
    if (s.privileged) continue;
    // A client-write role fixture is a SETUP fixture when the role document is not
    // the assertion subject. Find the innermost enclosing `it(`/`test(` block.
    let startIdx = -1;
    for (let idx = s.line - 1; idx >= 0; idx--) {
      if (/^\s*(it|test)\(/.test(lines[idx])) { startIdx = idx; break; }
    }
    const testBody = startIdx < 0 ? '' : lines.slice(startIdx, startIdx + 14).join('\n');
    const isSubject = testBody.includes(`'${id}'`) && /assert(Fails|Succeeds)/.test(testBody);
    clientWrites.push({ id, line: s.line, db: s.db, kind: isSubject ? 'SUBJECT' : 'SETUP' });
  }
}
clientWrites.sort((a, b) => a.line - b.line);

// ── report ───────────────────────────────────────────────────────────────────
const out = {
  target: 'src/services/__tests__/SecurityRules.test.ts',
  firestoreIO: 'none (static source analysis only)',
  rolesPlantedPrivileged: [...new Set([...seedRoles.keys(), ...[...planted.keys()]])].sort(),
  referencedRoleIds: [...referenced.keys()].sort(),
  claimWithoutPlantedRole: unplantedClaims,
  payloadOnlyRoleIds: [...referenced.entries()]
    .filter(([, sites]) => !sites.some((s) => s.shape === 'CLAIM'))
    .map(([id]) => id)
    .sort(),
  clientWriteRoleFixtures: clientWrites,
  setupClientWritesNeedingMigration: clientWrites.filter((w) => w.kind === 'SETUP'),
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`file            : ${out.target}`);
  console.log(`firestore I/O   : ${out.firestoreIO}`);
  console.log(`role docs planted (all privileged): ${out.rolesPlantedPrivileged.length}`);
  console.log(`distinct roleIds referenced        : ${out.referencedRoleIds.length}`);
  console.log(`\nCLAIMed roleIds with no planted document (must be 0) — ${out.claimWithoutPlantedRole.length}`);
  for (const u of out.claimWithoutPlantedRole) {
    console.log(`  ${u.id.padEnd(30)} lines ${u.lines.join(', ')}`);
  }
  console.log(`\nPAYLOAD-only roleIds (data under test, not fixtures) — ${out.payloadOnlyRoleIds.length}`);
  for (const id of out.payloadOnlyRoleIds) console.log(`  ${id}`);
  console.log(`\nclient-write role fixtures — ${out.clientWriteRoleFixtures.length}`);
  for (const w of out.clientWriteRoleFixtures) {
    console.log(`  L${String(w.line).padEnd(6)} ${w.kind.padEnd(8)} ${w.id.padEnd(30)} db=${w.db}`);
  }
  console.log(`\nSETUP client-writes still to migrate (must be 0) — ${out.setupClientWritesNeedingMigration.length}`);
  for (const w of out.setupClientWritesNeedingMigration) console.log(`  L${w.line} ${w.id}`);
}

// Guard: a non-zero exit means the SA-02 fixture precondition regressed. This is a
// pure source check - it never contacts Firestore.
const failed = out.claimWithoutPlantedRole.length > 0 || out.setupClientWritesNeedingMigration.length > 0;
process.exitCode = failed ? 1 : 0;
