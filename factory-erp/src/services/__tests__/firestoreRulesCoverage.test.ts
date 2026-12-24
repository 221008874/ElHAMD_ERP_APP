/**
 * Firestore rules coverage guard.
 *
 * `firestore.rules` had drifted far ahead of HEAD. Five collections the app
 * writes were added to `src/constants/collections.ts` in the working tree
 * without a matching `match /<collection>/` block, so a deploy from HEAD
 * silently denied every read and write on them:
 *
 *   role_permission_index, inventory_reservations, bom_activation_claims,
 *   delivery_return_ledgers, customer_credit_reservations
 *
 * Nothing in the repo noticed, because a rules file with no block for a
 * collection is not a build error, a type error, or a test failure — it is just
 * a deny. The only signal is a runtime PERMISSION_DENIED in production.
 *
 * This guard closes that hole: EVERY collection constant in
 * `src/constants/collections.ts` must have a `match /<collection>/` block in
 * `firestore.rules`, so adding a collection without its rules fails `vitest run`
 * (and therefore CI) instead of shipping a silent deny.
 *
 * The guard is only worth having if it fails when the code regresses, so the
 * `the guard bites` describe removes a real block, adds a phantom collection and
 * retires a live one, and asserts the guard reports each.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLLECTIONS } from '../../constants/collections';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RULES_FILE = join(ROOT, 'firestore.rules');
const FIREBASE_JSON = join(ROOT, 'firebase.json');

const rulesSource = readFileSync(RULES_FILE, 'utf8');
const firebaseJson = JSON.parse(readFileSync(FIREBASE_JSON, 'utf8')) as {
  firestore?: { rules?: string };
};

const collectionNames = Object.values(COLLECTIONS);

function indentOf(line: string): string {
  return line.match(/^[ \t]*/)?.[0] ?? '';
}

/**
 * `match /databases/{database}/documents {` is the Firestore root and
 * `match /{document=**}` is the catch-all. Neither is a collection block, and
 * neither is coverage: the root is the enclosing scope and the catch-all denies
 * everything below it.
 */
function isInfrastructureMatch(line: string): boolean {
  return line.includes('{database}') || line.includes('=**');
}

function ruleCollections(source: string): Set<string> {
  const found = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const m = /^[ \t]*match \/([a-z0-9_]+)\/\{/.exec(line);
    if (!m) continue;
    if (isInfrastructureMatch(line)) continue;
    found.add(m[1]!);
  }
  return found;
}

interface Coverage {
  blocks: Set<string>;
  missing: string[];
  extra: string[];
}

function coverage(source: string, names: readonly string[]): Coverage {
  const blocks = ruleCollections(source);
  return {
    blocks,
    missing: names.filter((n) => !blocks.has(n)).sort(),
    extra: [...blocks].filter((b) => !names.includes(b)).sort(),
  };
}

/** Delete a whole `match /<name>/{ ... }` block, closing brace at the same indent. */
function stripBlock(source: string, name: string): string {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^[ \\t]*match /${name}/\\{`).test(l));
  if (start < 0) return source;
  const indent = indentOf(lines[start]!);
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === '}' && indentOf(line) === indent) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error(`no closing brace found for match /${name}/`);
  return [...lines.slice(0, start), ...lines.slice(end + 1)].join('\n');
}

const current = coverage(rulesSource, collectionNames);

describe('firestore rules cover every collection the app writes', () => {
  it('deploys the rules file this guard reads', () => {
    expect(firebaseJson.firestore?.rules).toBe('firestore.rules');
  });

  it('has a match block for every collection constant', () => {
    expect(current.missing).toEqual([]);
  });

  it('has no match block for a collection that no longer exists', () => {
    // The reverse drift: rules left behind for a retired collection are dead
    // weight that reads as coverage. Reported as a failure so it gets deleted.
    expect(current.extra).toEqual([]);
  });

  it('audits a rules file that actually declares the journal create rule', () => {
    // Sanity on the parse itself: the journal rule is the one DEFECT 1 hung on,
    // so a parser that silently matched nothing would report "full coverage".
    expect(current.blocks.has('journal_entries')).toBe(true);
    expect(rulesSource).toContain('validPostedJournalEntryFields');
  });

  it('counts every collection block exactly once', () => {
    const blockLines = rulesSource
      .split(/\r?\n/)
      .filter((l) => /^[ \t]*match \/[a-z0-9_]+\/\{/.test(l) && !isInfrastructureMatch(l));
    expect(blockLines.length).toBe(current.blocks.size);
    expect(blockLines.length).toBe(collectionNames.length);
  });

  it('never treats the catch-all as coverage', () => {
    expect(ruleCollections(rulesSource).has('never_written_collection')).toBe(false);
    expect(coverage(rulesSource, [...collectionNames, 'never_written_collection']).missing)
      .toEqual(['never_written_collection']);
  });
});

describe('the guard bites', () => {
  it('reports a collection whose rules block was removed', () => {
    const stripped = stripBlock(rulesSource, 'inventory_reservations');
    expect(stripped).not.toBe(rulesSource);
    expect(ruleCollections(stripped).has('inventory_reservations')).toBe(false);
    expect(coverage(stripped, collectionNames).missing).toEqual(['inventory_reservations']);
  });

  it('removes only the targeted block, leaving its neighbours intact', () => {
    const stripped = stripBlock(rulesSource, 'inventory_reservations');
    const result = coverage(stripped, collectionNames);
    expect(result.missing).toEqual(['inventory_reservations']);
    expect(result.extra).toEqual([]);
  });

  it('reports a newly added collection constant that has no rules block', () => {
    expect(coverage(rulesSource, [...collectionNames, 'brand_new_collection']).missing)
      .toEqual(['brand_new_collection']);
  });

  it('reports a rules block left behind for a retired collection', () => {
    expect(coverage(rulesSource, collectionNames.filter((n) => n !== 'stocktakes')).extra)
      .toEqual(['stocktakes']);
  });

  it('reports every missing block when the rules file is the drifted HEAD one', () => {
    // The real regression: the five collections the working tree added to
    // collections.ts have no block at HEAD. Reconstructing that state from the
    // live rules file proves the guard reports all of them, not just the first.
    const driftedCollections = [
      'role_permission_index',
      'inventory_reservations',
      'bom_activation_claims',
      'delivery_return_ledgers',
      'customer_credit_reservations',
    ];
    const drifted = driftedCollections.reduce((acc, name) => stripBlock(acc, name), rulesSource);
    expect(coverage(drifted, collectionNames).missing).toEqual([...driftedCollections].sort());
  });
});
