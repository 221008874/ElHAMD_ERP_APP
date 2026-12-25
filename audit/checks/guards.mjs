#!/usr/bin/env node
/**
 * READ-ONLY guard checks. Replaces the two npm scripts that were reported as
 * passing in earlier sessions but were never committed to package.json.
 *
 *   node audit/checks/index-guard.mjs     -> index structure + doc cross-check
 *   node audit/checks/read-budget.mjs     -> per-service read amplification
 *
 * Neither contacts Firebase. Exits 0 when clean, 1 when findings exist.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const mode = process.argv[2] ?? 'index-guard';

const VALID_ORDER = new Set(['ASCENDING', 'DESCENDING']);
const key = (ix) => `${ix.collectionGroup}|${(ix.fields ?? []).map((f) => `${f.fieldPath}:${f.order}`).join(',')}`;

// --------------------------------------------------------------------------
if (mode === 'index-guard') {
  const raw = JSON.parse(readFileSync(resolve(REPO, 'firestore.indexes.json'), 'utf8'));
  const indexes = raw.indexes ?? [];
  const findings = [];
  const seen = new Map();

  if (!Array.isArray(indexes)) { console.error('firestore.indexes.json: `indexes` is not an array'); process.exit(1); }

  indexes.forEach((ix, i) => {
    const at = `indexes[${i}]`;
    if (!ix.collectionGroup) findings.push(`${at}: missing collectionGroup`);
    if (!Array.isArray(ix.fields) || ix.fields.length === 0) {
      findings.push(`${at} (${ix.collectionGroup}): missing/empty fields`);
      return;
    }
    for (const f of ix.fields) {
      if (!f.fieldPath) findings.push(`${at} (${ix.collectionGroup}): field without fieldPath`);
      if (!VALID_ORDER.has(f.order)) findings.push(`${at} (${ix.collectionGroup}): field "${f.fieldPath}" has invalid order "${f.order}"`);
    }
    // Firestore auto-creates single-field indexes; declaring them is redundant.
    if (ix.fields.length === 1) findings.push(`${at} (${ix.collectionGroup}): single-field index on "${ix.fields[0].fieldPath}" is redundant (auto-indexed)`);
    const k = key(ix);
    if (seen.has(k)) findings.push(`${at}: exact duplicate of indexes[${seen.get(k)}] (${ix.collectionGroup})`);
    else seen.set(k, i);
  });

  // cross-check the documented inventory
  let docCount = null;
  try {
    const doc = readFileSync(resolve(REPO, 'docs/FIRESTORE-INDEXES.md'), 'utf8');
    const nums = [...doc.matchAll(/^\|\s*(\d+)\s*\|/gm)].map((m) => Number(m[1]));
    if (nums.length) docCount = Math.max(...nums);
  } catch { /* doc optional */ }

  const byCollection = {};
  for (const ix of indexes) byCollection[ix.collectionGroup] = (byCollection[ix.collectionGroup] ?? 0) + 1;

  console.log('=== INDEX GUARD (read-only) ===');
  console.log(`  declared indexes : ${indexes.length}`);
  console.log(`  distinct shapes  : ${seen.size}`);
  console.log(`  collections      : ${Object.keys(byCollection).length}`);
  if (docCount !== null) {
    console.log(`  docs/FIRESTORE-INDEXES.md highest row number : ${docCount}`);
    if (docCount !== indexes.length) {
      findings.push(`doc/code drift: docs/FIRESTORE-INDEXES.md numbers up to ${docCount} but firestore.indexes.json declares ${indexes.length}`);
    }
  }
  const redundant = findings.filter((f) => f.includes('redundant')).length;
  const dupes = findings.filter((f) => f.includes('duplicate')).length;
  console.log(`  redundant single-field : ${redundant}`);
  console.log(`  exact duplicates       : ${dupes}`);
  console.log(`  total findings         : ${findings.length}`);
  for (const f of findings.slice(0, 40)) console.log(`   - ${f}`);
  if (findings.length > 40) console.log(`   ... ${findings.length - 40} more`);
  console.log(findings.length === 0 ? '  RESULT: CLEAN' : '  RESULT: FINDINGS PRESENT');
  process.exit(findings.length === 0 ? 0 : 1);
}

// --------------------------------------------------------------------------
if (mode === 'read-budget') {
  const BUDGET = Number(process.env.READ_BUDGET_MAX || 12); // getDocs+onSnapshot per service file
  const findings = [];
  const rows = [];
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) { if (n !== '__tests__') walk(p); }
      else if (n.endsWith('.ts') && !n.endsWith('.test.ts')) {
        const src = readFileSync(p, 'utf8');
        const getDocs = (src.match(/\bgetDocs\s*\(/g) || []).length;
        const onSnap = (src.match(/\bonSnapshot\s*\(/g) || []).length;
        const wholeColl = (src.match(/\.collection\([^)]*\)\s*\)?\s*;?\s*$/gm) || []).length;
        const total = getDocs + onSnap;
        if (total > 0) rows.push({ file: n, getDocs, onSnap, total });
        if (total > BUDGET) findings.push(`${n}: ${total} collection reads (getDocs=${getDocs}, onSnapshot=${onSnap}) exceeds budget ${BUDGET}`);
      }
    }
  };
  walk(resolve(REPO, 'src/services'));
  rows.sort((a, b) => b.total - a.total);
  console.log('=== READ-BUDGET GUARD (read-only, static) ===');
  console.log(`  per-file budget: ${BUDGET} collection reads`);
  console.log('  top consumers:');
  for (const r of rows.slice(0, 10)) console.log(`   ${r.file.padEnd(28)} getDocs=${String(r.getDocs).padStart(2)} onSnapshot=${String(r.onSnap).padStart(2)} total=${r.total}`);
  console.log(`  findings: ${findings.length}`);
  for (const f of findings) console.log(`   - ${f}`);
  console.log(findings.length === 0 ? '  RESULT: CLEAN' : '  RESULT: FINDINGS PRESENT');
  process.exit(findings.length === 0 ? 0 : 1);
}

console.error(`unknown mode "${mode}" (expected index-guard | read-budget)`);
process.exit(64);
