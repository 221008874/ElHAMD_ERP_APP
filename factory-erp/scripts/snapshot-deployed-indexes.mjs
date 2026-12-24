/**
 * Regenerate `scripts/deployed-indexes.snapshot.json` from the LIVE Firestore
 * project, so `check-indexes.mjs` verifies query shapes against indexes that
 * actually exist rather than against `firestore.indexes.json` (a wish list).
 *
 * Usage:
 *   firebase firestore:indexes --project elhamd-erp-b755a | node scripts/snapshot-deployed-indexes.mjs
 *
 * Run this after every `firebase deploy --only firestore:indexes` and commit the
 * result. The snapshot is the guard's ground truth: a query shape that needs a
 * composite this file does not list is a runtime `FAILED_PRECONDITION`, i.e. a
 * dropdown that silently renders empty.
 */
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'scripts', 'deployed-indexes.snapshot.json');
const PROJECT = process.env.FIRESTORE_PROJECT ?? 'elhamd-erp-b755a';

const norm = (d) => (String(d || 'ASCENDING').toUpperCase().startsWith('DESC') ? 'DESC' : 'ASC');

let raw = '';
try {
  raw = readFileSync(0, 'utf8');
} catch {
  console.error('no index list on stdin. Pipe `firebase firestore:indexes --project <id>` into this script.');
  process.exit(1);
}

const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
if (!Array.isArray(parsed.indexes)) {
  console.error('stdin is not a `firestore:indexes` document (no `indexes` array)');
  process.exit(1);
}

const indexes = parsed.indexes
  .map((i) => ({
    collectionGroup: i.collectionGroup,
    queryScope: i.queryScope,
    fields: i.fields.map((f) => ({ fieldPath: f.fieldPath, order: norm(f.order) })),
  }))
  .sort(
    (a, b) =>
      a.collectionGroup.localeCompare(b.collectionGroup) ||
      a.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',').localeCompare(
        b.fields.map((f) => `${f.fieldPath}:${f.order}`).join(','),
      ),
  );

const snapshot = {
  project: PROJECT,
  capturedAt: new Date().toISOString(),
  capturedBy: `firebase firestore:indexes --project ${PROJECT}`,
  refreshCommand:
    `firebase firestore:indexes --project ${PROJECT} | node scripts/snapshot-deployed-indexes.mjs`,
  note:
    'Ground truth for scripts/check-indexes.mjs. firestore.indexes.json is a WISH LIST: it declares more ' +
    'indexes than were ever deployed, and a query needing an undeployed composite fails at runtime with ' +
    'FAILED_PRECONDITION (an empty dropdown) while the source, the index file and CI all look green. ' +
    'Regenerate this file after every `firebase deploy --only firestore:indexes`.',
  indexCount: indexes.length,
  indexes,
};

writeFileSync(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(`wrote ${OUT}: ${indexes.length} deployed indexes for ${PROJECT}`);
