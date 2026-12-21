#!/usr/bin/env node
/**
 * SA-03 — static extractor for Firestore `create` rules.
 *
 * ZERO Firestore I/O. Reads `firestore.rules` as text and, for every
 * `allow create` (or `allow create, update` / `allow create, delete` ...) inside a
 * `match /collection/{id}` block, reports:
 *
 *   - the match pattern and the collection path it guards
 *   - the full rule expression, normalised to one line
 *   - whether the expression is a BARE permission check
 *     (i.e. contains no schema/validator/hasOnly/hasAll/keys() guard)
 *   - which named validator functions the expression actually calls
 *
 * The output is the input to the SA-03 audit matrix. Nothing is executed and no
 * emulator is contacted.
 *
 * Run: node audit/static/create-rule-inventory.mjs [--json] [--md]
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const RULES = resolve(ROOT, 'firestore.rules');

const src = readFileSync(RULES, 'utf8');
const lines = src.split(/\r?\n/);

/** Collect the comment block immediately above a line (contiguous `//` lines). */
function commentAbove(idx) {
  const out = [];
  for (let i = idx - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (t.startsWith('//')) out.unshift(t.replace(/^\/\/\s?/, ''));
    else if (t === '') continue;
    else break;
  }
  return out;
}

// ── 1. match blocks ──────────────────────────────────────────────────────────
const MATCH = /^\s{4}match\s+(\/[^ ]*)\s*\{/;
const matches = [];
for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(MATCH);
  if (m) matches.push({ pattern: m[1], line: i + 1 });
}

// ── 2. allow rules, grouped by the innermost enclosing match ──────────────────
/** Depth at which each match opens. */
const openDepth = new Map();
let depth = 0;
for (let i = 0; i < lines.length; i++) {
  for (const ch of lines[i]) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
  }
  for (const mm of matches) {
    if (mm.line === i + 1) openDepth.set(mm.pattern, depth - 1);
  }
}

const namedFns = new Set();
for (const m of src.matchAll(/^\s{4}function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) namedFns.add(m[1]);

const CALLED = new Set();

function calledFns(expr) {
  const found = new Set();
  for (const m of expr.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (namedFns.has(m[1])) found.add(m[1]);
  }
  return [...found];
}

const allows = [];
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const m = line.match(/^\s*allow\s+([a-z_, ]+?)\s*:\s*(.*)$/);
  if (!m) continue;
  const ops = m[1].split(',').map((s) => s.trim()).filter(Boolean);

  // Gather the full expression (may continue over several lines until the `;`).
  let expr = m[2];
  let end = i;
  while (!expr.includes(';') && end + 1 < lines.length && end - i < 40) {
    end++;
    expr += ' ' + lines[end].trim();
  }

  // Innermost enclosing match = the one opened last before this line.
  let owner = null;
  for (const mm of matches) {
    if (mm.line < i + 1 && openDepth.get(mm.pattern) !== undefined) {
      if (owner === null || mm.line > owner.line) owner = mm;
    }
  }

  allows.push({
    line: i + 1,
    endLine: end + 1,
    ops,
    isCreate: ops.includes('create'),
    expr: expr.replace(/\s+/g, ' ').replace(/\s*;\s*$/, ''),
    match: owner?.pattern ?? '(top level)',
    matchLine: owner?.line ?? 0,
    comment: commentAbove(i),
  });
}

// ── 3. classify ──────────────────────────────────────────────────────────────
/**
 * The precise definition of "bare" used here: after removing every
 * permission/auth predicate call, NOTHING but boolean operators and parentheses
 * remains. Such a rule is decided entirely by the caller's capability and
 * validates nothing about the document being created.
 */
const PREDICATES = [
  /hasPerm\(\s*'[^']*'\s*\)/g,
  /hasAnyPerm\((?:[^()]|\([^()]*\))*\)/g,
  /hasAllPerms\((?:[^()]|\([^()]*\))*\)/g,
  /isAuth\(\)/g,
  /isDocumentNumberIssuer\(\)/g,
  /hasAnyPerm\(/g,
  /hasAllPerms\(/g,
];

function stripPredicates(expr) {
  let e = expr.replace(/^\s*if\s+/, '');
  for (const re of PREDICATES) e = e.replace(re, '1');
  return e
    .replace(/\b1\b/g, ' ')
    .replace(/[&|!()\s]/g, '');
}

const SCHEMA_SIGNALS = [
  'hasAll', 'hasOnly', 'hasAny', 'keys()', 'is string', 'is list', 'is number',
  'is bool', 'is timestamp', 'request.resource.data', 'valid', 'immutableFields',
  'immutable', 'schema', 'size()', 'diff(',
];

for (const a of allows) {
  if (!a.isCreate) continue;
  a.perms = [
    ...a.expr.matchAll(/hasPerm\(\s*'([^']+)'\s*\)/g),
    ...a.expr.matchAll(/hasAnyPerm\(([^)]*)\)/g),
    ...a.expr.matchAll(/hasAllPerms\(([^)]*)\)/g),
  ].map((m) => m[1].trim());
  a.fns = calledFns(a.expr);
  for (const f of a.fns) CALLED.add(f);
  a.signals = SCHEMA_SIGNALS.filter((s) => a.expr.includes(s));
  a.residue = stripPredicates(a.expr);
  // bare == capability predicates only, no document inspection at all
  a.bare = a.residue === '';
}

/** `/col/{id}` -> `col`; `/col/{a}/sub/{b}` -> `col` (top-level collection). */
function collectionOf(pattern) {
  const parts = pattern.replace(/^\//, '').split('/');
  return parts[0];
}

const createRules = allows.filter((a) => a.isCreate);
const inventory = createRules.map((a) => ({
  collection: collectionOf(a.match),
  match: a.match,
  line: a.line,
  bare: a.bare,
  perms: a.perms,
  validators: a.fns,
  signals: a.signals,
  expr: a.expr,
  comment: a.comment,
}));

const out = {
  source: 'firestore.rules',
  firestoreIO: 'none (static text analysis only)',
  totalAllowStatements: allows.length,
  totalCreateRules: createRules.length,
  bareCreateRules: inventory.filter((i) => i.bare).length,
  namedFunctions: [...namedFns].sort(),
  validatorsReferencedByCreateRules: [...CALLED].sort(),
  inventory,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(out, null, 2));
} else if (process.argv.includes('--bare')) {
  console.log(`total create rules: ${out.totalCreateRules}`);
  console.log(`bare create rules : ${out.bareCreateRules}\n`);
  out.inventory
    .filter((i) => i.bare)
    .forEach((i, n) => console.log(`${String(n + 1).padStart(3)}. L${String(i.line).padEnd(5)} ${i.collection.padEnd(30)} ${i.expr}`));
} else if (process.argv.includes('--md')) {
  console.log('| # | collection | match | line | perms | bare? | validators |');
  console.log('|---|---|---|---|---|---|---|');
  inventory.forEach((i, n) => {
    console.log(
      `| ${n + 1} | \`${i.collection}\` | \`${i.match}\` | ${i.line} | ${i.perms.map((p) => `\`${p}\``).join(' ') || '—'} | ${i.bare ? '**YES**' : 'no'} | ${i.validators.map((v) => `\`${v}\``).join(' ') || '—'} |`,
    );
  });
} else {
  console.log(JSON.stringify(out, null, 2));
}
