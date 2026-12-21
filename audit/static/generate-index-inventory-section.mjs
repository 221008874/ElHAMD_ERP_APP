/**
 * Injects the file-derived "Declared index inventory" section into
 * docs/FIRESTORE-INDEXES.md.
 *
 * The document previously carried only the 48 curated shapes of the original
 * index batch, so it was impossible to tell from the document alone whether the
 * other 134 declared indexes existed. This section is regenerated verbatim from
 * firestore.indexes.json - no Firebase access, no deployed snapshot - so the
 * declared set is fully accounted for and the count can be re-derived offline.
 *
 * Idempotent: re-running replaces the existing generated block.
 *
 * Run: node audit/static/generate-index-inventory-section.mjs [--check]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const P = resolve(ROOT, 'docs', 'FIRESTORE-INDEXES.md');
const BEGIN = '<!-- BEGIN GENERATED: audit/static/generate-index-inventory-section.mjs -->';
const END = '<!-- END GENERATED -->';

const src = JSON.parse(readFileSync(resolve(ROOT, 'firestore.indexes.json'), 'utf8'));
const indexes = src.indexes ?? [];
const overrides = src.fieldOverrides ?? [];

const shortOrder = (o) => (o === 'DESCENDING' ? 'DESC' : 'ASC');
const shape = (i) =>
  i.fields.map((f) => `${f.fieldPath} ${shortOrder(f.order)}${f.arrayConfig ? ' ARRAY' : ''}`).join(' + ');

const byGroup = new Map();
for (const i of indexes) {
  if (!byGroup.has(i.collectionGroup)) byGroup.set(i.collectionGroup, []);
  byGroup.get(i.collectionGroup).push(i);
}
const sorted = [...byGroup.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

const arity = {};
for (const i of indexes) arity[i.fields.length] = (arity[i.fields.length] ?? 0) + 1;

const dupes = (() => {
  const seen = new Map();
  for (const i of indexes) {
    const k = `${i.collectionGroup}|${shape(i)}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen.values()].filter((n) => n > 1).length;
})();

const scopeDist = {};
for (const i of indexes) {
  const k = i.queryScope === undefined ? 'omitted (defaults to COLLECTION)' : i.queryScope;
  scopeDist[k] = (scopeDist[k] ?? 0) + 1;
}

const rows = sorted
  .map(([g, list]) => {
    const shapes = list
      .slice()
      .sort((a, b) => a.fields.length - b.fields.length || shape(a).localeCompare(shape(b)))
      .map((i) => `\`(${shape(i)})\``)
      .join('<br>');
    return `| \`${g}\` | ${list.length} | ${shapes} |`;
  })
  .join('\n');

const omittedScope = indexes.filter((i) => i.queryScope === undefined).length;
const explicitScope = indexes.length - omittedScope;
const plural = (n) => (n === 1 ? 'entry' : 'entries');

const block = [
  BEGIN,
  '',
  '## Declared index inventory (derived from `firestore.indexes.json`)',
  '',
  'Everything below is **generated** from `firestore.indexes.json` and nothing',
  'else - no deployed snapshot, no live project, no Firebase call. It exists so',
  'the gap between the 48 curated shapes above and the full declared set is',
  'explicit rather than implied: the curated tables are *rationale* for a shape,',
  'this table is *coverage* of the file.',
  '',
  'Regenerate and verify offline:',
  '',
  '```bash',
  'node audit/static/index-inventory.mjs --facts   # the numbers below',
  'node audit/static/index-inventory.mjs --md      # the table below',
  'node audit/static/fix-index-doc.mjs --check     # doc vs file, exits 1 on drift',
  '```',
  '',
  '| Property | Value |',
  '|---|---|',
  `| Declared composite indexes | **${indexes.length}** |`,
  `| Collection groups | **${byGroup.size}** |`,
  `| Field-count distribution | ${Object.entries(arity).sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k} fields: ${v}`).join(' · ')} |`,
  `| Three-or-more-field composites | ${indexes.filter((i) => i.fields.length >= 3).length} |`,
  `| Duplicate shapes within the file | ${dupes} |`,
  `| \`fieldOverrides\` entries | ${overrides.length}${overrides.length === 0 ? ' (the recorded "no TTL policy" decision)' : ''} |`,
  `| \`queryScope\` | ${Object.entries(scopeDist).map(([k, v]) => `${k}: ${v}`).join(' · ')} |`,
  '',
  `> \`queryScope\` is omitted on ${omittedScope} of ${indexes.length} ${plural(indexes.length)}, which Firestore treats as`,
  `> \`COLLECTION\`. It is normalised on exactly ${explicitScope} ${plural(explicitScope)}. This is cosmetic, not a`,
  '> defect, but it is recorded here so the inconsistency is not mistaken for a',
  '> hand-authored difference.',
  '',
  '| Collection group | Declared | Composite shapes |',
  '|---|---:|---|',
  rows,
  `| **Total** | **${indexes.length}** | **${byGroup.size} collection groups** |`,
  '',
  END,
].join('\n');

let t = readFileSync(P, 'utf8');
const eol = t.includes('\r\n') ? '\r\n' : '\n';
const normalised = t.replace(/\r\n/g, '\n');
const body = block.replace(/\n/g, eol);

const re = new RegExp(
  `${BEGIN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
);

if (process.argv.includes('--check')) {
  const m = normalised.match(re);
  if (!m) {
    console.error('DRIFT: the generated inventory block is missing from docs/FIRESTORE-INDEXES.md');
    process.exit(1);
  }
  if (m[0].replace(/\r\n/g, '\n') !== block) {
    console.error('DRIFT: the generated inventory block is stale relative to firestore.indexes.json');
    process.exit(1);
  }
  console.log(`docs/FIRESTORE-INDEXES.md inventory block is current (${indexes.length} indexes / ${byGroup.size} groups).`);
  process.exit(0);
}

const next = re.test(normalised) ? normalised.replace(re, body) : normalised.replace(/\n---\n\n## Index Summary/, `\n---\n\n${body}\n---\n\n## Index Summary`);
// Restore the document's original CRLF convention for the WHOLE file, not just
// the inserted block; otherwise the edit silently introduces mixed line endings.
writeFileSync(P, next.replace(/\r?\n/g, eol), 'utf8');
console.log(`wrote inventory block: ${indexes.length} indexes / ${byGroup.size} collection groups.`);
