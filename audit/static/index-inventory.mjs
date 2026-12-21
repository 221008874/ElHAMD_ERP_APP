#!/usr/bin/env node
/**
 * Derives the authoritative index inventory from `firestore.indexes.json` ALONE.
 *
 * ZERO Firestore I/O — it parses a committed JSON file. Nothing here consults
 * the deployed snapshot or the live project, so every number it prints is
 * reproducible offline and can be pasted into docs/FIRESTORE-INDEXES.md without
 * a Firebase call.
 *
 * Usage:
 *   node audit/static/index-inventory.mjs            # human summary
 *   node audit/static/index-inventory.mjs --md       # full markdown table
 *   node audit/static/index-inventory.mjs --facts    # machine-checkable facts
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const src = JSON.parse(readFileSync(resolve(ROOT, 'firestore.indexes.json'), 'utf8'));

const indexes = src.indexes ?? [];
const fieldOverrides = src.fieldOverrides ?? [];

const byGroup = new Map();
for (const idx of indexes) {
  const g = idx.collectionGroup;
  if (!byGroup.has(g)) byGroup.set(g, []);
  byGroup.get(g).push(idx);
}

const shape = (idx) => idx.fields.map((f) => `${f.fieldPath} ${shortOrder(f.order)}${f.arrayConfig ? ' ARRAY' : ''}`).join(' + ');
const shortOrder = (o) => (o === 'DESCENDING' ? 'DESC' : 'ASC');

const sorted = [...byGroup.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

const threePlus = indexes.filter((i) => i.fields.length >= 3);
const fieldCount = {};
for (const i of indexes) fieldCount[i.fields.length] = (fieldCount[i.fields.length] ?? 0) + 1;

const scopeDist = {};
for (const i of indexes) {
  const k = i.queryScope === undefined ? '(omitted -> COLLECTION)' : i.queryScope;
  scopeDist[k] = (scopeDist[k] ?? 0) + 1;
}

const duplicateShapes = (() => {
  const seen = new Map();
  for (const i of indexes) {
    const k = `${i.collectionGroup}|${shape(i)}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
})();

const facts = {
  declaredCompositeIndexes: indexes.length,
  collectionGroups: byGroup.size,
  fieldOverrides: fieldOverrides.length,
  duplicates: duplicateShapes.length,
  malformed: indexes.filter((i) => !Array.isArray(i.fields) || i.fields.length < 2).length,
  arityDistribution: Object.fromEntries(Object.entries(fieldCount).sort((a, b) => Number(a[0]) - Number(b[0]))),
  queryScopeDistribution: scopeDist,
  threeOrMoreFieldComposites: threePlus.length,
  orderCounts: indexes
    .flatMap((i) => i.fields)
    .reduce((acc, f) => ({ ...acc, [shortOrder(f.order)]: (acc[shortOrder(f.order)] ?? 0) + 1 }), {}),
};

if (process.argv.includes('--facts')) {
  console.log(JSON.stringify(facts, null, 2));
} else if (process.argv.includes('--md')) {
  console.log('| Collection group | Declared | Composite shapes |');
  console.log('|---|---:|---|');
  for (const [g, list] of sorted) {
    const shapes = list
      .slice()
      .sort((a, b) => a.fields.length - b.fields.length || shape(a).localeCompare(shape(b)))
      .map((i) => `\`(${shape(i)})\``)
      .join('<br>');
    console.log(`| \`${g}\` | ${list.length} | ${shapes} |`);
  }
  console.log(`| **Total** | **${indexes.length}** | **${byGroup.size} collection groups** |`);
} else {
  console.log(JSON.stringify(facts, null, 2));
  console.log('\nper-group declared counts:');
  for (const [g, list] of sorted) console.log(`  ${g.padEnd(30)} ${list.length}`);
}
