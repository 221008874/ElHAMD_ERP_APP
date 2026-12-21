/**
 * READ-ONLY static analysis of firestore.rules. Does not modify anything.
 */
import { readFileSync } from 'node:fs';

const raw = readFileSync('firestore.rules', 'utf8').replace(/\r\n/g, '\n');
const lines = raw.split('\n');

// 1. match blocks + their wildcards
const blocks = [];
lines.forEach((l, i) => {
  const m = l.match(/^\s*match\s+\/([^\s]*)\s*\{/);
  if (m) {
    const path = m[1];
    const w = [...path.matchAll(/\{(\w+)\}/g)].map((x) => x[1]);
    let end = i + 1;
    for (let j = i + 1; j < lines.length; j++) if (/^\s{4}\}/.test(lines[j])) { end = j; break; }
    blocks.push({ path, wildcards: w, start: i + 1, end: end + 1, body: lines.slice(i + 1, end + 1).join('\n') });
  }
});

// 2. function definitions with bodies
const fns = [];
lines.forEach((l, i) => {
  const m = l.match(/^\s*function\s+(\w+)\s*\(([^)]*)\)/);
  if (!m) return;
  let depth = 0, started = false, end = i;
  for (let j = i; j < lines.length; j++) {
    for (const ch of lines[j]) { if (ch === '{') { depth++; started = true; } else if (ch === '}') depth--; }
    if (started && depth === 0) { end = j; break; }
  }
  fns.push({ name: m[1], params: m[2].trim(), start: i + 1, end: end + 1, body: lines.slice(i, end + 1).join('\n') });
});

const RESERVED = new Set(['request', 'resource', 'database', 'path', 'allow', 'function', 'return', 'let', 'if', 'match']);

const out = [];
out.push('=== F1. FUNCTIONS REFERENCING A MATCH WILDCARD (F4-01 class) ===');
for (const f of fns) {
  const hits = new Set();
  for (const b of blocks) for (const w of b.wildcards) {
    if (RESERVED.has(w)) continue;
    const re = new RegExp(`(^|[^\\w.$])${w}([^\\w]|$)`, 'g');
    // strip string literals first: field names inside quotes are NOT wildcard refs
    const stripped = f.body.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
    if (re.test(stripped)) hits.add(w);
  }
  if (hits.size) out.push(`  ${f.name}() L${f.start}-${f.end}  refs wildcard(s): ${[...hits].join(', ')}`);
}

out.push('');
out.push('=== F2. FUNCTIONS UNUSED (dead code) ===');
for (const f of fns) {
  const uses = (raw.match(new RegExp(`\\b${f.name}\\s*\\(`, 'g')) || []).length;
  if (uses <= 1) out.push(`  ${f.name}() L${f.start}-${f.end}  (1 occurrence = definition only)`);
}

out.push('');
out.push('=== F3. get() / exists() USAGE (read cost) ===');
lines.forEach((l, i) => {
  if (/\b(get|exists)\s*\(/.test(l)) {
    const g = /\bget\s*\(/.test(l) ? 'get' : /\bexists\s*\(/.test(l) ? 'exists' : null;
    out.push(`  L${i + 1} [${g}] ${l.trim().slice(0, 110)}`);
  }
});

out.push('');
out.push('=== F4. BLOCKS MISSING AN allow STATEMENT ===');
for (const b of blocks) {
  if (b.path.includes('{database}')) continue;
  const has = k => new RegExp(`allow ${k}\\b`).test(b.body);
  const missing = ['read', 'create', 'update', 'delete'].filter(k => !has(k));
  if (missing.length) out.push(`  ${b.path.padEnd(46)} L${b.start}-${b.end}  missing: ${missing.join(', ')}`);
}

out.push('');
out.push('=== F5. CREATE vs UPDATE asymmetry in the same block ===');
for (const b of blocks) {
  if (b.path.includes('{database}')) continue;
  const c = (b.body.match(/allow create:([\s\S]*?)(?=allow |\n\s*\})/) || [])[1] || '';
  const u = (b.body.match(/allow update:([\s\S]*?)(?=allow |\n\s*\})/) || [])[1] || '';
  const norm = s => s.replace(/\s+/g, ' ').trim();
  if (c && u && norm(c) !== norm(u)) {
    out.push(`  ${b.path}`);
    out.push(`     create: ${norm(c).slice(0, 120)}`);
    out.push(`     update: ${norm(u).slice(0, 120)}`);
  }
}

out.push('');
out.push('=== F6. DYNAMIC MAP INDEXING resource.data[var] / request.resource.data[var] ===');
lines.forEach((l, i) => {
  if (/(resource)\.data\[\w/.test(l)) out.push(`  L${i + 1} ${l.trim().slice(0, 120)}`);
});

out.push('');
out.push('=== F7. allow delete: NOT false ===');
lines.forEach((l, i) => {
  if (/allow delete:/.test(l) && !/if\s+false/.test(l)) out.push(`  L${i + 1} ${l.trim().slice(0, 120)}`);
});

out.push('');
out.push('=== F8. resource.data / diff / affectedKeys raw usage counts ===');
const count = re => (raw.match(re) || []).length;
out.push(`  resource.data            : ${count(/\bresource\.data\b/g)}`);
out.push(`  request.resource.data    : ${count(/\brequest\.resource\.data\b/g)}`);
out.push(`  .diff(                   : ${count(/\.diff\(/g)}`);
out.push(`  .affectedKeys(           : ${count(/\.affectedKeys\(/g)}`);
out.push(`  immutableFields(         : ${count(/\bimmutableFields\(/g)}`);
out.push(`  hasPerm(                 : ${count(/\bhasPerm\(/g)}`);
out.push(`  hasAnyPerm(              : ${count(/\bhasAnyPerm\(/g)}`);
out.push(`  hasAllPerms(             : ${count(/\bhasAllPerms\(/g)}`);
out.push(`  roleId() == 'owner'      : ${count(/roleId\(\)\s*==\s*'owner'/g)}`);

out.push('');
out.push('=== F9. owner bypass coverage ===');
lines.forEach((l, i) => {
  if (/allow (read|create|update|delete):/.test(l) && !/has(Perm|AnyPerm|AllPerms)/.test(l) && !/owner/i.test(l)) {
    out.push(`  L${i + 1} ${l.trim().slice(0, 120)}`);
  }
});

console.log(out.join('\n'));
